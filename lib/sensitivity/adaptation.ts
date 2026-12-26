import { scenarioCellKey } from "./metrics";
import type {
  AdaptationCellCoverage,
  AdaptationCellDelta,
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

function meanNullable(values: Array<number | null>): number | null {
  const valid = values.filter((v): v is number => v !== null && Number.isFinite(v));
  if (!valid.length) return null;
  return valid.reduce((acc, v) => acc + v, 0) / valid.length;
}

function indexByCellKey(summaries: ScenarioCellSummary[]): Map<string, ScenarioCellSummary> {
  const map = new Map<string, ScenarioCellSummary>();
  for (const s of summaries) {
    map.set(scenarioCellKey(s), s);
  }
  return map;
}

/**
 * Computes adaptation state from chronologically ordered exposure snapshots
 * for a single sensitivity configuration.
 *
 * Principles:
 * - Never reject a poor first exposure or accept a strong first exposure.
 * - Only compare equivalent, matched scenario cells across exposures.
 * - Surface missing or unequal scenario cells explicitly.
 */
export function evaluateAdaptationState(args: {
  profileId: string;
  sensitivityConfigId: string;
  exposures: ExposureSnapshot[];
  subjectiveReports?: SubjectiveReport[];
}): AdaptationState {
  const ordered = [...args.exposures].sort((a, b) => a.recordedAt - b.recordedAt);
  const notes: string[] = [];
  const emptyCoverage: AdaptationCellCoverage = {
    matchedKeys: [],
    missingInLatestKeys: [],
    missingInEarliestKeys: [],
    isUnequal: false,
  };
  const emptyDeltas = {
    hitRateDelta: null,
    overshootRateDelta: null,
    undershootRateDelta: null,
    flickDurationDeltaMs: null,
    trackingTimeOnTargetDelta: null,
  };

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
      cellCoverage: emptyCoverage,
      perCellDeltas: [],
      dimensionDeltas: emptyDeltas,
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

  const firstMap = indexByCellKey(first.summaries);
  const latestMap = indexByCellKey(latest.summaries);
  const matchedKeys: string[] = [];
  const missingInLatestKeys: string[] = [];
  const missingInEarliestKeys: string[] = [];
  const perCellDeltas: AdaptationCellDelta[] = [];

  for (const key of firstMap.keys()) {
    if (latestMap.has(key)) matchedKeys.push(key);
    else missingInLatestKeys.push(key);
  }
  for (const key of latestMap.keys()) {
    if (!firstMap.has(key)) missingInEarliestKeys.push(key);
  }

  const isUnequal = missingInLatestKeys.length > 0 || missingInEarliestKeys.length > 0;
  const cellCoverage: AdaptationCellCoverage = {
    matchedKeys,
    missingInLatestKeys,
    missingInEarliestKeys,
    isUnequal,
  };

  if (ordered.length >= 2) {
    for (const key of matchedKeys) {
      const f = firstMap.get(key)!;
      const l = latestMap.get(key)!;
      perCellDeltas.push({
        cellKey: key,
        scenarioId: f.scenarioId,
        mode: f.mode,
        engagementType: f.engagementType,
        distanceBand: f.distanceBand,
        movementAmplitudeBand: f.movementAmplitudeBand,
        hitRateDelta: l.hitRate - f.hitRate,
        overshootRateDelta: diff(f.overshootRate, l.overshootRate),
        undershootRateDelta: diff(f.undershootRate, l.undershootRate),
        flickDurationDeltaMs: diff(f.medianFlickDurationMs, l.medianFlickDurationMs),
        trackingTimeOnTargetDelta: diff(f.meanTrackingTimeOnTarget, l.meanTrackingTimeOnTarget),
      });
    }
    if (isUnequal) {
      notes.push(
        `Exposure cell sets are unequal (${matchedKeys.length} matched, ${missingInLatestKeys.length} missing in latest, ${missingInEarliestKeys.length} missing in earliest). Deltas use matched cells only.`,
      );
    }
  }

  const dimensionDeltas =
    perCellDeltas.length > 0
      ? {
          hitRateDelta: meanNullable(perCellDeltas.map((d) => d.hitRateDelta)),
          overshootRateDelta: meanNullable(perCellDeltas.map((d) => d.overshootRateDelta)),
          undershootRateDelta: meanNullable(perCellDeltas.map((d) => d.undershootRateDelta)),
          flickDurationDeltaMs: meanNullable(perCellDeltas.map((d) => d.flickDurationDeltaMs)),
          trackingTimeOnTargetDelta: meanNullable(
            perCellDeltas.map((d) => d.trackingTimeOnTargetDelta),
          ),
        }
      : emptyDeltas;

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

  let status: AdaptationStatus;
  if (ordered.length < 2) {
    status = "collecting";
    notes.push("Only 1 exposure recorded; immediate performance must not be treated as final.");
  } else if (matchedKeys.length === 0) {
    status = "inconclusive";
    notes.push("No equivalent matched scenario cells exist across earliest and latest exposures.");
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
      `Completed ${ordered.length} exposures with ${matchedKeys.length} matched cell(s) and retention verified after ${retentionGapHours}h.`,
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
    cellCoverage,
    perCellDeltas,
    dimensionDeltas,
    notes,
  };
}
