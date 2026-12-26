import { EXPERIMENTAL_ADAPTATION_THRESHOLDS, type ExposureSnapshot } from "./adaptation";
import { scenarioCellKey, summarizeScenarioCells } from "./metrics";
import type { CandidateComparisonInput, MatchedCellComparison } from "./recommendations";
import type {
  BlockRole,
  ExperimentProtocol,
  ExperimentSession,
  PlannedBlock,
  ScenarioCellSummary,
  SessionMetadata,
  SubjectiveScale,
  TrialRecord,
} from "./types";

/**
 * Simple deterministic string hash + mulberry32 PRNG for reproducible
 * counterbalanced block ordering.
 */
function seedToUint32(seed: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < seed.length; i += 1) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Builds a counterbalanced block order to reduce order and carryover bias.
 * - 1 config: single primary block (plus optional warmup).
 * - 2 configs: ABBA or BAAB (chosen deterministically from seed).
 * - 3+ configs: deterministic seeded permutation followed by its reverse.
 */
export function buildCounterbalancedBlockOrder(args: {
  sensitivityConfigIds: string[];
  scenarioIds: string[];
  seed: string;
  blockRole?: BlockRole;
  includeWarmup?: boolean;
  carryoverTrialCount?: number;
}): PlannedBlock[] {
  const uniqueIds = [...new Set(args.sensitivityConfigIds.filter(Boolean))];
  if (!uniqueIds.length) {
    throw new Error("At least one sensitivityConfigId is required");
  }
  if (!args.scenarioIds.length) {
    throw new Error("At least one scenarioId is required");
  }

  const rng = mulberry32(seedToUint32(args.seed));
  const role: BlockRole = args.blockRole ?? "primary";
  const carryover = args.carryoverTrialCount ?? 3;

  const shuffled = [...uniqueIds];
  for (let i = shuffled.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }

  const sequence =
    shuffled.length === 1 ? shuffled : [...shuffled, ...[...shuffled].reverse()];

  const blocks: PlannedBlock[] = [];
  if (args.includeWarmup) {
    blocks.push({
      blockIndex: 0,
      sensitivityConfigId: sequence[0],
      blockRole: "warmup",
      scenarioIds: [...args.scenarioIds],
      carryoverTrialCount: 0,
    });
  }

  for (let i = 0; i < sequence.length; i += 1) {
    const prev = blocks[blocks.length - 1];
    const switched = Boolean(prev && prev.sensitivityConfigId !== sequence[i]);
    blocks.push({
      blockIndex: blocks.length,
      sensitivityConfigId: sequence[i],
      blockRole: role,
      scenarioIds: [...args.scenarioIds],
      carryoverTrialCount: switched ? carryover : 0,
    });
  }

  return blocks;
}

export function createExperimentSession(args: {
  id: string;
  profileId: string;
  protocol: ExperimentProtocol;
  sensitivityConfigIds: string[];
  scenarioIds: string[];
  seed?: string | null;
  includeWarmup?: boolean;
  metadata?: Partial<SessionMetadata>;
  now?: number;
}): ExperimentSession {
  const seed = args.seed ?? `${args.id}:order`;
  const blockRole: BlockRole =
    args.protocol === "retention_check"
      ? "retention"
      : args.protocol === "validation"
        ? "validation"
        : "primary";

  return {
    id: args.id,
    profileId: args.profileId,
    protocol: args.protocol,
    status: "planned",
    randomizationSeed: seed,
    blockOrder: buildCounterbalancedBlockOrder({
      sensitivityConfigIds: args.sensitivityConfigIds,
      scenarioIds: args.scenarioIds,
      seed,
      blockRole,
      includeWarmup: args.includeWarmup,
    }),
    metadata: {
      warmupCompleted: args.metadata?.warmupCompleted ?? false,
      restBreakMinutes: args.metadata?.restBreakMinutes ?? null,
      environmentNotes: args.metadata?.environmentNotes ?? null,
      carryoverNotes: args.metadata?.carryoverNotes ?? null,
    },
    startedAt: args.now ?? Date.now(),
    completedAt: null,
  };
}

/**
 * Guard: two scenario summaries are comparable only if scenario, mode,
 * engagement type, target range band, and movement amplitude band all match.
 */
export function areCellsComparable(a: ScenarioCellSummary, b: ScenarioCellSummary): boolean {
  return (
    a.scenarioId === b.scenarioId &&
    a.mode === b.mode &&
    a.engagementType === b.engagementType &&
    a.distanceBand === b.distanceBand &&
    a.movementAmplitudeBand === b.movementAmplitudeBand
  );
}

function sessionIsOrderControlled(
  session: ExperimentSession,
  currentConfigId: string,
  candidateConfigId: string,
): boolean {
  if (!session.randomizationSeed) return false;
  const primaryBlocks = session.blockOrder.filter((b) => b.blockRole !== "warmup");
  const curCount = primaryBlocks.filter((b) => b.sensitivityConfigId === currentConfigId).length;
  const candCount = primaryBlocks.filter((b) => b.sensitivityConfigId === candidateConfigId).length;
  // Counterbalanced ABBA / BAAB has at least 2 primary blocks per config
  return curCount >= 2 && candCount >= 2;
}

function primaryDelta(current: ScenarioCellSummary, candidate: ScenarioCellSummary): number | null {
  if (current.mode === "tracking") {
    if (
      current.meanTrackingTimeOnTarget === null ||
      candidate.meanTrackingTimeOnTarget === null
    ) {
      return null;
    }
    return candidate.meanTrackingTimeOnTarget - current.meanTrackingTimeOnTarget;
  }
  return candidate.hitRate - current.hitRate;
}

/**
 * Pairs matched equivalent scenario cells across `controlled_comparison` sessions
 * for `(currentConfigId, candidateConfigId)` and verifies order control, replication
 * count, and directional consistency across sessions.
 *
 * Returns `null` when no qualifying controlled comparison sessions exist.
 */
export function buildCandidateComparisons(args: {
  sessions: ExperimentSession[];
  trialsBySession: Map<string, TrialRecord[]>;
  currentConfigId: string;
  candidateConfigId: string;
  includeCarryover?: boolean;
  hasIndependentFatigueEvidence?: boolean;
}): CandidateComparisonInput | null {
  const { currentConfigId, candidateConfigId } = args;
  if (!currentConfigId || !candidateConfigId || currentConfigId === candidateConfigId) {
    return null;
  }

  const includeCarryover = args.includeCarryover ?? false;
  const hasIndependentFatigueEvidence = args.hasIndependentFatigueEvidence ?? false;

  const relevantSessions = args.sessions.filter((session) => {
    if (session.protocol !== "controlled_comparison") return false;
    const cfgIds = new Set(
      session.blockOrder
        .filter((b) => b.blockRole !== "warmup")
        .map((b) => b.sensitivityConfigId),
    );
    return cfgIds.has(currentConfigId) && cfgIds.has(candidateConfigId);
  });

  if (!relevantSessions.length) return null;

  const orderControlled = relevantSessions.every((s) =>
    sessionIsOrderControlled(s, currentConfigId, candidateConfigId),
  );

  // Track per-cell session deltas for consistency + pooled trials for final summary
  const cellSessionDeltas = new Map<string, number[]>();
  const pooledCurrentByCell = new Map<string, TrialRecord[]>();
  const pooledCandidateByCell = new Map<string, TrialRecord[]>();

  for (const session of relevantSessions) {
    const rawTrials = (args.trialsBySession.get(session.id) ?? []).filter((t) => {
      if (t.blockRole === "warmup") return false;
      if (!includeCarryover && t.isCarryoverWindow) return false;
      return true;
    });
    const curTrials = rawTrials.filter((t) => t.sensitivityConfigId === currentConfigId);
    const candTrials = rawTrials.filter((t) => t.sensitivityConfigId === candidateConfigId);
    if (!curTrials.length || !candTrials.length) continue;

    const curSummaries = summarizeScenarioCells(curTrials, {
      includeWarmup: false,
      includeCarryover,
      hasIndependentFatigueEvidence,
    });
    const candSummaries = summarizeScenarioCells(candTrials, {
      includeWarmup: false,
      includeCarryover,
      hasIndependentFatigueEvidence,
    });

    const curMap = new Map(curSummaries.map((s) => [scenarioCellKey(s), s]));
    const candMap = new Map(candSummaries.map((s) => [scenarioCellKey(s), s]));

    for (const [cellKey, curSum] of curMap.entries()) {
      const candSum = candMap.get(cellKey);
      if (!candSum || !areCellsComparable(curSum, candSum)) continue;

      const delta = primaryDelta(curSum, candSum);
      if (delta !== null) {
        const list = cellSessionDeltas.get(cellKey);
        if (list) list.push(delta);
        else cellSessionDeltas.set(cellKey, [delta]);
      }

      const poolCur = curTrials.filter((t) => scenarioCellKey(t) === cellKey);
      const poolCand = candTrials.filter((t) => scenarioCellKey(t) === cellKey);
      pooledCurrentByCell.set(cellKey, [
        ...(pooledCurrentByCell.get(cellKey) ?? []),
        ...poolCur,
      ]);
      pooledCandidateByCell.set(cellKey, [
        ...(pooledCandidateByCell.get(cellKey) ?? []),
        ...poolCand,
      ]);
    }
  }

  const matchedPairs: MatchedCellComparison[] = [];
  for (const [cellKey, deltas] of cellSessionDeltas.entries()) {
    const curTrials = pooledCurrentByCell.get(cellKey) ?? [];
    const candTrials = pooledCandidateByCell.get(cellKey) ?? [];
    const [curSummary] = summarizeScenarioCells(curTrials, {
      includeWarmup: false,
      includeCarryover,
      hasIndependentFatigueEvidence,
    });
    const [candSummary] = summarizeScenarioCells(candTrials, {
      includeWarmup: false,
      includeCarryover,
      hasIndependentFatigueEvidence,
    });
    if (!curSummary || !candSummary) continue;

    // Direction consistent when all non-zero session deltas share the same sign
    const nonZeroSigns = deltas.filter((d) => Math.abs(d) > 1e-6).map((d) => Math.sign(d));
    const consistentDirection =
      nonZeroSigns.length > 0 && nonZeroSigns.every((sign) => sign === nonZeroSigns[0]);

    matchedPairs.push({
      current: curSummary,
      candidate: candSummary,
      sessionCount: deltas.length,
      consistentDirection,
    });
  }

  if (!matchedPairs.length) return null;

  return {
    currentConfigId,
    candidateConfigId,
    orderControlled,
    matchedPairs,
  };
}

export interface LearningCurvePoint {
  sessionId: string;
  recordedAt: number;
  isRetentionCheck: boolean;
  familiarity: SubjectiveScale | null;
  cells: Array<{
    cellKey: string;
    scenarioId: string;
    mode: ScenarioCellSummary["mode"];
    engagementType: ScenarioCellSummary["engagementType"];
    distanceBand: ScenarioCellSummary["distanceBand"];
    movementAmplitudeBand: ScenarioCellSummary["movementAmplitudeBand"];
    trialCount: number;
    hitRate: number;
    overshootRate: number | null;
    medianFlickDurationMs: number | null;
    meanTrackingTimeOnTarget: number | null;
  }>;
}

/** Projects chronological exposure snapshots into explicit per-cell learning-curve points. */
export function buildLearningCurve(exposures: ExposureSnapshot[]): LearningCurvePoint[] {
  return [...exposures]
    .sort((a, b) => a.recordedAt - b.recordedAt)
    .map((exp) => ({
      sessionId: exp.sessionId,
      recordedAt: exp.recordedAt,
      isRetentionCheck: exp.isRetentionCheck,
      familiarity: exp.familiarity,
      cells: exp.summaries.map((s) => ({
        cellKey: scenarioCellKey(s),
        scenarioId: s.scenarioId,
        mode: s.mode,
        engagementType: s.engagementType,
        distanceBand: s.distanceBand,
        movementAmplitudeBand: s.movementAmplitudeBand,
        trialCount: s.trialCount,
        hitRate: s.hitRate,
        overshootRate: s.overshootRate,
        medianFlickDurationMs: s.medianFlickDurationMs,
        meanTrackingTimeOnTarget: s.meanTrackingTimeOnTarget,
      })),
    }));
}

/** Checks whether a delayed retention session is now due for a sensitivity configuration. */
export function evaluateRetentionDue(args: {
  exposures: ExposureSnapshot[];
  now?: number;
}): {
  due: boolean;
  hoursSinceLastExposure: number | null;
  reason: string;
} {
  if (args.exposures.length < 2) {
    return {
      due: false,
      hoursSinceLastExposure: null,
      reason: "Complete at least 2 baseline/adaptation exposures before scheduling a retention check.",
    };
  }
  const ordered = [...args.exposures].sort((a, b) => a.recordedAt - b.recordedAt);
  const last = ordered[ordered.length - 1];
  const hours = Number((((args.now ?? Date.now()) - last.recordedAt) / 36e5).toFixed(1));
  const alreadyVerified = ordered.some((e) => e.isRetentionCheck);
  if (alreadyVerified) {
    return {
      due: false,
      hoursSinceLastExposure: hours,
      reason: "Delayed retention has already been verified for this exposure sequence.",
    };
  }
  if (hours >= EXPERIMENTAL_ADAPTATION_THRESHOLDS.retentionGapHours) {
    return {
      due: true,
      hoursSinceLastExposure: hours,
      reason: `${hours}h elapsed since your last exposure (>= ${EXPERIMENTAL_ADAPTATION_THRESHOLDS.retentionGapHours}h experimental gap). Run a retention check session.`,
    };
  }
  const remaining = (EXPERIMENTAL_ADAPTATION_THRESHOLDS.retentionGapHours - hours).toFixed(1);
  return {
    due: false,
    hoursSinceLastExposure: hours,
    reason: `Wait ~${remaining}h more before running a delayed retention check.`,
  };
}
