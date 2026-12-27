import {
  classifyTargetRangeBand,
} from "./metrics";
import { VALORANT_YAW_DEG_PER_COUNT } from "./player-profile";
import type {
  AimMode,
  AngularSample,
  DistanceBand,
  EngagementType,
  TrialTelemetry,
} from "./types";

/** VALORANT's fixed 16:9 horizontal field of view in degrees. */
export const VALORANT_HORIZONTAL_FOV_DEG = 103;

/** Vertical pitch clamp to prevent gimbal flip (degrees). */
export const MAX_PITCH_DEG = 85;

/** Camera eye height above concrete range floor (meters). */
export const LAB_EYE_HEIGHT_M = 1.65;

/** Minimum vertical clearance between target bottom edge and floor (meters). */
export const LAB_FLOOR_CLEARANCE_M = 0.35;

/** Distinct interactive drill mechanics available in the 3D Aim Lab. */
export type LabDrillType =
  | "center_flick"
  | "grid_3x3"
  | "head_level"
  | "timed_frenzy"
  | "tracking_smooth"
  | "tracking_reversal";

/** EXPERIMENTAL threshold for detecting end of primary ballistic flick stroke (deg/s). */
export const EXPERIMENTAL_PRIMARY_STROKE_STOP_DEG_PER_SEC = 35;

/** EXPERIMENTAL minimum fraction of target amplitude covered before counting primary stop. */
export const EXPERIMENTAL_PRIMARY_STROKE_MIN_PROGRESS = 0.35;

/** EXPERIMENTAL minimum corrective sub-movement speed peak after primary stop (deg/s). */
export const EXPERIMENTAL_CORRECTION_PEAK_DEG_PER_SEC = 20;

export interface LabScenarioSpec {
  id: string;
  label: string;
  description: string;
  mode: AimMode;
  drillType: LabDrillType;
  engagementType: EngagementType;
  targetRangeM: number;
  distanceBand: DistanceBand;
  targetRadiusM: number;
  targetAngularSizeDeg: number;
  /** Spawn angular displacement range for flick/micro scenarios (deg). */
  minAmplitudeDeg: number;
  maxAmplitudeDeg: number;
  /** Max vertical spawn angle (deg). Always clamped above range floor automatically. */
  maxPitchOffsetDeg: number;
  /** Lock targets strictly to eye-level head height (pitch = 0°). */
  fixedHeadHeight?: boolean;
  /** Trial count per block (defaults above minTrialsPerCell = 10 experimental gate). */
  trialsPerBlock: number;
  /** Tracking trial duration in ms (0 for click/flick trials). */
  trackingDurationMs: number;
  /** Timed frenzy duration in seconds (0 when trial-count based). */
  timedDurationSec?: number;
  /** Tracking angular speed in deg/s (0 for static targets). */
  trackingSpeedDegPerSec: number;
  /** True for direction-reversal tracking scenarios. */
  trackingReversals: boolean;
}

export function angularTargetRadiusDeg(targetRadiusM: number, targetRangeM: number): number {
  return (Math.atan2(targetRadiusM, targetRangeM) * 180) / Math.PI;
}

export function angularTargetDiameterDeg(targetRadiusM: number, targetRangeM: number): number {
  return angularTargetRadiusDeg(targetRadiusM, targetRangeM) * 2;
}

function makeScenario(
  spec: Omit<LabScenarioSpec, "distanceBand" | "targetAngularSizeDeg" | "drillType"> & {
    drillType?: LabDrillType;
  },
): LabScenarioSpec {
  const defaultDrill: LabDrillType =
    spec.mode === "tracking"
      ? spec.trackingReversals
        ? "tracking_reversal"
        : "tracking_smooth"
      : "center_flick";
  return {
    ...spec,
    drillType: spec.drillType ?? defaultDrill,
    distanceBand: classifyTargetRangeBand(spec.targetRangeM),
    targetAngularSizeDeg: Number(
      angularTargetDiameterDeg(spec.targetRadiusM, spec.targetRangeM).toFixed(3),
    ),
  };
}

/** Core calibrated MVP scenario registry — geometry, amplitude, and engagement stay explicit. */
export const LAB_SCENARIOS: LabScenarioSpec[] = [
  makeScenario({
    id: "micro_precision_long_v1",
    label: "Micro-Adjust Precision (Long Range)",
    description: "Small 2°–6° angular adjustments on a head-scale target at 35m.",
    mode: "micro_adjust",
    engagementType: "long_range",
    targetRangeM: 35,
    targetRadiusM: 0.28,
    minAmplitudeDeg: 2,
    maxAmplitudeDeg: 6,
    maxPitchOffsetDeg: 2.5,
    trialsPerBlock: 12,
    trackingDurationMs: 0,
    trackingSpeedDegPerSec: 0,
    trackingReversals: false,
  }),
  makeScenario({
    id: "flick_close_wide_v1",
    label: "Wide Flicks (Close Range)",
    description: "Large 26°–40° angular sweeps on a 7m close-range target.",
    mode: "flick",
    engagementType: "close_range",
    targetRangeM: 7,
    targetRadiusM: 0.24,
    minAmplitudeDeg: 26,
    maxAmplitudeDeg: 40,
    maxPitchOffsetDeg: 6,
    trialsPerBlock: 12,
    trackingDurationMs: 0,
    trackingSpeedDegPerSec: 0,
    trackingReversals: false,
  }),
  makeScenario({
    id: "flick_medium_v1",
    label: "Medium Flicks (Medium Range)",
    description: "Matched 10°–20° flicks on an 18m target with trajectory capture.",
    mode: "flick",
    engagementType: "medium_range",
    targetRangeM: 18,
    targetRadiusM: 0.26,
    minAmplitudeDeg: 10,
    maxAmplitudeDeg: 20,
    maxPitchOffsetDeg: 4,
    trialsPerBlock: 12,
    trackingDurationMs: 0,
    trackingSpeedDegPerSec: 0,
    trackingReversals: false,
  }),
  makeScenario({
    id: "flick_long_v1",
    label: "Long-Range Flicks (35m)",
    description: "8°–16° flicks against a distant 35m target (tests braking + precision separately from range).",
    mode: "flick",
    engagementType: "long_range",
    targetRangeM: 35,
    targetRadiusM: 0.3,
    minAmplitudeDeg: 8,
    maxAmplitudeDeg: 16,
    maxPitchOffsetDeg: 3,
    trialsPerBlock: 12,
    trackingDurationMs: 0,
    trackingSpeedDegPerSec: 0,
    trackingReversals: false,
  }),
  makeScenario({
    id: "tracking_smooth_med_v1",
    label: "Smooth Tracking (Medium Range)",
    description: "Constant angular velocity horizontal strafe at 16m (dt-weighted).",
    mode: "tracking",
    engagementType: "medium_range",
    targetRangeM: 16,
    targetRadiusM: 0.34,
    minAmplitudeDeg: 0,
    maxAmplitudeDeg: 16,
    maxPitchOffsetDeg: 0,
    trialsPerBlock: 10,
    trackingDurationMs: 3000,
    trackingSpeedDegPerSec: 12,
    trackingReversals: false,
  }),
  makeScenario({
    id: "tracking_reversal_med_v1",
    label: "Reversal Tracking (Medium Range)",
    description: "Direction-changing strafes at 16m to measure re-acquisition lag (dt-weighted).",
    mode: "tracking",
    engagementType: "medium_range",
    targetRangeM: 16,
    targetRadiusM: 0.34,
    minAmplitudeDeg: 0,
    maxAmplitudeDeg: 18,
    maxPitchOffsetDeg: 0,
    trialsPerBlock: 10,
    trackingDurationMs: 3500,
    trackingSpeedDegPerSec: 14,
    trackingReversals: true,
  }),
  makeScenario({
    id: "switching_med_v1",
    label: "Target Transition Switching (Medium Range)",
    description: "Sequential 14°–24° transitions at 18m emphasizing settling speed and braking.",
    mode: "switching",
    engagementType: "medium_range",
    targetRangeM: 18,
    targetRadiusM: 0.25,
    minAmplitudeDeg: 14,
    maxAmplitudeDeg: 24,
    maxPitchOffsetDeg: 4.5,
    trialsPerBlock: 12,
    trackingDurationMs: 0,
    trackingSpeedDegPerSec: 0,
    trackingReversals: false,
  }),
  makeScenario({
    id: "tactical_peek_long_v1",
    label: "Tactical Peek Hold (Long Range)",
    description: "Tight 3°–8° eye-level angle adjustments at 28m simulating peek correction.",
    mode: "micro_adjust",
    drillType: "head_level",
    engagementType: "tactical_peek",
    targetRangeM: 28,
    targetRadiusM: 0.26,
    minAmplitudeDeg: 3,
    maxAmplitudeDeg: 8,
    maxPitchOffsetDeg: 0,
    fixedHeadHeight: true,
    trialsPerBlock: 12,
    trackingDurationMs: 0,
    trackingSpeedDegPerSec: 0,
    trackingReversals: false,
  }),
  makeScenario({
    id: "gridshot_3x3_v1",
    label: "Gridshot 3×3 (Medium Range)",
    description: "3 simultaneous targets on a 3×3 grid — hit one and the next pops instantly.",
    mode: "switching",
    drillType: "grid_3x3",
    engagementType: "medium_range",
    targetRangeM: 16,
    targetRadiusM: 0.42,
    minAmplitudeDeg: 6,
    maxAmplitudeDeg: 18,
    maxPitchOffsetDeg: 7,
    trialsPerBlock: 25,
    trackingDurationMs: 0,
    timedDurationSec: 30,
    trackingSpeedDegPerSec: 0,
    trackingReversals: false,
  }),
  makeScenario({
    id: "head_level_flick_v1",
    label: "Head-Level Practice (20m)",
    description: "Fixed eye-level horizontal spawns across -22° to +22° — zero vertical drift.",
    mode: "flick",
    drillType: "head_level",
    engagementType: "medium_range",
    targetRangeM: 20,
    targetRadiusM: 0.28,
    minAmplitudeDeg: 5,
    maxAmplitudeDeg: 22,
    maxPitchOffsetDeg: 0,
    fixedHeadHeight: true,
    trialsPerBlock: 16,
    trackingDurationMs: 0,
    trackingSpeedDegPerSec: 0,
    trackingReversals: false,
  }),
  makeScenario({
    id: "timed_frenzy_30s_v1",
    label: "30s Flick Blitz (Score Attack)",
    description: "Continuous rapid target spawns for 30 seconds — maximize clean hits without panic.",
    mode: "flick",
    drillType: "timed_frenzy",
    engagementType: "medium_range",
    targetRangeM: 18,
    targetRadiusM: 0.34,
    minAmplitudeDeg: 6,
    maxAmplitudeDeg: 22,
    maxPitchOffsetDeg: 4.5,
    trialsPerBlock: 30,
    trackingDurationMs: 0,
    timedDurationSec: 30,
    trackingSpeedDegPerSec: 0,
    trackingReversals: false,
  }),
];

export function getLabScenario(id: string): LabScenarioSpec | null {
  return LAB_SCENARIOS.find((s) => s.id === id) ?? null;
}

/** Converts fixed VALORANT horizontal FOV (103°) to Three.js vertical FOV for the given aspect ratio. */
export function verticalFovDegForAspect(
  aspect: number,
  horizontalFovDeg: number = VALORANT_HORIZONTAL_FOV_DEG,
): number {
  const safeAspect = Math.max(0.5, Number.isFinite(aspect) ? aspect : 16 / 9);
  const hRad = (horizontalFovDeg * Math.PI) / 180;
  const vRad = 2 * Math.atan(Math.tan(hRad / 2) / safeAspect);
  return (vRad * 180) / Math.PI;
}

/** Converts raw mouse movement counts into exact VALORANT yaw/pitch angle deltas (degrees). */
export function mouseCountsToAngles(
  movementX: number,
  movementY: number,
  valorantSensitivity: number,
): { deltaYawDeg: number; deltaPitchDeg: number } {
  const degPerCount = valorantSensitivity * VALORANT_YAW_DEG_PER_COUNT;
  return {
    deltaYawDeg: -movementX * degPerCount || 0,
    deltaPitchDeg: -movementY * degPerCount || 0,
  };
}

export function clampPitchDeg(pitchDeg: number): number {
  return Math.max(-MAX_PITCH_DEG, Math.min(MAX_PITCH_DEG, pitchDeg));
}

export function wrapAngleDeg(deg: number): number {
  let wrapped = ((deg + 180) % 360 + 360) % 360 - 180;
  if (wrapped === -180) wrapped = 180;
  return wrapped;
}

/** Computes angular error (degrees) between crosshair orientation and target orientation. */
export function angularErrorDeg(
  camYawDeg: number,
  camPitchDeg: number,
  targetYawDeg: number,
  targetPitchDeg: number,
): number {
  const dy = wrapAngleDeg(camYawDeg - targetYawDeg);
  const dp = camPitchDeg - targetPitchDeg;
  return Math.hypot(dy, dp);
}

/**
 * Maps spherical angles (yaw=0, pitch=0 looking down -Z) into Three.js world coordinates.
 * Positive yaw rotates left (+X negative). Positive pitch looks up (+Y positive).
 */
export function worldPositionFromAngles(
  yawDeg: number,
  pitchDeg: number,
  rangeM: number,
): [number, number, number] {
  const yawRad = (yawDeg * Math.PI) / 180;
  const pitchRad = (pitchDeg * Math.PI) / 180;
  const cosPitch = Math.cos(pitchRad);
  const x = -Math.sin(yawRad) * cosPitch * rangeM;
  const y = Math.sin(pitchRad) * rangeM;
  const z = -Math.cos(yawRad) * cosPitch * rangeM;
  return [x, y, z];
}

/** Evaluates a physical 360° swipe calibration check against VALORANT's 0.07 deg/count constant. */
export function evaluateCalibrationSwipe(args: {
  accumulatedYawDeg: number;
  rawCountsX: number;
  valorantSensitivity: number;
  dpi: number;
}): {
  measuredCounts: number;
  expectedCountsFor360: number;
  measuredTurnDeg: number;
  errorDegFrom360: number;
  withinTolerance: boolean;
} {
  const degPerCount = args.valorantSensitivity * VALORANT_YAW_DEG_PER_COUNT;
  const expectedCountsFor360 = 360 / degPerCount;
  const measuredTurnDeg = Math.abs(args.accumulatedYawDeg);
  const errorDegFrom360 = measuredTurnDeg - 360;
  return {
    measuredCounts: Math.abs(args.rawCountsX),
    expectedCountsFor360: Number(expectedCountsFor360.toFixed(1)),
    measuredTurnDeg: Number(measuredTurnDeg.toFixed(2)),
    errorDegFrom360: Number(errorDegFrom360.toFixed(2)),
    withinTolerance: Math.abs(errorDegFrom360) <= 10,
  };
}

function hashSeed(seed: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < seed.length; i += 1) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function seededRng(seed: string): () => number {
  let a = hashSeed(seed) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Minimum safe vertical pitch angle (deg) so the bottom of a target sphere
 * stays safely above the concrete range floor at ANY distance.
 */
export function minSafePitchDeg(targetRangeM: number, targetRadiusM: number): number {
  const minCenterY = -LAB_EYE_HEIGHT_M + targetRadiusM + LAB_FLOOR_CLEARANCE_M;
  const ratio = Math.max(-1, Math.min(1, minCenterY / Math.max(0.5, targetRangeM)));
  return (Math.asin(ratio) * 180) / Math.PI;
}

/** Deterministic target spawn generator for repeatable flick / micro-adjust / head-level trials. */
export function generateFlickTarget(
  scenario: LabScenarioSpec,
  seed: string,
  trialIndex: number,
): { targetYawDeg: number; targetPitchDeg: number; amplitudeDeg: number } {
  const rng = seededRng(`${seed}:${scenario.id}:${trialIndex}`);
  const amp =
    scenario.minAmplitudeDeg +
    rng() * (scenario.maxAmplitudeDeg - scenario.minAmplitudeDeg);
  const dirSign = rng() < 0.5 ? -1 : 1;

  if (scenario.fixedHeadHeight || scenario.maxPitchOffsetDeg <= 0) {
    return {
      targetYawDeg: Number((dirSign * amp).toFixed(3)),
      targetPitchDeg: 0,
      amplitudeDeg: Number(amp.toFixed(3)),
    };
  }

  const rawPitch = (rng() * 2 - 1) * scenario.maxPitchOffsetDeg;
  const floorMinPitch = minSafePitchDeg(scenario.targetRangeM, scenario.targetRadiusM);
  const boundedLow = Math.max(-amp * 0.65, floorMinPitch);
  const boundedHigh = Math.max(boundedLow, amp * 0.65);
  const clampedPitch = Math.max(boundedLow, Math.min(boundedHigh, rawPitch));
  const yawMag = Math.sqrt(Math.max(0, amp * amp - clampedPitch * clampedPitch));
  return {
    targetYawDeg: Number((dirSign * yawMag).toFixed(3)),
    targetPitchDeg: Number(clampedPitch.toFixed(3)),
    amplitudeDeg: Number(amp.toFixed(3)),
  };
}

/** Generates the 9 cell angles for a 3×3 Gridshot layout guaranteed above the floor. */
export function getGrid3x3Cells(scenario: LabScenarioSpec): Array<{ cellId: number; yawDeg: number; pitchDeg: number }> {
  const spacingYaw = 6.5;
  const spacingPitch = 5.2;
  const minPitch = minSafePitchDeg(scenario.targetRangeM, scenario.targetRadiusM);
  const cells: Array<{ cellId: number; yawDeg: number; pitchDeg: number }> = [];
  let idx = 0;
  for (let row = -1; row <= 1; row += 1) {
    const rawPitch = row * spacingPitch + (minPitch > -spacingPitch ? spacingPitch * 0.5 : 0);
    const pitchDeg = Number(Math.max(minPitch, rawPitch).toFixed(3));
    for (let col = -1; col <= 1; col += 1) {
      cells.push({
        cellId: idx,
        yawDeg: Number((col * spacingYaw).toFixed(3)),
        pitchDeg,
      });
      idx += 1;
    }
  }
  return cells;
}

/** Deterministic target trajectory evaluator for smooth and direction-reversing tracking trials. */
export function evaluateTrackingTargetAngles(
  scenario: LabScenarioSpec,
  tMs: number,
  seed: string,
  trialIndex: number,
): { targetYawDeg: number; targetPitchDeg: number } {
  const rng = seededRng(`${seed}:${scenario.id}:${trialIndex}`);
  const initialDir = rng() < 0.5 ? -1 : 1;
  const tSec = Math.max(0, tMs) / 1000;
  const maxHalfSweep = Math.max(6, scenario.maxAmplitudeDeg * 0.65);

  if (!scenario.trackingReversals) {
    // Smooth triangle bounce across [-maxHalfSweep, +maxHalfSweep]
    const periodSec = (4 * maxHalfSweep) / Math.max(1, scenario.trackingSpeedDegPerSec);
    const phase = ((tSec / periodSec) % 1 + 1) % 1;
    let norm: number;
    if (phase < 0.25) norm = phase * 4;
    else if (phase < 0.75) norm = 2 - phase * 4;
    else norm = phase * 4 - 4;
    return {
      targetYawDeg: Number((initialDir * norm * maxHalfSweep).toFixed(3)),
      targetPitchDeg: 0,
    };
  }

  // Reversal tracking: deterministic variable-interval direction flips
  const flipTimes = [0.65 + rng() * 0.35, 1.45 + rng() * 0.45, 2.35 + rng() * 0.5];
  let dir = initialDir;
  let yaw = 0;
  let prevT = 0;
  const speed = scenario.trackingSpeedDegPerSec;
  const boundaries = [...flipTimes, tSec];

  for (const b of boundaries) {
    const segEnd = Math.min(b, tSec);
    if (segEnd > prevT) {
      yaw += dir * speed * (segEnd - prevT);
      if (yaw > maxHalfSweep) {
        yaw = maxHalfSweep - (yaw - maxHalfSweep);
        dir = -Math.abs(dir);
      } else if (yaw < -maxHalfSweep) {
        yaw = -maxHalfSweep + (-maxHalfSweep - yaw);
        dir = Math.abs(dir);
      }
      prevT = segEnd;
    }
    if (b < tSec) dir *= -1;
  }

  return {
    targetYawDeg: Number(yaw.toFixed(3)),
    targetPitchDeg: 0,
  };
}

/**
 * Builds validated objective `TrialTelemetry` from captured angular samples.
 * Keeps overshoot/undershoot attribution strictly neutral.
 */
export function buildTrialTelemetryFromSamples(args: {
  scenario: LabScenarioSpec;
  samples: AngularSample[];
  durationMs: number;
  hitConfirmed: boolean;
  startYawDeg: number;
  startPitchDeg: number;
  targetYawDeg: number;
  targetPitchDeg: number;
  amplitudeDeg: number;
}): TrialTelemetry {
  const { scenario, samples } = args;
  const targetRadiusDeg = Number((scenario.targetAngularSizeDeg / 2).toFixed(4));

  let totalPathDeg = 0;
  const speeds: number[] = [];
  for (let i = 1; i < samples.length; i += 1) {
    const prev = samples[i - 1];
    const curr = samples[i];
    const dy = wrapAngleDeg(curr.yawDeg - prev.yawDeg);
    const dp = curr.pitchDeg - prev.pitchDeg;
    const step = Math.hypot(dy, dp);
    totalPathDeg += step;
    const dtSec = (curr.tMs - prev.tMs) / 1000;
    speeds.push(dtSec > 0 ? step / dtSec : 0);
  }

  let initialStrokeEndMs: number | null = null;
  let initialStrokeSignedErrorDeg: number | null = null;
  let microCorrectionCount: number | null = null;
  let stoppingSpeedDegPerSec: number | null = null;

  if (scenario.mode !== "tracking" && samples.length >= 2) {
    const vecY = wrapAngleDeg(args.targetYawDeg - args.startYawDeg);
    const vecP = args.targetPitchDeg - args.startPitchDeg;
    const idealLen = Math.hypot(vecY, vecP) || 1;
    const uY = vecY / idealLen;
    const uP = vecP / idealLen;

    let stopIdx = -1;
    for (let i = 1; i < samples.length; i += 1) {
      const s = samples[i];
      const dispY = wrapAngleDeg(s.yawDeg - args.startYawDeg);
      const dispP = s.pitchDeg - args.startPitchDeg;
      const proj = dispY * uY + dispP * uP;
      const speed = speeds[i - 1] ?? 0;
      if (
        proj >= idealLen * EXPERIMENTAL_PRIMARY_STROKE_MIN_PROGRESS &&
        speed <= EXPERIMENTAL_PRIMARY_STROKE_STOP_DEG_PER_SEC
      ) {
        stopIdx = i;
        break;
      }
    }

    if (stopIdx === -1) {
      stopIdx = samples.length - 1;
    }

    const stopSample = samples[stopIdx];
    const errY = wrapAngleDeg(stopSample.yawDeg - args.targetYawDeg);
    const errP = stopSample.pitchDeg - args.targetPitchDeg;
    initialStrokeEndMs = stopSample.tMs;
    initialStrokeSignedErrorDeg = Number((errY * uY + errP * uP).toFixed(3));

    // Count discrete corrective sub-movement peaks after primary stop
    let corrections = 0;
    let inCorrection = false;
    for (let i = stopIdx; i < speeds.length; i += 1) {
      if (!inCorrection && speeds[i] >= EXPERIMENTAL_CORRECTION_PEAK_DEG_PER_SEC) {
        corrections += 1;
        inCorrection = true;
      } else if (inCorrection && speeds[i] < EXPERIMENTAL_CORRECTION_PEAK_DEG_PER_SEC * 0.5) {
        inCorrection = false;
      }
    }
    microCorrectionCount = corrections;

    // Residual stopping speed over the last ~80ms
    const cutoff = Math.max(0, args.durationMs - 80);
    const tailSpeeds: number[] = [];
    for (let i = 1; i < samples.length; i += 1) {
      if (samples[i].tMs >= cutoff) tailSpeeds.push(speeds[i - 1]);
    }
    if (tailSpeeds.length) {
      stoppingSpeedDegPerSec = Number(
        (tailSpeeds.reduce((a, b) => a + b, 0) / tailSpeeds.length).toFixed(2),
      );
    }
  }

  return {
    initialAngularDistanceDeg: Number(args.amplitudeDeg.toFixed(3)),
    movementAmplitudeDeg: Number(args.amplitudeDeg.toFixed(3)),
    targetRangeM: scenario.targetRangeM,
    targetAngularSizeDeg: scenario.targetAngularSizeDeg,
    targetRadiusDeg,
    durationMs: Math.max(0, Math.round(args.durationMs)),
    hitConfirmed: args.hitConfirmed,
    initialStrokeEndMs,
    initialStrokeSignedErrorDeg,
    totalPathDeg: Number(totalPathDeg.toFixed(3)),
    microCorrectionCount,
    stoppingSpeedDegPerSec,
    samples: samples.map((s) => ({
      tMs: Math.max(0, Math.round(s.tMs * 100) / 100),
      yawDeg: Number(s.yawDeg.toFixed(3)),
      pitchDeg: Number(s.pitchDeg.toFixed(3)),
      targetYawDeg: Number(s.targetYawDeg.toFixed(3)),
      targetPitchDeg: Number(s.targetPitchDeg.toFixed(3)),
      onTarget: s.onTarget,
    })),
  };
}
