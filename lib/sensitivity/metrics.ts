import type {
  AimMode,
  DistanceBand,
  EngagementType,
  MovementAmplitudeBand,
  PerformanceDrift,
  ScenarioCellSummary,
  TrackingSamplingStats,
  TrialMetrics,
  TrialRecord,
  TrialTelemetry,
} from "./types";

/**
 * EXPERIMENTAL angular movement amplitude bands (degrees).
 * Kept strictly separate from target world range (meters).
 */
export const EXPERIMENTAL_MOVEMENT_AMPLITUDE_BANDS = {
  smallMaxDeg: 8,
  mediumMaxDeg: 25,
} as const;

/**
 * EXPERIMENTAL physical/simulated target range bands (meters).
 * Never inferred from mouse movement amplitude.
 */
export const EXPERIMENTAL_TARGET_RANGE_BANDS_M = {
  closeMaxM: 10,
  mediumMaxM: 25,
} as const;

/**
 * EXPERIMENTAL maximum acceptable sample interval gap (ms) for tracking telemetry.
 * Samples with larger gaps are flagged via `hasLargeGap` / `trackingQualityWarning`.
 */
export const EXPERIMENTAL_TRACKING_MAX_GAP_MS = 100;

export function classifyMovementAmplitudeBand(amplitudeDeg: number): MovementAmplitudeBand {
  if (amplitudeDeg < EXPERIMENTAL_MOVEMENT_AMPLITUDE_BANDS.smallMaxDeg) return "small";
  if (amplitudeDeg < EXPERIMENTAL_MOVEMENT_AMPLITUDE_BANDS.mediumMaxDeg) return "medium";
  return "large";
}

export function classifyTargetRangeBand(targetRangeM: number): DistanceBand {
  if (!(Number.isFinite(targetRangeM) && targetRangeM > 0)) {
    throw new Error("targetRangeM must be a finite positive number");
  }
  if (targetRangeM <= EXPERIMENTAL_TARGET_RANGE_BANDS_M.closeMaxM) return "close";
  if (targetRangeM <= EXPERIMENTAL_TARGET_RANGE_BANDS_M.mediumMaxM) return "medium";
  return "long";
}

export function resolveMovementAmplitudeDeg(telemetry: TrialTelemetry): number {
  return telemetry.movementAmplitudeDeg ?? telemetry.initialAngularDistanceDeg;
}

export function resolveTargetAngularSizeDeg(telemetry: TrialTelemetry): number {
  return telemetry.targetAngularSizeDeg ?? telemetry.targetRadiusDeg * 2;
}

/** Canonical cell key matching scenario, mode, engagement type, target range band, and movement amplitude band. */
export function scenarioCellKey(cell: {
  scenarioId: string;
  mode: AimMode;
  engagementType: EngagementType;
  distanceBand: DistanceBand;
  movementAmplitudeBand: MovementAmplitudeBand;
}): string {
  return `${cell.scenarioId}::${cell.mode}::${cell.engagementType}::${cell.distanceBand}::${cell.movementAmplitudeBand}`;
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

/**
 * Time-weighted (dt-trapezoidal) tracking calculation.
 * Prevents frame-rate variation or sampling bursts from biasing time-on-target or mean error.
 */
function computeTrackingStats(telemetry: TrialTelemetry): {
  timeOnTarget: number | null;
  meanErrorDeg: number | null;
  sampling: TrackingSamplingStats | null;
} {
  const samples = telemetry.samples;
  if (!samples || samples.length < 2) {
    return {
      timeOnTarget: null,
      meanErrorDeg: null,
      sampling: samples
        ? {
            sampleCount: samples.length,
            totalDurationMs: 0,
            meanIntervalMs: null,
            maxIntervalMs: null,
            jitterRatio: null,
            intervalValid: false,
            hasLargeGap: false,
          }
        : null,
    };
  }

  let totalDurationMs = 0;
  let weightedOnTarget = 0;
  let weightedError = 0;
  let intervalCount = 0;
  let maxIntervalMs = 0;
  let monotonicValid = true;
  let hasLargeGap = false;

  const sampleError = (s: NonNullable<TrialTelemetry["samples"]>[number]) =>
    Math.hypot(s.yawDeg - s.targetYawDeg, s.pitchDeg - s.targetPitchDeg);
  const sampleOnTarget = (s: NonNullable<TrialTelemetry["samples"]>[number], err: number) =>
    s.onTarget ?? err <= telemetry.targetRadiusDeg ? 1 : 0;

  for (let i = 1; i < samples.length; i += 1) {
    const prev = samples[i - 1];
    const curr = samples[i];
    const dt = curr.tMs - prev.tMs;
    if (!Number.isFinite(dt) || dt < 0) {
      monotonicValid = false;
      continue;
    }
    if (dt === 0) continue;

    if (dt > EXPERIMENTAL_TRACKING_MAX_GAP_MS) {
      hasLargeGap = true;
    }
    if (dt > maxIntervalMs) maxIntervalMs = dt;

    const prevErr = sampleError(prev);
    const currErr = sampleError(curr);
    const prevOn = sampleOnTarget(prev, prevErr);
    const currOn = sampleOnTarget(curr, currErr);

    weightedOnTarget += dt * 0.5 * (prevOn + currOn);
    weightedError += dt * 0.5 * (prevErr + currErr);
    totalDurationMs += dt;
    intervalCount += 1;
  }

  if (!monotonicValid || totalDurationMs <= 0 || intervalCount === 0) {
    return {
      timeOnTarget: null,
      meanErrorDeg: null,
      sampling: {
        sampleCount: samples.length,
        totalDurationMs,
        meanIntervalMs: null,
        maxIntervalMs: intervalCount > 0 ? maxIntervalMs : null,
        jitterRatio: null,
        intervalValid: false,
        hasLargeGap,
      },
    };
  }

  const meanIntervalMs = totalDurationMs / intervalCount;
  return {
    timeOnTarget: weightedOnTarget / totalDurationMs,
    meanErrorDeg: weightedError / totalDurationMs,
    sampling: {
      sampleCount: samples.length,
      totalDurationMs,
      meanIntervalMs,
      maxIntervalMs,
      jitterRatio: meanIntervalMs > 0 ? maxIntervalMs / meanIntervalMs : null,
      intervalValid: !hasLargeGap,
      hasLargeGap,
    },
  };
}

/**
 * Deterministic multi-dimensional metrics for one objective trial.
 * Records overshoot/undershoot neutrally — never attributes cause to sensitivity.
 */
export function computeTrialMetrics(mode: AimMode, telemetry: TrialTelemetry): TrialMetrics {
  const signedErr = telemetry.initialStrokeSignedErrorDeg;
  const threshold = telemetry.targetRadiusDeg;
  const amplitudeDeg = resolveMovementAmplitudeDeg(telemetry);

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
  if (isFlickLike && telemetry.totalPathDeg !== null && telemetry.totalPathDeg > 0 && amplitudeDeg > 0) {
    pathEfficiency = Math.min(1, amplitudeDeg / telemetry.totalPathDeg);
  }

  const tracking =
    mode === "tracking"
      ? computeTrackingStats(telemetry)
      : { timeOnTarget: null, meanErrorDeg: null, sampling: null };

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
    trackingSampling: tracking.sampling,
  };
}

/**
 * Computes descriptive early-to-late shift inside a scenario cell.
 * Does NOT attribute the shift to fatigue unless independent fatigue evidence is supplied.
 */
function segmentPerformanceDrift(
  ordered: TrialRecord[],
  hasIndependentFatigueEvidence: boolean,
): PerformanceDrift {
  const interpretationStatus: PerformanceDrift["interpretationStatus"] =
    hasIndependentFatigueEvidence ? "fatigue_corroborated" : "descriptive_only";

  if (ordered.length < 3) {
    return {
      flickDurationDeltaMs: null,
      overshootRateDelta: null,
      trackingTimeOnTargetDelta: null,
      interpretationStatus,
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
    interpretationStatus,
  };
}

/**
 * Summarizes trials strictly within matched (scenarioId, mode, engagementType,
 * distanceBand, movementAmplitudeBand, sensitivityConfigId) cells.
 */
export function summarizeScenarioCells(
  trials: TrialRecord[],
  options?: {
    includeWarmup?: boolean;
    includeCarryover?: boolean;
    hasIndependentFatigueEvidence?: boolean;
  },
): ScenarioCellSummary[] {
  const includeWarmup = options?.includeWarmup ?? false;
  const includeCarryover = options?.includeCarryover ?? true;
  const hasIndependentFatigueEvidence = options?.hasIndependentFatigueEvidence ?? false;

  const filtered = trials.filter((t) => {
    if (!includeWarmup && t.blockRole === "warmup") return false;
    if (!includeCarryover && t.isCarryoverWindow) return false;
    return true;
  });

  const groups = new Map<string, TrialRecord[]>();
  for (const trial of filtered) {
    const key = `${scenarioCellKey(trial)}::${trial.sensitivityConfigId}`;
    const bucket = groups.get(key);
    if (bucket) bucket.push(trial);
    else groups.set(key, [trial]);
  }

  const summaries: ScenarioCellSummary[] = [];
  for (const bucket of groups.values()) {
    const ordered = [...bucket].sort(
      (a, b) => a.blockIndex - b.blockIndex || a.trialIndex - b.trialIndex || a.recordedAt - b.recordedAt,
    );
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
    const ranges = ordered.map((t) => t.targetRangeM).filter((v): v is number => v !== null && Number.isFinite(v));
    const sizes = ordered
      .map((t) => t.targetAngularSizeDeg ?? resolveTargetAngularSizeDeg(t.telemetry))
      .filter((v): v is number => v !== null && Number.isFinite(v));
    const trackingQualityWarning =
      first.mode === "tracking" &&
      ordered.some((t) => t.metrics.trackingSampling !== null && !t.metrics.trackingSampling.intervalValid);

    summaries.push({
      scenarioId: first.scenarioId,
      mode: first.mode,
      engagementType: first.engagementType,
      distanceBand: first.distanceBand,
      movementAmplitudeBand: first.movementAmplitudeBand,
      targetRangeM: mean(ranges),
      targetAngularSizeDeg: mean(sizes),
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
      trackingQualityWarning,
      performanceDrift: segmentPerformanceDrift(ordered, hasIndependentFatigueEvidence),
    });
  }

  return summaries;
}
