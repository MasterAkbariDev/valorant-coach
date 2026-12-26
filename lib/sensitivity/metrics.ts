import type {
  AimMode,
  DistanceBand,
  ScenarioCellSummary,
  TrialMetrics,
  TrialRecord,
  TrialTelemetry,
} from "./types";

/**
 * EXPERIMENTAL distance-band thresholds (degrees of initial angular displacement).
 * Must be calibrated against real telemetry before treating as fixed standards.
 */
export const EXPERIMENTAL_DISTANCE_BANDS = {
  longMaxDeg: 8,
  mediumMaxDeg: 25,
} as const;

export function classifyDistanceBand(initialAngularDistanceDeg: number): DistanceBand {
  if (initialAngularDistanceDeg < EXPERIMENTAL_DISTANCE_BANDS.longMaxDeg) return "long";
  if (initialAngularDistanceDeg < EXPERIMENTAL_DISTANCE_BANDS.mediumMaxDeg) return "medium";
  return "close";
}

function mean(values: number[]): number | null {
  if (!values.length) return null;
  return values.reduce((acc, v) => acc + v, 0) / values.length;
}

function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function percentile(values: number[], p: number): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = (sorted.length - 1) * p;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

function iqr(values: number[]): number | null {
  if (values.length < 2) return null;
  const q1 = percentile(values, 0.25);
  const q3 = percentile(values, 0.75);
  if (q1 === null || q3 === null) return null;
  return q3 - q1;
}

function coefficientOfVariation(values: number[]): number | null {
  if (values.length < 2) return null;
  const avg = mean(values);
  if (avg === null || avg === 0) return null;
  const variance = values.reduce((acc, v) => acc + (v - avg) ** 2, 0) / values.length;
  return Math.sqrt(variance) / Math.abs(avg);
}

function computeTrackingStats(telemetry: TrialTelemetry): {
  timeOnTarget: number | null;
  meanErrorDeg: number | null;
} {
  const samples = telemetry.samples;
  if (!samples || !samples.length) {
    return { timeOnTarget: null, meanErrorDeg: null };
  }
  let onTargetCount = 0;
  let errSum = 0;
  for (const s of samples) {
    const dy = s.yawDeg - s.targetYawDeg;
    const dp = s.pitchDeg - s.targetPitchDeg;
    const dist = Math.hypot(dy, dp);
    errSum += dist;
    if (s.onTarget ?? dist <= telemetry.targetRadiusDeg) {
      onTargetCount += 1;
    }
  }
  return {
    timeOnTarget: onTargetCount / samples.length,
    meanErrorDeg: errSum / samples.length,
  };
}

/**
 * Deterministic multi-dimensional metrics for one objective trial.
 * Records overshoot/undershoot neutrally — never attributes cause to sensitivity.
 */
export function computeTrialMetrics(mode: AimMode, telemetry: TrialTelemetry): TrialMetrics {
  const signedErr = telemetry.initialStrokeSignedErrorDeg;
  const threshold = telemetry.targetRadiusDeg;

  const isFlickLike = mode === "flick" || mode === "micro_adjust" || mode === "switching";
  let overshoot: boolean | null = null;
  let overshootMagnitudeDeg: number | null = null;
  let undershoot: boolean | null = null;
  let undershootMagnitudeDeg: number | null = null;

  if (isFlickLike && signedErr !== null && Number.isFinite(signedErr)) {
    if (signedErr > threshold) {
      overshoot = true;
      overshootMagnitudeDeg = signedErr - threshold;
      undershoot = false;
      undershootMagnitudeDeg = 0;
    } else if (signedErr < -threshold) {
      overshoot = false;
      overshootMagnitudeDeg = 0;
      undershoot = true;
      undershootMagnitudeDeg = Math.abs(signedErr) - threshold;
    } else {
      overshoot = false;
      overshootMagnitudeDeg = 0;
      undershoot = false;
      undershootMagnitudeDeg = 0;
    }
  }

  let pathEfficiency: number | null = null;
  if (
    isFlickLike &&
    telemetry.totalPathDeg !== null &&
    telemetry.totalPathDeg > 0 &&
    telemetry.initialAngularDistanceDeg > 0
  ) {
    pathEfficiency = Math.min(1, telemetry.initialAngularDistanceDeg / telemetry.totalPathDeg);
  }

  const tracking = mode === "tracking" ? computeTrackingStats(telemetry) : { timeOnTarget: null, meanErrorDeg: null };

  return {
    overshoot,
    overshootMagnitudeDeg,
    undershoot,
    undershootMagnitudeDeg,
    initialMovementErrorDeg: signedErr,
    microCorrectionCount: telemetry.microCorrectionCount,
    pathEfficiency,
    stoppingPrecisionDegPerSec: telemetry.stoppingSpeedDegPerSec,
    flickDurationMs: isFlickLike ? telemetry.durationMs : null,
    hitConfirmed: telemetry.hitConfirmed,
    trackingTimeOnTarget: tracking.timeOnTarget,
    trackingMeanErrorDeg: tracking.meanErrorDeg,
  };
}

function segmentFatigueDrift(ordered: TrialRecord[]): ScenarioCellSummary["fatigueDrift"] {
  if (ordered.length < 3) {
    return {
      flickDurationDeltaMs: null,
      overshootRateDelta: null,
      trackingTimeOnTargetDelta: null,
    };
  }
  const chunk = Math.max(1, Math.floor(ordered.length / 3));
  const early = ordered.slice(0, chunk);
  const late = ordered.slice(ordered.length - chunk);

  const delta = (earlyVals: number[], lateVals: number[]) => {
    const e = mean(earlyVals);
    const l = mean(lateVals);
    return e !== null && l !== null ? l - e : null;
  };

  const num = (items: TrialRecord[], fn: (m: TrialMetrics) => number | null) =>
    items.map((t) => fn(t.metrics)).filter((v): v is number => v !== null && Number.isFinite(v));

  return {
    flickDurationDeltaMs: delta(
      num(early, (m) => m.flickDurationMs),
      num(late, (m) => m.flickDurationMs),
    ),
    overshootRateDelta: delta(
      num(early, (m) => (m.overshoot === null ? null : m.overshoot ? 1 : 0)),
      num(late, (m) => (m.overshoot === null ? null : m.overshoot ? 1 : 0)),
    ),
    trackingTimeOnTargetDelta: delta(
      num(early, (m) => m.trackingTimeOnTarget),
      num(late, (m) => m.trackingTimeOnTarget),
    ),
  };
}

/**
 * Summarizes trials strictly within matched (scenarioId, mode, distanceBand, sensitivityConfigId) cells.
 * Warmup and carryover-flagged trials can be excluded via options (default: exclude warmup).
 */
export function summarizeScenarioCells(
  trials: TrialRecord[],
  options?: { includeWarmup?: boolean; includeCarryover?: boolean },
): ScenarioCellSummary[] {
  const includeWarmup = options?.includeWarmup ?? false;
  const includeCarryover = options?.includeCarryover ?? true;

  const filtered = trials.filter((t) => {
    if (!includeWarmup && t.blockRole === "warmup") return false;
    if (!includeCarryover && t.isCarryoverWindow) return false;
    return true;
  });

  const groups = new Map<string, TrialRecord[]>();
  for (const trial of filtered) {
    const key = `${trial.scenarioId}::${trial.mode}::${trial.distanceBand}::${trial.sensitivityConfigId}`;
    const bucket = groups.get(key);
    if (bucket) bucket.push(trial);
    else groups.set(key, [trial]);
  }

  const summaries: ScenarioCellSummary[] = [];
  for (const bucket of groups.values()) {
    const ordered = [...bucket].sort((a, b) => a.blockIndex - b.blockIndex || a.trialIndex - b.trialIndex || a.recordedAt - b.recordedAt);
    const first = ordered[0];
    const collect = (fn: (m: TrialMetrics) => number | null) =>
      ordered.map((t) => fn(t.metrics)).filter((v): v is number => v !== null && Number.isFinite(v));

    const overshootFlags = collect((m) => (m.overshoot === null ? null : m.overshoot ? 1 : 0));
    const undershootFlags = collect((m) => (m.undershoot === null ? null : m.undershoot ? 1 : 0));
    const overshootMags = ordered
      .filter((t) => t.metrics.overshoot && t.metrics.overshootMagnitudeDeg !== null)
      .map((t) => t.metrics.overshootMagnitudeDeg as number);
    const undershootMags = ordered
      .filter((t) => t.metrics.undershoot && t.metrics.undershootMagnitudeDeg !== null)
      .map((t) => t.metrics.undershootMagnitudeDeg as number);
    const flickDurations = collect((m) => m.flickDurationMs);

    summaries.push({
      scenarioId: first.scenarioId,
      mode: first.mode,
      distanceBand: first.distanceBand,
      sensitivityConfigId: first.sensitivityConfigId,
      trialCount: ordered.length,
      hitRate: ordered.filter((t) => t.metrics.hitConfirmed).length / ordered.length,
      overshootRate: mean(overshootFlags),
      meanOvershootDeg: mean(overshootMags),
      undershootRate: mean(undershootFlags),
      meanUndershootDeg: mean(undershootMags),
      meanInitialErrorDeg: mean(collect((m) => m.initialMovementErrorDeg)),
      meanMicroCorrections: mean(collect((m) => m.microCorrectionCount)),
      medianPathEfficiency: median(collect((m) => m.pathEfficiency)),
      medianStoppingSpeedDegPerSec: median(collect((m) => m.stoppingPrecisionDegPerSec)),
      medianFlickDurationMs: median(flickDurations),
      flickDurationIqrMs: iqr(flickDurations),
      flickDurationCv: coefficientOfVariation(flickDurations),
      meanTrackingTimeOnTarget: mean(collect((m) => m.trackingTimeOnTarget)),
      meanTrackingErrorDeg: mean(collect((m) => m.trackingMeanErrorDeg)),
      fatigueDrift: segmentFatigueDrift(ordered),
    });
  }

  return summaries;
}
