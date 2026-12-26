import crypto from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { createExperimentSession } from "@/lib/sensitivity/experiments";
import {
  classifyMovementAmplitudeBand,
  classifyTargetRangeBand,
  computeTrialMetrics,
  resolveMovementAmplitudeDeg,
  resolveTargetAngularSizeDeg,
} from "@/lib/sensitivity/metrics";
import { getOwnerKeyHash, profileOwnedBy } from "@/lib/sensitivity/owner";
import { getAimRepository } from "@/lib/sensitivity/repository";
import {
  validateSubjectiveReportInput,
  validateTrialTelemetry,
} from "@/lib/sensitivity/validation";
import type {
  AimMode,
  BlockRole,
  DistanceBand,
  EngagementType,
  ExperimentProtocol,
  SessionMetadata,
  SubjectivePhase,
  TrialRecord,
  TrialTelemetry,
} from "@/lib/sensitivity/types";

export const dynamic = "force-dynamic";

const PROTOCOLS = new Set<ExperimentProtocol>([
  "baseline",
  "controlled_comparison",
  "adaptation_tracking",
  "retention_check",
  "validation",
]);

const MODES = new Set<AimMode>(["flick", "tracking", "switching", "micro_adjust"]);
const ENGAGEMENT_TYPES = new Set<EngagementType>([
  "close_range",
  "medium_range",
  "long_range",
  "tactical_peek",
  "unspecified",
]);
const DISTANCE_BANDS = new Set<DistanceBand>(["close", "medium", "long"]);
const BLOCK_ROLES = new Set<BlockRole>(["warmup", "primary", "retention", "validation"]);

export async function GET(request: NextRequest) {
  const profileId = request.nextUrl.searchParams.get("profileId")?.trim();
  const sessionId = request.nextUrl.searchParams.get("sessionId")?.trim();
  if (!profileId) {
    return NextResponse.json({ ok: false, error: "profileId query parameter is required." }, { status: 400 });
  }
  const ownerHash = getOwnerKeyHash(request);
  const repo = getAimRepository();
  const profile = repo.getProfile(profileId);
  if (!profileOwnedBy(profile, ownerHash)) {
    return NextResponse.json({ ok: false, error: "Profile not found." }, { status: 404 });
  }

  if (sessionId) {
    const session = repo.getSession(sessionId);
    if (!session || session.profileId !== profile.id) {
      return NextResponse.json({ ok: false, error: "Session not found." }, { status: 404 });
    }
    return NextResponse.json({
      ok: true,
      session,
      trials: repo.listTrialsForSession(session.id),
      subjectiveReports: repo
        .listSubjectiveReports(profile.id)
        .filter((r) => r.sessionId === session.id),
    });
  }

  return NextResponse.json({
    ok: true,
    sessions: repo.listSessions(profile.id),
    subjectiveReports: repo.listSubjectiveReports(profile.id),
  });
}

type SessionActionBody =
  | {
      action: "create_session";
      profileId: string;
      protocol: ExperimentProtocol;
      sensitivityConfigIds: string[];
      scenarioIds: string[];
      seed?: string | null;
      includeWarmup?: boolean;
      metadata?: Partial<SessionMetadata>;
    }
  | {
      action: "record_trial";
      profileId: string;
      sessionId: string;
      sensitivityConfigId: string;
      scenarioId: string;
      mode: AimMode;
      engagementType?: EngagementType;
      distanceBand?: DistanceBand;
      blockRole?: BlockRole;
      blockIndex: number;
      trialIndex: number;
      isCarryoverWindow?: boolean;
      telemetry: TrialTelemetry;
    }
  | {
      action: "record_subjective";
      profileId: string;
      sessionId?: string | null;
      sensitivityConfigId?: string | null;
      phase: SubjectivePhase;
      comfort?: number | null;
      confidence?: number | null;
      fatigue?: number | null;
      familiarity?: number | null;
      notes?: string | null;
    }
  | {
      action: "complete_session";
      profileId: string;
      sessionId: string;
      metadata?: Partial<SessionMetadata>;
    };

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json().catch(() => ({}))) as Partial<SessionActionBody>;
    if (!body.action || !body.profileId) {
      return NextResponse.json(
        { ok: false, error: "action and profileId are required." },
        { status: 400 },
      );
    }

    const ownerHash = getOwnerKeyHash(request);
    const repo = getAimRepository();
    const profile = repo.getProfile(body.profileId);
    if (!profileOwnedBy(profile, ownerHash)) {
      return NextResponse.json({ ok: false, error: "Profile not found." }, { status: 404 });
    }

    if (body.action === "create_session") {
      if (!body.protocol || !PROTOCOLS.has(body.protocol)) {
        return NextResponse.json({ ok: false, error: "Invalid experiment protocol." }, { status: 400 });
      }
      if (!Array.isArray(body.sensitivityConfigIds) || !body.sensitivityConfigIds.length) {
        return NextResponse.json({ ok: false, error: "sensitivityConfigIds is required." }, { status: 400 });
      }
      if (!Array.isArray(body.scenarioIds) || !body.scenarioIds.length) {
        return NextResponse.json({ ok: false, error: "scenarioIds is required." }, { status: 400 });
      }
      const ownedConfigIds = new Set(repo.listSensitivityConfigs(profile.id).map((c) => c.id));
      for (const cfgId of body.sensitivityConfigIds) {
        if (!ownedConfigIds.has(cfgId)) {
          return NextResponse.json(
            { ok: false, error: `Unknown sensitivityConfigId: ${cfgId}` },
            { status: 400 },
          );
        }
      }

      const session = createExperimentSession({
        id: crypto.randomUUID(),
        profileId: profile.id,
        protocol: body.protocol,
        sensitivityConfigIds: body.sensitivityConfigIds,
        scenarioIds: body.scenarioIds,
        seed: body.seed,
        includeWarmup: body.includeWarmup,
        metadata: body.metadata,
      });
      repo.saveSession(session);
      return NextResponse.json({ ok: true, session }, { status: 201 });
    }

    if (body.action === "record_trial") {
      if (!body.sessionId || !body.sensitivityConfigId || !body.scenarioId) {
        return NextResponse.json(
          { ok: false, error: "sessionId, sensitivityConfigId, and scenarioId are required." },
          { status: 400 },
        );
      }
      if (!body.mode || !MODES.has(body.mode)) {
        return NextResponse.json({ ok: false, error: "Invalid mode." }, { status: 400 });
      }
      const session = repo.getSession(body.sessionId);
      if (!session || session.profileId !== profile.id) {
        return NextResponse.json({ ok: false, error: "Session not found." }, { status: 404 });
      }
      if (session.status === "completed" || session.status === "aborted") {
        return NextResponse.json(
          { ok: false, error: `Cannot record trials on a ${session.status} session.` },
          { status: 400 },
        );
      }
      const ownedConfigIds = new Set(repo.listSensitivityConfigs(profile.id).map((c) => c.id));
      if (!ownedConfigIds.has(body.sensitivityConfigId)) {
        return NextResponse.json({ ok: false, error: "Invalid sensitivityConfigId." }, { status: 400 });
      }
      const scenarioId = body.scenarioId.trim();
      const plannedBlocksForConfig = session.blockOrder.filter(
        (block) => block.sensitivityConfigId === body.sensitivityConfigId,
      );
      if (!plannedBlocksForConfig.length) {
        return NextResponse.json(
          { ok: false, error: "sensitivityConfigId is not part of this session's planned configurations." },
          { status: 400 },
        );
      }
      const plannedScenarioIds = new Set(
        plannedBlocksForConfig.flatMap((block) => block.scenarioIds),
      );
      if (!plannedScenarioIds.has(scenarioId)) {
        return NextResponse.json(
          { ok: false, error: "scenarioId is not part of this session's planned scenarios." },
          { status: 400 },
        );
      }
      if (
        typeof body.blockIndex !== "number" ||
        !Number.isInteger(body.blockIndex) ||
        body.blockIndex < 0
      ) {
        return NextResponse.json(
          { ok: false, error: "blockIndex must be a non-negative integer." },
          { status: 400 },
        );
      }
      if (
        typeof body.trialIndex !== "number" ||
        !Number.isInteger(body.trialIndex) ||
        body.trialIndex < 0
      ) {
        return NextResponse.json(
          { ok: false, error: "trialIndex must be a non-negative integer." },
          { status: 400 },
        );
      }
      const telCheck = validateTrialTelemetry(body.telemetry);
      if (!telCheck.ok) {
        return NextResponse.json({ ok: false, error: telCheck.errors.join("; ") }, { status: 400 });
      }
      const telemetry = telCheck.value;
      const engagementType: EngagementType = body.engagementType ?? "unspecified";
      if (!ENGAGEMENT_TYPES.has(engagementType)) {
        return NextResponse.json({ ok: false, error: "Invalid engagementType." }, { status: 400 });
      }
      const blockRole: BlockRole = body.blockRole ?? "primary";
      if (!BLOCK_ROLES.has(blockRole)) {
        return NextResponse.json({ ok: false, error: "Invalid blockRole." }, { status: 400 });
      }

      // Never infer target range band from mouse movement amplitude!
      let distanceBand: DistanceBand;
      if (body.distanceBand) {
        if (!DISTANCE_BANDS.has(body.distanceBand)) {
          return NextResponse.json({ ok: false, error: "Invalid distanceBand." }, { status: 400 });
        }
        distanceBand = body.distanceBand;
      } else if (telemetry.targetRangeM && telemetry.targetRangeM > 0) {
        distanceBand = classifyTargetRangeBand(telemetry.targetRangeM);
      } else {
        return NextResponse.json(
          { ok: false, error: "Provide explicit distanceBand or targetRangeM (cannot infer range from movement amplitude)." },
          { status: 400 },
        );
      }

      const amplitudeDeg = resolveMovementAmplitudeDeg(telemetry);
      const trial: TrialRecord = {
        id: crypto.randomUUID(),
        sessionId: session.id,
        profileId: profile.id,
        sensitivityConfigId: body.sensitivityConfigId,
        scenarioId,
        mode: body.mode,
        engagementType,
        distanceBand,
        movementAmplitudeBand: classifyMovementAmplitudeBand(amplitudeDeg),
        targetRangeM: telemetry.targetRangeM ?? null,
        targetAngularSizeDeg: resolveTargetAngularSizeDeg(telemetry),
        blockRole,
        blockIndex: body.blockIndex,
        trialIndex: body.trialIndex,
        isCarryoverWindow: Boolean(body.isCarryoverWindow),
        telemetry,
        metrics: computeTrialMetrics(body.mode, telemetry),
        recordedAt: Date.now(),
      };
      repo.insertTrial(trial);
      if (session.status === "planned") {
        repo.saveSession({ ...session, status: "active" });
      }
      return NextResponse.json({ ok: true, trial }, { status: 201 });
    }

    if (body.action === "record_subjective") {
      const subCheck = validateSubjectiveReportInput({
        phase: body.phase as SubjectivePhase,
        comfort: body.comfort,
        confidence: body.confidence,
        fatigue: body.fatigue,
        familiarity: body.familiarity,
        notes: body.notes,
      });
      if (!subCheck.ok) {
        return NextResponse.json({ ok: false, error: subCheck.errors.join("; ") }, { status: 400 });
      }

      let verifiedSession = null;
      if (body.sessionId !== undefined && body.sessionId !== null) {
        if (typeof body.sessionId !== "string" || !body.sessionId.trim()) {
          return NextResponse.json({ ok: false, error: "Invalid sessionId." }, { status: 400 });
        }
        verifiedSession = repo.getSession(body.sessionId);
        if (!verifiedSession || verifiedSession.profileId !== profile.id) {
          return NextResponse.json({ ok: false, error: "Session not found." }, { status: 404 });
        }
      }

      let verifiedConfigId: string | null = null;
      if (body.sensitivityConfigId !== undefined && body.sensitivityConfigId !== null) {
        if (typeof body.sensitivityConfigId !== "string" || !body.sensitivityConfigId.trim()) {
          return NextResponse.json(
            { ok: false, error: "Invalid sensitivityConfigId." },
            { status: 400 },
          );
        }
        const ownedConfigIds = new Set(repo.listSensitivityConfigs(profile.id).map((c) => c.id));
        if (!ownedConfigIds.has(body.sensitivityConfigId)) {
          return NextResponse.json(
            { ok: false, error: "Sensitivity configuration not found for this profile." },
            { status: 400 },
          );
        }
        if (verifiedSession) {
          const sessionConfigIds = new Set(
            verifiedSession.blockOrder.map((block) => block.sensitivityConfigId),
          );
          if (!sessionConfigIds.has(body.sensitivityConfigId)) {
            return NextResponse.json(
              {
                ok: false,
                error: "sensitivityConfigId is not part of the referenced session.",
              },
              { status: 400 },
            );
          }
        }
        verifiedConfigId = body.sensitivityConfigId;
      } else if (!verifiedSession) {
        verifiedConfigId = profile.activeSensitivityConfigId ?? null;
      }

      const report = {
        id: crypto.randomUUID(),
        profileId: profile.id,
        sessionId: verifiedSession?.id ?? null,
        sensitivityConfigId: verifiedConfigId,
        ...subCheck.value,
        recordedAt: Date.now(),
      };
      repo.insertSubjectiveReport(report);
      return NextResponse.json({ ok: true, report }, { status: 201 });
    }

    if (body.action === "complete_session") {
      if (!body.sessionId) {
        return NextResponse.json({ ok: false, error: "sessionId is required." }, { status: 400 });
      }
      const session = repo.getSession(body.sessionId);
      if (!session || session.profileId !== profile.id) {
        return NextResponse.json({ ok: false, error: "Session not found." }, { status: 404 });
      }
      const completed = {
        ...session,
        status: "completed" as const,
        metadata: { ...session.metadata, ...(body.metadata ?? {}) },
        completedAt: Date.now(),
      };
      repo.saveSession(completed);
      return NextResponse.json({ ok: true, session: completed });
    }

    return NextResponse.json({ ok: false, error: "Unsupported action." }, { status: 400 });
  } catch (error) {
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : "Session request failed" },
      { status: 400 },
    );
  }
}
