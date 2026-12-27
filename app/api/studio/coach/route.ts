import crypto from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { aiEnabled, redactSecrets } from "@/lib/env";
import { evaluateAdaptationState, type ExposureSnapshot } from "@/lib/sensitivity/adaptation";
import { runStudioCoach } from "@/lib/sensitivity/coach";
import {
  buildAllowedEvidenceRefs,
  buildPriorMemory,
  type StudioCoachBrief,
} from "@/lib/sensitivity/coach-guardrails";
import { buildCandidateComparisons } from "@/lib/sensitivity/experiments";
import { summarizeScenarioCells } from "@/lib/sensitivity/metrics";
import { getOwnerKeyHash, profileOwnedBy } from "@/lib/sensitivity/owner";
import {
  EXPERIMENTAL_EVIDENCE_GATES,
  detectSubjectiveObjectiveTensions,
  evaluateEvidenceGates,
} from "@/lib/sensitivity/recommendations";
import { getAimRepository } from "@/lib/sensitivity/repository";
import type { AiObservation, Recommendation, TrialRecord } from "@/lib/sensitivity/types";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: NextRequest) {
  const profileId = request.nextUrl.searchParams.get("profileId")?.trim();
  if (!profileId) {
    return NextResponse.json(
      { ok: false, error: "profileId query parameter is required." },
      { status: 400 },
    );
  }
  const ownerHash = getOwnerKeyHash(request);
  const repo = getAimRepository();
  const profile = repo.getProfile(profileId);
  if (!profileOwnedBy(profile, ownerHash)) {
    return NextResponse.json({ ok: false, error: "Profile not found." }, { status: 404 });
  }

  return NextResponse.json({
    ok: true,
    aiEnabled: aiEnabled(),
    observations: repo.listObservations(profile.id),
    recommendations: repo.listRecommendations(profile.id),
  });
}

export async function POST(request: NextRequest) {
  try {
    if (!aiEnabled()) {
      return NextResponse.json(
        { ok: false, error: "Coach AI is disabled (AI_ENABLED=false in .env.local)." },
        { status: 503 },
      );
    }

    const body = (await request.json().catch(() => ({}))) as {
      profileId?: string;
      sensitivityConfigId?: string | null;
      candidateConfigId?: string | null;
    };
    if (!body.profileId) {
      return NextResponse.json({ ok: false, error: "profileId is required." }, { status: 400 });
    }

    const ownerHash = getOwnerKeyHash(request);
    const repo = getAimRepository();
    const profile = repo.getProfile(body.profileId);
    if (!profileOwnedBy(profile, ownerHash)) {
      return NextResponse.json({ ok: false, error: "Profile not found." }, { status: 404 });
    }

    const configs = repo.listSensitivityConfigs(profile.id);
    const ownedConfigIds = new Set(configs.map((c) => c.id));
    if (body.sensitivityConfigId && !ownedConfigIds.has(body.sensitivityConfigId)) {
      return NextResponse.json(
        { ok: false, error: "Sensitivity configuration not found for this profile." },
        { status: 404 },
      );
    }
    if (body.candidateConfigId && !ownedConfigIds.has(body.candidateConfigId)) {
      return NextResponse.json(
        { ok: false, error: "Candidate sensitivity configuration not found for this profile." },
        { status: 404 },
      );
    }

    const activeConfigId =
      body.sensitivityConfigId || profile.activeSensitivityConfigId || configs[0]?.id || null;
    const activeSensitivity = configs.find((c) => c.id === activeConfigId) ?? null;

    const sessions = repo.listSessions(profile.id);
    const reports = repo.listSubjectiveReports(profile.id);
    const latestReport = activeConfigId
      ? reports
          .filter((r) => r.sensitivityConfigId === activeConfigId)
          .sort((a, b) => b.recordedAt - a.recordedAt)[0] ?? null
      : reports[0] ?? null;

    const hasIndependentFatigueEvidence =
      latestReport?.fatigue !== null &&
      latestReport?.fatigue !== undefined &&
      latestReport.fatigue >= EXPERIMENTAL_EVIDENCE_GATES.highFatigueRating;

    const exposures: ExposureSnapshot[] = [];
    const allActiveTrials: TrialRecord[] = [];
    const trialsBySession = new Map<string, TrialRecord[]>();
    const sessionIds: string[] = [];

    for (const session of sessions) {
      sessionIds.push(session.id);
      const trials = repo.listTrialsForSession(session.id);
      trialsBySession.set(session.id, trials);
      const activeTrials = activeConfigId
        ? trials.filter((t) => t.sensitivityConfigId === activeConfigId)
        : [];
      if (activeTrials.length) {
        allActiveTrials.push(...activeTrials);
        const sessionSummaries = summarizeScenarioCells(activeTrials, {
          hasIndependentFatigueEvidence,
        });
        if (sessionSummaries.length) {
          const sessionFamiliarity =
            reports
              .filter(
                (r) =>
                  r.sessionId === session.id &&
                  r.sensitivityConfigId === activeConfigId &&
                  r.familiarity !== null,
              )
              .sort((a, b) => b.recordedAt - a.recordedAt)[0]?.familiarity ?? null;
          exposures.push({
            sessionId: session.id,
            recordedAt: session.completedAt ?? session.startedAt,
            isRetentionCheck: session.protocol === "retention_check",
            summaries: sessionSummaries,
            familiarity: sessionFamiliarity,
          });
        }
      }
    }

    const summaries = summarizeScenarioCells(allActiveTrials, {
      hasIndependentFatigueEvidence,
    });
    const adaptation = evaluateAdaptationState({
      profileId: profile.id,
      sensitivityConfigId: activeConfigId ?? "none",
      exposures,
      subjectiveReports: reports,
    });

    const availableCandidates = [
      ...new Set(
        sessions
          .filter((s) => s.protocol === "controlled_comparison")
          .flatMap((s) => s.blockOrder.map((b) => b.sensitivityConfigId))
          .filter((id) => id !== activeConfigId && ownedConfigIds.has(id)),
      ),
    ];
    const selectedCandidateId = body.candidateConfigId || availableCandidates[0] || null;
    const comparison =
      activeConfigId && selectedCandidateId
        ? buildCandidateComparisons({
            sessions,
            trialsBySession,
            currentConfigId: activeConfigId,
            candidateConfigId: selectedCandidateId,
            includeCarryover: false,
            hasIndependentFatigueEvidence,
          })
        : null;

    const evidenceGates = evaluateEvidenceGates({
      summaries,
      adaptation,
      latestSubjective: latestReport,
      comparison,
    });
    const detectedTensions = detectSubjectiveObjectiveTensions({
      subjective: latestReport,
      currentSummaries: summaries,
    });

    const priorObs = repo.listObservations(profile.id);
    const priorRecs = repo.listRecommendations(profile.id);
    const memory = buildPriorMemory(priorObs, priorRecs);

    const brief: StudioCoachBrief = {
      profile: {
        displayLabel: profile.displayLabel,
        hardware: profile.hardware,
        activeSensitivity,
      },
      sessionCount: exposures.length,
      summaries,
      adaptation,
      evidenceGates,
      comparison,
      latestSubjective: latestReport,
      detectedTensions,
      ...memory,
      allowedEvidenceRefs: buildAllowedEvidenceRefs({
        sessionIds,
        summaries,
        activeSensitivityConfigId: activeConfigId,
        candidateConfigId: selectedCandidateId,
      }),
    };

    const { output, model, promptVersion, inputHash } = await runStudioCoach(brief);
    const now = Date.now();

    const observation: AiObservation = {
      id: crypto.randomUUID(),
      profileId: profile.id,
      sessionId: sessionIds[0] ?? null,
      model,
      promptVersion,
      inputHash,
      summary: output.summary,
      hypotheses: output.hypotheses,
      tensions: output.subjectiveObjectiveTensions,
      targetedQuestions: output.targetedQuestions,
      uncertaintyFactors: output.uncertaintyFactors,
      evidenceRefs: output.evidenceRefs,
      createdAt: now,
    };
    const recommendation: Recommendation = {
      id: crypto.randomUUID(),
      profileId: profile.id,
      observationId: observation.id,
      outcome: output.outcome,
      confidence: output.confidence,
      status: "proposed",
      summary: output.summary,
      rationale: output.rationale,
      rejectedAlternatives: output.rejectedAlternatives,
      evidenceRefs: output.evidenceRefs,
      uncertaintyFactors: output.uncertaintyFactors,
      nextExperiment: output.nextExperiment,
      createdAt: now,
      resolvedAt: null,
    };

    repo.insertObservation(observation);
    repo.insertRecommendation(recommendation);

    return NextResponse.json(
      {
        ok: true,
        observation,
        recommendation,
        actionItems: output.actionItems,
        recommendedPlaylist: output.recommendedPlaylist,
        guardrailNotes: output.guardrailNotes,
      },
      { status: 201 },
    );
  } catch (error) {
    return NextResponse.json(
      {
        ok: false,
        error: error instanceof Error ? redactSecrets(error.message) : "Studio coach failed.",
      },
      { status: 500 },
    );
  }
}
