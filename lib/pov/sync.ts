import { computeSeekSeconds, DEFAULT_LEAD_IN_SECONDS } from "./timestamps.ts";
import type {
  ConfidenceLevel,
  CoverageResult,
  PovKillEvent,
  PovSyncAnchor,
  SyncComputation,
} from "./types";

const MAX_VERIFIED_RESIDUAL_MS = 3500;
const FALLBACK_MATCH_DURATION_MS = 40 * 60 * 1000;

/**
 * Determines whether a Twitch VOD overlaps a Valorant match window.
 */
export function computeVodCoverage(params: {
  matchStartMs: number;
  matchDurationMs: number;
  vodStartMs: number;
  vodDurationSeconds: number;
}): CoverageResult {
  const { matchStartMs, vodStartMs, vodDurationSeconds } = params;
  const matchDurationMs =
    params.matchDurationMs > 0 ? params.matchDurationMs : FALLBACK_MATCH_DURATION_MS;
  const vodDurationMs = Math.max(0, vodDurationSeconds * 1000);

  if (matchStartMs <= 0 || vodStartMs <= 0 || vodDurationMs <= 0) {
    return {
      coverage: "none",
      overlapStartMs: null,
      overlapEndMs: null,
      overlapMs: 0,
      matchStartInVodMs: null,
      streamStartedBeforeMatch: false,
      streamEndedBeforeMatchEnd: false,
    };
  }

  const matchEndMs = matchStartMs + matchDurationMs;
  const vodEndMs = vodStartMs + vodDurationMs;

  const overlapStartMs = Math.max(matchStartMs, vodStartMs);
  const overlapEndMs = Math.min(matchEndMs, vodEndMs);
  const overlapMs = Math.max(0, overlapEndMs - overlapStartMs);

  if (overlapMs <= 0) {
    return {
      coverage: "none",
      overlapStartMs: null,
      overlapEndMs: null,
      overlapMs: 0,
      matchStartInVodMs: null,
      streamStartedBeforeMatch: vodStartMs <= matchStartMs,
      streamEndedBeforeMatchEnd: vodEndMs < matchEndMs,
    };
  }

  const streamStartedBeforeMatch = vodStartMs <= matchStartMs;
  const streamEndedBeforeMatchEnd = vodEndMs < matchEndMs;
  const coverage = overlapMs >= matchDurationMs * 0.9 ? "full" : "partial";
  const matchStartInVodMs = matchStartMs - vodStartMs;

  return {
    coverage,
    overlapStartMs,
    overlapEndMs,
    overlapMs,
    matchStartInVodMs,
    streamStartedBeforeMatch,
    streamEndedBeforeMatchEnd,
  };
}

export type KillWindowEvent = {
  role: "my_kill" | "my_death";
  roundNumber: number;
  timeInRoundMs: number;
  timeInMatchMs: number | null;
};

export type KillWindowCoverageResult = {
  hasOverlap: boolean;
  coverage: "full" | "partial" | "none";
  killsCovered: number;
  deathsCovered: number;
  eventsCovered: number;
  coveredKillIndices: number[];
  coveredDeathIndices: number[];
  /** 0..1 fraction of qualifying kills covered by the VOD. */
  killCoverageRatio: number;
  /** Compactness score: prefers VODs covering more kills/deaths with tight overlap. */
  relevanceScore: number;
  matchStartInVodMs: number | null;
};

/**
 * Lightweight kill-window overlap check for both full VODs AND short clipped videos/highlights.
 * Unlike whole-match overlap, a short 90-second clip covering even 1 qualifying kill is accepted.
 */
export function computeKillWindowCoverage(params: {
  matchStartMs: number;
  matchDurationMs: number;
  vodStartMs: number;
  vodDurationSeconds: number;
  events: KillWindowEvent[];
  paddingMs?: number;
}): KillWindowCoverageResult {
  const { matchStartMs, vodStartMs, vodDurationSeconds, events } = params;
  // Calibrated from real Klips ground truth (waterfallvlrt +3.7..8.2s, scttino -21..+25s)
  const paddingMs = params.paddingMs ?? 60_000;
  const vodDurationMs = Math.max(0, vodDurationSeconds * 1000);

  if (matchStartMs <= 0 || vodStartMs <= 0 || vodDurationMs <= 0) {
    return {
      hasOverlap: false,
      coverage: "none",
      killsCovered: 0,
      deathsCovered: 0,
      eventsCovered: 0,
      coveredKillIndices: [],
      coveredDeathIndices: [],
      killCoverageRatio: 0,
      relevanceScore: 0,
      matchStartInVodMs: null,
    };
  }

  const winStart = vodStartMs - paddingMs;
  const winEnd = vodStartMs + vodDurationMs + paddingMs;

  const coveredKillIndices: number[] = [];
  const coveredDeathIndices: number[] = [];
  let totalKills = 0;

  for (let i = 0; i < events.length; i += 1) {
    const ev = events[i];
    if (ev.role === "my_kill") totalKills += 1;
    const { elapsedMs } = estimateMatchElapsedMs(ev);
    const eventUtcMs = matchStartMs + elapsedMs;
    if (eventUtcMs >= winStart && eventUtcMs <= winEnd) {
      if (ev.role === "my_kill") coveredKillIndices.push(i);
      else coveredDeathIndices.push(i);
    }
  }

  const killsCovered = coveredKillIndices.length;
  const deathsCovered = coveredDeathIndices.length;
  const eventsCovered = killsCovered + deathsCovered;
  const matchCoverage = computeVodCoverage({
    matchStartMs,
    matchDurationMs: params.matchDurationMs,
    vodStartMs,
    vodDurationSeconds,
  });

  // Accept if at least 1 kill OR (1 death + positive match overlap) falls in the VOD window.
  // Primary objective is finding VODs that collaborate with our kills (even short clipped VODs).
  const hasOverlap = killsCovered > 0 || (deathsCovered > 0 && matchCoverage.coverage !== "none");
  const killCoverageRatio = totalKills > 0 ? killsCovered / totalKills : 0;

  // Favor VODs covering both kills AND deaths, with bonus for multiple kills.
  const bothSidesBonus = killsCovered > 0 && deathsCovered > 0 ? 2.0 : 0;
  const relevanceScore = killsCovered * 1.5 + deathsCovered * 1.0 + bothSidesBonus;

  return {
    hasOverlap,
    coverage: !hasOverlap
      ? "none"
      : matchCoverage.coverage === "full" || (totalKills > 0 && killsCovered === totalKills)
        ? "full"
        : "partial",
    killsCovered,
    deathsCovered,
    eventsCovered,
    coveredKillIndices,
    coveredDeathIndices,
    killCoverageRatio,
    relevanceScore,
    matchStartInVodMs: hasOverlap ? matchStartMs - vodStartMs : null,
  };
}

/**
 * Creates a wall-clock anchor based on match.started_at vs VOD.created_at.
 * Always tagged as api_metadata / wall_clock with low-to-moderate confidence (never verified).
 */
export function buildWallClockAnchor(params: {
  matchVodLinkId: number;
  matchStartMs: number;
  vodStartMs: number;
  estimatedStreamDelayMs?: number;
  now?: number;
}): PovSyncAnchor {
  const delayMs = params.estimatedStreamDelayMs ?? 0;
  const vodElapsedMs = Math.round(params.matchStartMs - params.vodStartMs + delayMs);
  return {
    matchVodLinkId: params.matchVodLinkId,
    anchorType: "match_start",
    matchElapsedMs: 0,
    vodElapsedMs,
    confidence: 0.45,
    source: "wall_clock",
    notes: "Initial wall-clock estimate (does not account for exact stream delay, agent select, or pauses).",
    createdAt: params.now ?? Date.now(),
  };
}

function weightedMedian(items: Array<{ value: number; weight: number }>): number {
  if (!items.length) return 0;
  const sorted = [...items].sort((a, b) => a.value - b.value);
  const totalWeight = sorted.reduce((sum, item) => sum + Math.max(0.01, item.weight), 0);
  let cumulative = 0;
  for (const item of sorted) {
    cumulative += Math.max(0.01, item.weight);
    if (cumulative >= totalWeight / 2) {
      return item.value;
    }
  }
  return sorted[sorted.length - 1].value;
}

function isStrongAnchor(anchor: PovSyncAnchor): boolean {
  return anchor.source === "manual" || anchor.source === "event_verified";
}

/**
 * Computes VOD-to-match synchronization parameters from one or more anchors.
 *
 * Relationship: vodElapsedMs = matchElapsedMs * driftRate + offsetMs
 *
 * Rules:
 * - Multiple strong anchors (manual / event_verified) with low residual => "verified"
 * - Single manual / event_verified anchor => "verified" (with slightly lower confidence than 2+)
 * - Only wall_clock / api_metadata anchors => "estimated" (or "approximate" on partial coverage)
 * - No anchors or no overlap => "failed" / "pending"
 */
export function computeSyncFromAnchors(
  anchors: PovSyncAnchor[],
  coverage?: CoverageResult,
): SyncComputation {
  if (coverage && coverage.coverage === "none") {
    return {
      syncStatus: "failed",
      syncConfidence: 0,
      offsetMs: null,
      driftRate: 1,
      anchorCount: anchors.length,
      verifiedAnchorCount: 0,
      residualMs: null,
      syncMethod: "no_overlap",
      syncNotes: "VOD time window does not overlap this match.",
    };
  }

  if (!anchors.length) {
    return {
      syncStatus: "pending",
      syncConfidence: 0,
      offsetMs: null,
      driftRate: 1,
      anchorCount: 0,
      verifiedAnchorCount: 0,
      residualMs: null,
      syncMethod: "none",
      syncNotes: "No synchronization anchors available yet.",
    };
  }

  const strongAnchors = anchors.filter(isStrongAnchor);
  const activeAnchors = strongAnchors.length > 0 ? strongAnchors : anchors;

  const offsets = activeAnchors.map((anchor) => ({
    value: anchor.vodElapsedMs - anchor.matchElapsedMs,
    weight: Math.max(0.1, anchor.confidence),
  }));

  const offsetMs = Math.round(weightedMedian(offsets));

  // Optional simple drift rate when we have 2+ strong anchors spanning >= 5 minutes
  let driftRate = 1;
  if (strongAnchors.length >= 2) {
    const byMatch = [...strongAnchors].sort((a, b) => a.matchElapsedMs - b.matchElapsedMs);
    const first = byMatch[0];
    const last = byMatch[byMatch.length - 1];
    const matchSpan = last.matchElapsedMs - first.matchElapsedMs;
    if (matchSpan >= 5 * 60 * 1000) {
      const vodSpan = last.vodElapsedMs - first.vodElapsedMs;
      const candidateDrift = vodSpan / matchSpan;
      // Guard against bad manual anchor typos (allow ±2% clock drift max)
      if (candidateDrift >= 0.98 && candidateDrift <= 1.02) {
        driftRate = candidateDrift;
      }
    }
  }

  // Recompute intercept around weighted median if drift was applied
  const refinedOffsetMs = Math.round(
    weightedMedian(
      activeAnchors.map((anchor) => ({
        value: anchor.vodElapsedMs - anchor.matchElapsedMs * driftRate,
        weight: Math.max(0.1, anchor.confidence),
      })),
    ),
  );

  // Measure residual error (max deviation from fitted offset)
  let residualMs: number | null = null;
  if (activeAnchors.length >= 2) {
    const deviations = activeAnchors.map((anchor) =>
      Math.abs(anchor.vodElapsedMs - (anchor.matchElapsedMs * driftRate + refinedOffsetMs)),
    );
    residualMs = Math.round(Math.max(...deviations));
  }

  const isPartial = coverage?.coverage === "partial";

  if (strongAnchors.length >= 2) {
    const consistent = residualMs !== null && residualMs <= MAX_VERIFIED_RESIDUAL_MS;
    if (consistent) {
      return {
        syncStatus: "verified",
        syncConfidence: isPartial ? 0.88 : 0.95,
        offsetMs: refinedOffsetMs,
        driftRate,
        anchorCount: anchors.length,
        verifiedAnchorCount: strongAnchors.length,
        residualMs,
        syncMethod: "multi_anchor_verified",
        syncNotes: `Synchronized using ${strongAnchors.length} verified anchors (max residual ${Math.round((residualMs ?? 0) / 1000)}s).`,
      };
    }
    return {
      syncStatus: "approximate",
      syncConfidence: 0.55,
      offsetMs: refinedOffsetMs,
      driftRate: 1,
      anchorCount: anchors.length,
      verifiedAnchorCount: strongAnchors.length,
      residualMs,
      syncMethod: "multi_anchor_divergent",
      syncNotes: `Verified anchors diverge by ${Math.round((residualMs ?? 0) / 1000)}s — possible pause, break, or missing VOD segment.`,
    };
  }

  if (strongAnchors.length === 1) {
    return {
      syncStatus: "verified",
      syncConfidence: isPartial ? 0.78 : 0.85,
      offsetMs: refinedOffsetMs,
      driftRate: 1,
      anchorCount: anchors.length,
      verifiedAnchorCount: 1,
      residualMs: null,
      syncMethod: "single_anchor_verified",
      syncNotes: "Anchored by 1 verified event. Add a second anchor in a later round to verify drift/pauses.",
    };
  }

  // Only weak wall-clock / metadata anchors
  return {
    syncStatus: isPartial ? "approximate" : "estimated",
    syncConfidence: isPartial ? 0.35 : 0.45,
    offsetMs,
    driftRate: 1,
    anchorCount: anchors.length,
    verifiedAnchorCount: 0,
    residualMs: null,
    syncMethod: "wall_clock_estimate",
    syncNotes: isPartial
      ? "Partial VOD coverage with wall-clock estimate only. Calibrate with a known round or kill timestamp."
      : "Estimated from match start time vs VOD start time. May be off by stream delay, agent select, or pauses.",
  };
}

export type MappedKillTimestamp = {
  vodTimestampMs: number;
  seekTimestampSeconds: number;
  leadInSeconds: number;
  confidenceLevel: ConfidenceLevel;
  confidenceScore: number;
};

/**
 * Estimates a kill's elapsed match time in ms if `timeInMatchMs` is absent from the API.
 */
export function estimateMatchElapsedMs(kill: Pick<PovKillEvent, "roundNumber" | "timeInMatchMs" | "timeInRoundMs">): {
  elapsedMs: number;
  isEstimated: boolean;
} {
  if (kill.timeInMatchMs !== null && kill.timeInMatchMs >= 0) {
    return { elapsedMs: kill.timeInMatchMs, isEstimated: false };
  }
  // Rough fallback when match-relative time is missing: ~100s average round length
  const avgRoundMs = 100 * 1000;
  const elapsedMs = Math.max(0, (kill.roundNumber - 1) * avgRoundMs + kill.timeInRoundMs);
  return { elapsedMs, isEstimated: true };
}

/**
 * Maps a confirmed kill event to a Twitch VOD playback timestamp.
 * Returns null if sync has no offset or the mapped timestamp falls outside the VOD bounds.
 */
export function mapKillToVodTimestamp(params: {
  kill: Pick<PovKillEvent, "roundNumber" | "timeInMatchMs" | "timeInRoundMs">;
  sync: SyncComputation;
  vodDurationSeconds: number;
  leadInSeconds?: number;
}): MappedKillTimestamp | null {
  const { kill, sync, vodDurationSeconds } = params;
  const leadInSeconds = params.leadInSeconds ?? DEFAULT_LEAD_IN_SECONDS;

  if (sync.offsetMs === null || sync.syncStatus === "failed" || sync.syncStatus === "pending") {
    return null;
  }

  const { elapsedMs, isEstimated } = estimateMatchElapsedMs(kill);
  const vodTimestampMs = Math.round(elapsedMs * sync.driftRate + sync.offsetMs);
  const vodDurationMs = Math.max(0, vodDurationSeconds * 1000);

  if (vodTimestampMs < 0) return null;
  if (vodDurationMs > 0 && vodTimestampMs > vodDurationMs) return null;

  let confidenceLevel: ConfidenceLevel;
  let confidenceScore = sync.syncConfidence;

  if (sync.syncStatus === "verified" && !isEstimated) {
    confidenceLevel = "verified";
  } else if (sync.syncStatus === "estimated" && !isEstimated) {
    confidenceLevel = "estimated";
  } else {
    confidenceLevel = "approximate";
    if (isEstimated) {
      confidenceScore = Math.min(confidenceScore, 0.4);
    }
  }

  const seekTimestampSeconds = computeSeekSeconds(vodTimestampMs, leadInSeconds);

  return {
    vodTimestampMs,
    seekTimestampSeconds,
    leadInSeconds,
    confidenceLevel,
    confidenceScore,
  };
}
