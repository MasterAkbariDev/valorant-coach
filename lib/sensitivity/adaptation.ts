import type {
  AdaptationState,
  AdaptationStatus,
  ScenarioCellSummary,
  SubjectiveReport,
  SubjectiveScale,
} from "./types";

/**
 * EXPERIMENTAL adaptation thresholds.
 * Starting hypotheses only — calibrate with real player exposure logs.
 */
export const EXPERIMENTAL_ADAPTATION_THRESHOLDS = {
  minExposuresForDecision: 3,
  retentionGapHours: 24,
  maxNoveltyFamiliarity: 3,
} as const;

export interface ExposureSnapshot {
  sessionId: string;
  recordedAt: number;
  isRetentionCheck: boolean;
  summaries: ScenarioCellSummary[];
  familiarity: SubjectiveScale | null;
}

function diff(a: number | null, b: number | null): number | null {
  if (a === null || b === null) return null;
  return b - a;
}

function avgMetric(summaries: ScenarioCellSummary[], pick: (s: ScenarioCellSummary) => number | null): number | null {
  const vals = summaries.map(pick).filter((v): v is number => v !== null && Number.isFinite(v));
  if (!vals.length) return null;
  return vals.reduce((acc, v) => acc + v, 0) / vals.length;
}

/**
 * Computes adaptation state from chronologically ordered exposure snapshots
 * for a single sensitivity configuration.
 *
 * Principle: Never reject a poor first exposure or accept a strong first exposure.
 */
export function evaluateAdaptationState(args: {
  profileId: string;
  sensitivityConfigId: string;
  exposures: ExposureSnapshot[];
  subjectiveReports?: SubjectiveReport[];
}): AdaptationState {
  const ordered = [...args.exposures].sort((a, b) => a.recordedAt - b.recordedAt);
  const notes: string[] = [];

  if (!ordered.length) {
    return {
      profileId: args.profileId,
      sensitivityConfigId: args.sensitivityConfigId,
      status: "baseline_needed",
      exposureCount: 0,
      firstExposureAt: null,
      lastExposureAt: null,
      elapsedHours: null,
      latestFamiliarity: null,
      retentionChecked: false,
      retentionGapHours: null,
      dimensionDeltas: {
        hitRateDelta: null,
        overshootRateDelta: null,
        undershootRateDelta: null,
        flickDurationDeltaMs: null,
        trackingTimeOnTargetDelta: null,
      },
      notes: ["No matched exposures recorded yet for this sensitivity configuration."],
    };
  }

  const first = ordered[0];
  const latest = ordered[ordered.length - 1];
  const elapsedHours = Number(((latest.recordedAt - first.recordedAt) / 36e5).toFixed(2));

  const latestReport = (args.subjectiveReports ?? [])
    .filter((r) => r.sensitivityConfigId === args.sensitivityConfigId && r.familiarity !== null)
    .sort((a, b) => b.recordedAt - a.recordedAt)[0];
  const latestFamiliarity = latest.familiarity ?? latestReport?.familiarity ?? null;

  const retentionExposures = ordered.filter((e) => e.isRetentionCheck);
  let retentionChecked = false;
  let retentionGapHours: number | null = null;
  if (retentionExposures.length > 0 && ordered.length >= 2) {
    const ret = retentionExposures[retentionExposures.length - 1];
    const prior = ordered.filter((e) => e.recordedAt < ret.recordedAt);
    if (prior.length > 0) {
      const gap = (ret.recordedAt - prior[prior.length - 1].recordedAt) / 36e5;
      retentionGapHours = Number(gap.toFixed(2));
      retentionChecked = gap >= EXPERIMENTAL_ADAPTATION_THRESHOLDS.retentionGapHours;
    }
  }

  const dimensionDeltas = {
    hitRateDelta: diff(
      avgMetric(first.summaries, (s) => s.hitRate),
      avgMetric(latest.summaries, (s) => s.hitRate),
    ),
    overshootRateDelta: diff(
      avgMetric(first.summaries, (s) => s.overshootRate),
      avgMetric(latest.summaries, (s) => s.overshootRate),
    ),
    undershootRateDelta: diff(
      avgMetric(first.summaries, (s) => s.undershootRate),
      avgMetric(latest.summaries, (s) => s.undershootRate),
    ),
    flickDurationDeltaMs: diff(
      avgMetric(first.summaries, (s) => s.medianFlickDurationMs),
      avgMetric(latest.summaries, (s) => s.medianFlickDurationMs),
    ),
    trackingTimeOnTargetDelta: diff(
      avgMetric(first.summaries, (s) => s.meanTrackingTimeOnTarget),
      avgMetric(latest.summaries, (s) => s.meanTrackingTimeOnTarget),
    ),
  };

  let status: AdaptationStatus;
  if (ordered.length < 2) {
    status = "collecting";
    notes.push("Only 1 exposure recorded; immediate performance must not be treated as final.");
  } else if (
    latestFamiliarity !== null &&
    latestFamiliarity <= EXPERIMENTAL_ADAPTATION_THRESHOLDS.maxNoveltyFamiliarity
  ) {
    status = "adapting";
    notes.push(
      `Self-reported familiarity is ${latestFamiliarity}/7; treat performance as still adapting.`,
    );
  } else if (ordered.length < EXPERIMENTAL_ADAPTATION_THRESHOLDS.minExposuresForDecision) {
    status = "adapting";
    notes.push(
      `${ordered.length}/${EXPERIMENTAL_ADAPTATION_THRESHOLDS.minExposuresForDecision} exposures completed.`,
    );
  } else if (retentionChecked) {
    status = "stabilized";
    notes.push(
      `Completed ${ordered.length} exposures including a retention check after ${retentionGapHours}h.`,
    );
  } else {
    status = "inconclusive";
    notes.push(
      `Multiple exposures exist (${ordered.length}), but delayed retention (>= ${EXPERIMENTAL_ADAPTATION_THRESHOLDS.retentionGapHours}h) has not yet been verified.`,
    );
  }

  return {
    profileId: args.profileId,
    sensitivityConfigId: args.sensitivityConfigId,
    status,
    exposureCount: ordered.length,
    firstExposureAt: first.recordedAt,
    lastExposureAt: latest.recordedAt,
    elapsedHours,
    latestFamiliarity,
    retentionChecked,
    retentionGapHours,
    dimensionDeltas,
    notes,
  };
}
