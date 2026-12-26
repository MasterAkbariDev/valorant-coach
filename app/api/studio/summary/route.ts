import { NextResponse, type NextRequest } from "next/server";
import { evaluateAdaptationState, type ExposureSnapshot } from "@/lib/sensitivity/adaptation";
import { scenarioCellKey, summarizeScenarioCells } from "@/lib/sensitivity/metrics";
import { getOwnerKeyHash, profileOwnedBy } from "@/lib/sensitivity/owner";
import {
  EXPERIMENTAL_EVIDENCE_GATES,
  detectSubjectiveObjectiveTensions,
  evaluateEvidenceGates,
} from "@/lib/sensitivity/recommendations";
import { getAimRepository } from "@/lib/sensitivity/repository";
import type { ScenarioCellSummary } from "@/lib/sensitivity/types";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const profileId = request.nextUrl.searchParams.get("profileId")?.trim();
  const configIdParam = request.nextUrl.searchParams.get("sensitivityConfigId")?.trim();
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

  const configs = repo.listSensitivityConfigs(profile.id);
  const ownedConfigIds = new Set(configs.map((c) => c.id));
  if (configIdParam && !ownedConfigIds.has(configIdParam)) {
    return NextResponse.json(
      { ok: false, error: "Sensitivity configuration not found for this profile." },
      { status: 404 },
    );
  }
  const activeConfigId =
    configIdParam || profile.activeSensitivityConfigId || configs[0]?.id || null;

  if (!activeConfigId) {
    return NextResponse.json({
      ok: true,
      profileId: profile.id,
      activeSensitivityConfigId: null,
      sessionCount: 0,
      matchedCellKeys: [],
      summaries: [],
      adaptation: null,
      evidenceGates: null,
      tensions: [],
      latestSubjective: null,
    });
  }

  const sessions = repo.listSessions(profile.id);
  const reports = repo.listSubjectiveReports(profile.id);
  const latestReport =
    reports
      .filter((r) => r.sensitivityConfigId === activeConfigId)
      .sort((a, b) => b.recordedAt - a.recordedAt)[0] ?? null;

  const hasIndependentFatigueEvidence =
    latestReport?.fatigue !== null &&
    latestReport?.fatigue !== undefined &&
    latestReport.fatigue >= EXPERIMENTAL_EVIDENCE_GATES.highFatigueRating;

  const exposures: ExposureSnapshot[] = [];
  const allActiveTrials = [];

  for (const session of sessions) {
    const trials = repo.listTrialsForSession(session.id);
    const activeTrials = trials.filter((t) => t.sensitivityConfigId === activeConfigId);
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

  const summaries: ScenarioCellSummary[] = summarizeScenarioCells(allActiveTrials, {
    hasIndependentFatigueEvidence,
  });

  const adaptation = evaluateAdaptationState({
    profileId: profile.id,
    sensitivityConfigId: activeConfigId,
    exposures,
    subjectiveReports: reports,
  });

  // Note: full candidate comparison pairing is driven by controlled_comparison sessions in Phase 5.
  // Until a matched order-controlled comparison exists, evidenceGates conservatively blocks TUNE.
  const evidenceGates = evaluateEvidenceGates({
    summaries,
    adaptation,
    latestSubjective: latestReport,
    comparison: null,
  });

  const tensions = detectSubjectiveObjectiveTensions({
    subjective: latestReport,
    currentSummaries: summaries,
  });

  // Expose earliest exposure cell keys alongside current summary keys for transparency
  const matchedCellKeys = summaries.map(scenarioCellKey);

  return NextResponse.json({
    ok: true,
    profileId: profile.id,
    activeSensitivityConfigId: activeConfigId,
    sessionCount: exposures.length,
    matchedCellKeys,
    summaries,
    adaptation,
    evidenceGates,
    tensions,
    latestSubjective: latestReport,
  });
}
