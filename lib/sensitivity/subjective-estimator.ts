import { computeTrialMetrics } from "./metrics";
import type {
  AimingStyle,
  DerivedSensitivity,
  HardwareConfig,
  ScenarioCellSummary,
  SubjectiveScale,
  TrialTelemetry,
} from "./types";

export interface BehavioralProxyHints {
  comfort: SubjectiveScale;
  confidence: SubjectiveScale;
  fatigue: SubjectiveScale;
  familiarity: SubjectiveScale;
  reasons: Record<"comfort" | "confidence" | "fatigue" | "familiarity", string>;
}

function clampScale(value: number): SubjectiveScale {
  const rounded = Math.round(value);
  return Math.max(1, Math.min(7, rounded)) as SubjectiveScale;
}

/**
 * Generates transparent *behavioral proxy hints* (1–7) strictly as starting suggestions
 * for the post-lab check-in UI — NEVER presented as verified psychological truth.
 */
export function estimateBehavioralHints(args: {
  trials: Array<{ mode: "flick" | "tracking" | "switching" | "micro_adjust"; telemetry: TrialTelemetry }>;
}): BehavioralProxyHints {
  const { trials } = args;
  if (!trials.length) {
    return {
      comfort: 4,
      confidence: 4,
      fatigue: 3,
      familiarity: 4,
      reasons: {
        comfort: "Neutral default (no trials yet).",
        confidence: "Neutral default (no trials yet).",
        fatigue: "Neutral default (no trials yet).",
        familiarity: "Neutral default (no trials yet).",
      },
    };
  }

  const metricsList = trials.map((t) => ({
    mode: t.mode,
    m: computeTrialMetrics(t.mode, t.telemetry),
  }));

  const hitRate =
    metricsList.filter((x) => x.m.hitConfirmed).length / metricsList.length;

  const flicks = metricsList.filter((x) => x.mode !== "tracking");
  const overshootRate = flicks.length
    ? flicks.filter((x) => x.m.overshoot === true).length / flicks.length
    : 0;
  const undershootRate = flicks.length
    ? flicks.filter((x) => x.m.undershoot === true).length / flicks.length
    : 0;
  const durations = flicks
    .map((x) => x.m.flickDurationMs)
    .filter((v): v is number => v !== null && Number.isFinite(v));
  const avgDuration = durations.length
    ? durations.reduce((a, b) => a + b, 0) / durations.length
    : null;
  const pathEffs = flicks
    .map((x) => x.m.pathEfficiency)
    .filter((v): v is number => v !== null && Number.isFinite(v));
  const avgPathEff = pathEffs.length
    ? pathEffs.reduce((a, b) => a + b, 0) / pathEffs.length
    : 0.7;

  // Early vs late duration shift for fatigue proxy
  let fatigueScore = 2.5;
  let fatigueReason = "Pace stayed steady across the block.";
  if (durations.length >= 6) {
    const k = Math.max(2, Math.floor(durations.length / 3));
    const early = durations.slice(0, k).reduce((a, b) => a + b, 0) / k;
    const late = durations.slice(durations.length - k).reduce((a, b) => a + b, 0) / k;
    const slowPct = early > 0 ? (late - early) / early : 0;
    if (slowPct >= 0.15) {
      fatigueScore = 5 + Math.min(2, slowPct * 6);
      fatigueReason = `Late trials slowed ~${Math.round(slowPct * 100)}% vs early trials.`;
    } else if (slowPct >= 0.06) {
      fatigueScore = 4;
      fatigueReason = `Slight pace slowdown (~${Math.round(slowPct * 100)}%) late in block.`;
    }
  }

  // Confidence proxy: hit rate + speed + low hesitation (undershoot)
  const speedBonus = avgDuration !== null ? (avgDuration < 420 ? 0.8 : avgDuration > 750 ? -0.9 : 0) : 0;
  const confidenceScore = 1.8 + hitRate * 4.2 + speedBonus - undershootRate * 1.4;
  const confidenceReason = `Based on ${Math.round(hitRate * 100)}% hit rate, ${
    avgDuration ? `${Math.round(avgDuration)}ms avg flick` : "tracking"
  }, and ${Math.round(undershootRate * 100)}% undershoot.`;

  // Comfort proxy: smooth path efficiency + low erratic overshoot
  const comfortScore = 2.2 + avgPathEff * 3.8 - overshootRate * 1.2;
  const comfortReason = `Based on ${Math.round(avgPathEff * 100)}% path efficiency and ${Math.round(
    overshootRate * 100,
  )}% overshoot.`;

  // Familiarity proxy: low micro-corrections + high hit rate
  const corrVals = flicks
    .map((x) => x.m.microCorrectionCount)
    .filter((v): v is number => v !== null && Number.isFinite(v));
  const avgCorr = corrVals.length
    ? corrVals.reduce((a, b) => a + b, 0) / corrVals.length
    : 1;
  const familiarityScore = 2.5 + hitRate * 3.0 + (avgCorr < 1.2 ? 1.2 : avgCorr > 2.5 ? -1.1 : 0);
  const familiarityReason = `Based on ~${avgCorr.toFixed(1)} avg corrections/flick and ${Math.round(
    hitRate * 100,
  )}% hit rate.`;

  return {
    comfort: clampScale(comfortScore),
    confidence: clampScale(confidenceScore),
    fatigue: clampScale(fatigueScore),
    familiarity: clampScale(familiarityScore),
    reasons: {
      comfort: comfortReason,
      confidence: confidenceReason,
      fatigue: fatigueReason,
      familiarity: familiarityReason,
    },
  };
}

/**
 * Classifies how a player passed a scenario cell (separating "fast & sloppy/overshoot"
 * from "slow & careful" vs "decisive & accurate").
 */
export function describeSpeedAccuracyProfile(summary: ScenarioCellSummary): {
  label: string;
  tone: "good" | "warn" | "accent" | "muted";
  detail: string;
} {
  if (summary.mode === "tracking") {
    const tot = summary.meanTrackingTimeOnTarget ?? 0;
    if (summary.trackingQualityWarning) {
      return {
        label: "Noisy capture",
        tone: "warn",
        detail: "Irregular sample intervals detected — re-test for clean lag read.",
      };
    }
    if (tot >= 0.72) {
      return { label: "Smooth lock", tone: "good", detail: `${Math.round(tot * 100)}% time on target.` };
    }
    if (tot >= 0.5) {
      return { label: "Steady with lag", tone: "accent", detail: "Moderate re-acquisition lag on reversals." };
    }
    return { label: "Reactive / choppy", tone: "warn", detail: "Low time on target — practice smooth velocity match." };
  }

  const hit = summary.hitRate;
  const dur = summary.medianFlickDurationMs ?? 450;
  const over = summary.overshootRate ?? 0;
  const under = summary.undershootRate ?? 0;

  if (hit >= 0.78 && dur <= 480 && over < 0.3 && under < 0.3) {
    return { label: "Decisive & accurate", tone: "good", detail: "Fast primary stroke with clean stopping." };
  }
  if (hit < 0.7 && over >= 0.35 && dur <= 520) {
    return { label: "Fast + overshooting", tone: "warn", detail: "Snapping quickly past the target — train braking first." };
  }
  if (hit >= 0.75 && dur > 650) {
    return { label: "Slow & cautious", tone: "accent", detail: "High accuracy achieved by slowing down significantly." };
  }
  if (under >= 0.35) {
    return { label: "Hesitant / undershoot", tone: "warn", detail: "Stopping short of target — build decisive first strokes." };
  }
  if ((summary.flickDurationCv ?? 0) > 0.35) {
    return { label: "Inconsistent pace", tone: "warn", detail: "Wide speed swings between trials." };
  }
  return { label: "Balanced baseline", tone: "muted", detail: "No extreme speed/accuracy skew detected." };
}

export interface ProfileFieldSuggestion {
  field: "aimingStyle" | "pollingRateHz";
  suggestedValue: string | number;
  reason: string;
}

/**
 * Generates non-silent, user-confirmable suggestions for empty/"unknown" profile fields.
 * Never fabricates physical facts like mousepad dimensions or mouse model.
 */
export function suggestMissingProfileUpdates(args: {
  hardware: HardwareConfig;
  derived: DerivedSensitivity | null;
  observedSampleIntervalsMs?: number[];
}): {
  suggestions: ProfileFieldSuggestion[];
  missingPhysicalFields: string[];
} {
  const suggestions: ProfileFieldSuggestion[] = [];
  const missingPhysicalFields: string[] = [];

  if (args.hardware.aimingStyle === "unknown" && args.derived) {
    let style: AimingStyle = "hybrid";
    let reason = `At ${args.derived.cmPer360} cm/360°, most players blend wrist micro-adjusts and arm turns.`;
    if (args.derived.cmPer360 <= 26) {
      style = "wrist";
      reason = `At ${args.derived.cmPer360} cm/360°, 180° turns fit within small wrist sweeps (estimated — please confirm).`;
    } else if (args.derived.cmPer360 >= 50) {
      style = "arm";
      reason = `At ${args.derived.cmPer360} cm/360°, wide turns typically require arm movement (estimated — please confirm).`;
    }
    suggestions.push({ field: "aimingStyle", suggestedValue: style, reason });
  }

  if (
    !args.hardware.pollingRateHz &&
    args.observedSampleIntervalsMs &&
    args.observedSampleIntervalsMs.length >= 10
  ) {
    const valid = args.observedSampleIntervalsMs.filter((dt) => dt > 0 && dt < 50).sort((a, b) => a - b);
    if (valid.length >= 10) {
      const medianDt = valid[Math.floor(valid.length / 2)];
      const hz = Math.min(1000, Math.round(1000 / medianDt));
      const snapped = hz >= 750 ? 1000 : hz >= 375 ? 500 : hz >= 180 ? 250 : 125;
      suggestions.push({
        field: "pollingRateHz",
        suggestedValue: snapped,
        reason: `Observed ~${snapped} Hz browser event cadence (note: browsers may throttle to monitor refresh rate).`,
      });
    }
  }

  if (!args.hardware.mousepadWidthCm || !args.hardware.usableWidthCm) {
    missingPhysicalFields.push("Mousepad width / usable swipe width (cannot be measured from mouse movement — enter under Hardware).");
  }
  if (args.hardware.gripStyle === "unknown") {
    missingPhysicalFields.push("Grip style (claw / palm / fingertip — please self-select under Hardware).");
  }
  if (!args.hardware.mouseModel) {
    missingPhysicalFields.push("Mouse model (optional label under Hardware).");
  }

  return { suggestions, missingPhysicalFields };
}
