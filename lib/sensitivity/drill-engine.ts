import {
  LAB_EYE_HEIGHT_M,
  LAB_FLOOR_CLEARANCE_M,
  LAB_SCENARIOS,
  angularTargetDiameterDeg,
  minSafePitchDeg,
  type LabScenarioSpec,
} from "./lab";
import { classifyTargetRangeBand } from "./metrics";
import type { AimMode, EngagementType } from "./types";

export type TargetShape = "sphere" | "head_torso" | "capsule" | "cylinder" | "box";

export type SpawnPattern =
  | "random_arc"
  | "horizontal_line"
  | "vertical_line"
  | "grid"
  | "ring"
  | "peek_lane"
  | "cluster"
  | "fixed_points";

export type MovementType =
  | "static"
  | "linear_bounce"
  | "sinusoidal"
  | "strafe_reversal"
  | "vertical_bounce"
  | "circular"
  | "figure8"
  | "jitter"
  | "peek_retreat";

export type DrillInteraction = "click" | "track_hover" | "track_hold_click";
export type EndCondition = "trial_count" | "timed" | "both";
export type StandStyle = "auto" | "pedestal" | "orb" | "none";

export interface FixedTargetPoint {
  yawDeg: number;
  pitchDeg: number;
  rangeM?: number;
  radiusM?: number;
}

export interface DrillSpawnSpec {
  pattern: SpawnPattern;
  yawMinDeg: number;
  yawMaxDeg: number;
  pitchMinDeg: number;
  pitchMaxDeg: number;
  rangeMinM: number;
  rangeMaxM: number;
  /** Minimum angular separation between simultaneously active targets (deg). */
  minSeparationDeg: number;
  /** Used when pattern === "grid". */
  gridCols: number;
  gridRows: number;
  gridSpacingYawDeg: number;
  gridSpacingPitchDeg: number;
  /** Used when pattern === "ring". */
  ringRadiusDeg: number;
  ringCount: number;
  /** Alternate left/right of crosshair center for angle-clearing rhythm. */
  mirrorAlternate: boolean;
  /** Explicit coordinates when pattern === "fixed_points". */
  points?: FixedTargetPoint[];
}

export interface DrillMovementSpec {
  type: MovementType;
  /** Angular speed in deg/s (0 for static). */
  speedDegPerSec: number;
  /** Max horizontal excursion from spawn yaw (deg). */
  amplitudeYawDeg: number;
  /** Max vertical excursion from spawn pitch (deg). */
  amplitudePitchDeg: number;
  /** Random direction flip interval window [minSec, maxSec] for strafe_reversal / jitter. */
  reversalMinSec: number;
  reversalMaxSec: number;
  /** Probability [0..0.6] of brief counter-strafe stop-and-hold pauses. */
  pauseChance: number;
}

export interface DrillFlowSpec {
  /** Number of active targets visible at the same time (1..12). */
  simultaneousTargets: number;
  /** Require returning to a center gold orb between targets. */
  requireRecenter: boolean;
  /** Delay before respawning a cleared target (ms). */
  respawnDelayMs: number;
  /** Optional target expiration timer in ms (null = stays until hit). */
  targetLifetimeMs: number | null;
  /** Whether the drill ends by trial count, countdown timer, or whichever comes first. */
  endCondition: EndCondition;
  trialCount: number;
  durationSec: number;
}

export interface DrillScoringSpec {
  interaction: DrillInteraction;
  /** Shots required to eliminate each target (1..5). */
  targetHealth: number;
  /** Whether missing a click counts as a failed trial and moves/respawns target. */
  missAdvancesTarget: boolean;
  /** Target appearance & geometry. */
  targetShape: TargetShape;
  targetRadiusM: number;
  targetColor: string;
  standStyle: StandStyle;
  /** Visual shrink slightly when damaged on multi-hit targets. */
  shrinkOnHit: boolean;
}

export interface DrillSpec {
  id: string;
  label: string;
  description: string;
  mode: AimMode;
  engagementType: EngagementType;
  spawn: DrillSpawnSpec;
  movement: DrillMovementSpec;
  flow: DrillFlowSpec;
  scoring: DrillScoringSpec;
}

/**
 * Partial free-form drill definition allowed from AI Coach or JSON import.
 * Any omitted property receives a safe, calibrated default.
 */
export interface PartialDrillInput {
  id?: string;
  label?: string;
  description?: string;
  mode?: AimMode;
  engagementType?: EngagementType;
  spawn?: Partial<DrillSpawnSpec>;
  movement?: Partial<DrillMovementSpec>;
  flow?: Partial<DrillFlowSpec>;
  scoring?: Partial<DrillScoringSpec>;
}

const MODES = new Set<AimMode>(["flick", "tracking", "switching", "micro_adjust"]);
const ENGAGEMENTS = new Set<EngagementType>([
  "close_range",
  "medium_range",
  "long_range",
  "tactical_peek",
  "unspecified",
]);
const PATTERNS = new Set<SpawnPattern>([
  "random_arc",
  "horizontal_line",
  "vertical_line",
  "grid",
  "ring",
  "peek_lane",
  "cluster",
  "fixed_points",
]);
const MOVEMENTS = new Set<MovementType>([
  "static",
  "linear_bounce",
  "sinusoidal",
  "strafe_reversal",
  "vertical_bounce",
  "circular",
  "figure8",
  "jitter",
  "peek_retreat",
]);
const SHAPES = new Set<TargetShape>(["sphere", "head_torso", "capsule", "cylinder", "box"]);
const INTERACTIONS = new Set<DrillInteraction>(["click", "track_hover", "track_hold_click"]);
const END_CONDITIONS = new Set<EndCondition>(["trial_count", "timed", "both"]);
const STAND_STYLES = new Set<StandStyle>(["auto", "pedestal", "orb", "none"]);

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function finiteNum(val: unknown, fallback: number): number {
  return typeof val === "number" && Number.isFinite(val) ? val : fallback;
}

function sanitizeColor(val: unknown, fallback: string): string {
  if (typeof val === "string" && /^#[0-9a-fA-F]{6}$/.test(val.trim())) {
    return val.trim();
  }
  return fallback;
}

function slugId(raw: string): string {
  const clean = raw
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 48);
  return clean || `custom_drill_${Date.now()}`;
}

/** Physical bounds of the 3D Tactical Range Bay — targets MUST stay visibly inside these walls. */
export const BAY_HALF_WIDTH_M = 18;
export const BAY_CEILING_Y_M = 5.4;
export const BAY_WALL_MARGIN_M = 2.2;
export const MAX_BAY_RANGE_M = 36;
export const MAX_BAY_FORWARD_YAW_DEG = 45;

/** Floor clearance accounts for head+torso meshes extending below the head center. */
export function minSafePitchForShapeDeg(
  rangeM: number,
  radiusM: number,
  shape: TargetShape,
): number {
  const belowCenterM =
    shape === "head_torso"
      ? radiusM * 4.4
      : shape === "capsule"
        ? radiusM * 2.2
        : shape === "cylinder"
          ? radiusM * 2.0
          : radiusM;
  const minCenterY = -LAB_EYE_HEIGHT_M + belowCenterM + LAB_FLOOR_CLEARANCE_M;
  const ratio = clamp(minCenterY / Math.max(1.5, rangeM), -1, 1);
  return (Math.asin(ratio) * 180) / Math.PI;
}

/** Ceiling clearance so targets never clip through the overhead beams or roof slab. */
export function maxSafePitchForShapeDeg(
  rangeM: number,
  radiusM: number,
  shape: TargetShape,
): number {
  const aboveCenterM =
    shape === "capsule"
      ? radiusM * 2.0
      : shape === "cylinder"
        ? radiusM * 1.6
        : radiusM;
  const maxCenterY = BAY_CEILING_Y_M - aboveCenterM - 0.8;
  const ratio = clamp(maxCenterY / Math.max(1.5, rangeM), -1, 1);
  return Math.min(32, (Math.asin(ratio) * 180) / Math.PI);
}

/** Horizontal wall clearance so targets never clip through side walls or go behind the camera. */
export function maxSafeYawForRangeDeg(rangeM: number, radiusM: number): number {
  const safeHalfX = Math.max(2, BAY_HALF_WIDTH_M - BAY_WALL_MARGIN_M - radiusM);
  const ratio = clamp(safeHalfX / Math.max(2, rangeM), 0.1, 1);
  return Math.min(MAX_BAY_FORWARD_YAW_DEG, (Math.asin(ratio) * 180) / Math.PI);
}

/** Reflects any unbounded excursion cleanly into [-limit, +limit] (true wall bounce). */
function reflectIntoBounds(value: number, limit: number): number {
  const safeLimit = Math.max(0.5, limit);
  const period = 4 * safeLimit;
  const shifted = (((value + safeLimit) % period) + period) % period;
  return shifted <= 2 * safeLimit ? shifted - safeLimit : 3 * safeLimit - shifted;
}

/** Validates and clamps any free-form AI/user drill spec into guaranteed-safe physics. */
export function sanitizeDrillSpec(input: PartialDrillInput, fallbackId?: string): DrillSpec {
  const mode: AimMode = input.mode && MODES.has(input.mode) ? input.mode : "flick";
  const isTracking = mode === "tracking";

  const engagementType: EngagementType =
    input.engagementType && ENGAGEMENTS.has(input.engagementType)
      ? input.engagementType
      : "medium_range";

  const rawScoring = input.scoring ?? {};
  const targetShape: TargetShape =
    rawScoring.targetShape && SHAPES.has(rawScoring.targetShape)
      ? rawScoring.targetShape
      : "sphere";
  const targetRadiusM = Number(clamp(finiteNum(rawScoring.targetRadiusM, 0.28), 0.08, 1.2).toFixed(3));
  const interaction: DrillInteraction =
    rawScoring.interaction && INTERACTIONS.has(rawScoring.interaction)
      ? rawScoring.interaction
      : isTracking
        ? "track_hover"
        : "click";

  const rawSpawn = input.spawn ?? {};
  const pattern: SpawnPattern =
    rawSpawn.pattern && PATTERNS.has(rawSpawn.pattern)
      ? rawSpawn.pattern
      : isTracking
        ? "peek_lane"
        : "random_arc";

  let rangeMinM = Number(clamp(finiteNum(rawSpawn.rangeMinM, 18), 4.5, MAX_BAY_RANGE_M).toFixed(2));
  let rangeMaxM = Number(clamp(finiteNum(rawSpawn.rangeMaxM, rangeMinM), 4.5, MAX_BAY_RANGE_M).toFixed(2));
  if (rangeMaxM < rangeMinM) [rangeMinM, rangeMaxM] = [rangeMaxM, rangeMinM];

  const maxYaw = maxSafeYawForRangeDeg(rangeMaxM, targetRadiusM);
  let yawMinDeg = Number(clamp(finiteNum(rawSpawn.yawMinDeg, -Math.min(24, maxYaw)), -maxYaw, maxYaw).toFixed(2));
  let yawMaxDeg = Number(clamp(finiteNum(rawSpawn.yawMaxDeg, Math.min(24, maxYaw)), -maxYaw, maxYaw).toFixed(2));
  if (yawMaxDeg < yawMinDeg) [yawMinDeg, yawMaxDeg] = [yawMaxDeg, yawMinDeg];

  const floorMinPitch = Math.max(
    minSafePitchDeg(rangeMaxM, targetRadiusM),
    minSafePitchForShapeDeg(rangeMaxM, targetRadiusM, targetShape),
  );
  const ceilMaxPitch = Math.max(floorMinPitch, maxSafePitchForShapeDeg(rangeMaxM, targetRadiusM, targetShape));
  let pitchMinDeg = Number(
    clamp(finiteNum(rawSpawn.pitchMinDeg, 0), floorMinPitch, ceilMaxPitch).toFixed(2),
  );
  let pitchMaxDeg = Number(
    clamp(finiteNum(rawSpawn.pitchMaxDeg, Math.max(pitchMinDeg, Math.min(4, ceilMaxPitch))), floorMinPitch, ceilMaxPitch).toFixed(2),
  );
  if (pitchMaxDeg < pitchMinDeg) [pitchMinDeg, pitchMaxDeg] = [pitchMaxDeg, pitchMinDeg];

  const points: FixedTargetPoint[] | undefined = Array.isArray(rawSpawn.points)
    ? rawSpawn.points
        .slice(0, 24)
        .filter((p): p is FixedTargetPoint => Boolean(p) && typeof p === "object")
        .map((p) => {
          const rM = clamp(finiteNum(p.rangeM, rangeMinM), 4.5, MAX_BAY_RANGE_M);
          const rad = clamp(finiteNum(p.radiusM, targetRadiusM), 0.08, 1.2);
          const minP = minSafePitchForShapeDeg(rM, rad, targetShape);
          const maxP = Math.max(minP, maxSafePitchForShapeDeg(rM, rad, targetShape));
          const safeY = maxSafeYawForRangeDeg(rM, rad);
          return {
            yawDeg: Number(clamp(finiteNum(p.yawDeg, 0), -safeY, safeY).toFixed(2)),
            pitchDeg: Number(clamp(finiteNum(p.pitchDeg, 0), minP, maxP).toFixed(2)),
            rangeM: Number(rM.toFixed(2)),
            radiusM: Number(rad.toFixed(3)),
          };
        })
    : undefined;

  const rawMove = input.movement ?? {};
  const movementType: MovementType =
    rawMove.type && MOVEMENTS.has(rawMove.type)
      ? rawMove.type
      : isTracking
        ? "strafe_reversal"
        : "static";

  let revMin = Number(clamp(finiteNum(rawMove.reversalMinSec, 0.45), 0.15, 5).toFixed(2));
  let revMax = Number(clamp(finiteNum(rawMove.reversalMaxSec, 1.2), 0.2, 8).toFixed(2));
  if (revMax < revMin) [revMin, revMax] = [revMax, revMin];

  const rawFlow = input.flow ?? {};
  const simultaneousTargets = isTracking
    ? 1
    : Math.round(clamp(finiteNum(rawFlow.simultaneousTargets, 1), 1, 12));
  const endCondition: EndCondition =
    rawFlow.endCondition && END_CONDITIONS.has(rawFlow.endCondition)
      ? rawFlow.endCondition
      : "trial_count";
  const trialCount = Math.round(clamp(finiteNum(rawFlow.trialCount, isTracking ? 8 : 16), 4, 120));
  // Cap per-trial tracking duration to 2–12s so trials stay crisp and telemetry stays lightweight!
  const durationSec = isTracking
    ? Math.round(clamp(finiteNum(rawFlow.durationSec, 4), 2, 12))
    : Math.round(clamp(finiteNum(rawFlow.durationSec, 30), 5, 180));
  const rawLife = rawFlow.targetLifetimeMs;
  const targetLifetimeMs =
    rawLife === null || rawLife === undefined
      ? null
      : Math.round(clamp(finiteNum(rawLife, 1500), 300, 12000));

  const standStyle: StandStyle =
    rawScoring.standStyle && STAND_STYLES.has(rawScoring.standStyle)
      ? rawScoring.standStyle
      : "auto";

  const id = slugId(input.id || fallbackId || `custom_${Date.now()}`);
  const label =
    typeof input.label === "string" && input.label.trim()
      ? input.label.trim().slice(0, 72)
      : "Custom Aim Drill";
  const description =
    typeof input.description === "string" && input.description.trim()
      ? input.description.trim().slice(0, 220)
      : "Custom parameterized drill.";

  const rawAmpYaw = finiteNum(rawMove.amplitudeYawDeg, isTracking ? 14 : 0);
  const clampedAmpYaw = Math.min(maxYaw * 0.85, clamp(rawAmpYaw, 0, 35));

  return {
    id,
    label,
    description,
    mode,
    engagementType,
    spawn: {
      pattern,
      yawMinDeg,
      yawMaxDeg,
      pitchMinDeg,
      pitchMaxDeg,
      rangeMinM,
      rangeMaxM,
      minSeparationDeg: Number(clamp(finiteNum(rawSpawn.minSeparationDeg, 3.5), 0, 25).toFixed(2)),
      gridCols: Math.round(clamp(finiteNum(rawSpawn.gridCols, 3), 2, 7)),
      gridRows: Math.round(clamp(finiteNum(rawSpawn.gridRows, 3), 1, 5)),
      gridSpacingYawDeg: Number(clamp(finiteNum(rawSpawn.gridSpacingYawDeg, 6.5), 1.5, 18).toFixed(2)),
      gridSpacingPitchDeg: Number(clamp(finiteNum(rawSpawn.gridSpacingPitchDeg, 5.2), 1.5, 15).toFixed(2)),
      ringRadiusDeg: Number(clamp(finiteNum(rawSpawn.ringRadiusDeg, 14), 2, 35).toFixed(2)),
      ringCount: Math.round(clamp(finiteNum(rawSpawn.ringCount, 8), 3, 16)),
      mirrorAlternate: Boolean(rawSpawn.mirrorAlternate),
      points: points?.length ? points : undefined,
    },
    movement: {
      type: movementType,
      speedDegPerSec: Number(clamp(finiteNum(rawMove.speedDegPerSec, isTracking ? 13 : 0), 0, 60).toFixed(2)),
      amplitudeYawDeg: Number(clampedAmpYaw.toFixed(2)),
      amplitudePitchDeg: Number(clamp(finiteNum(rawMove.amplitudePitchDeg, 0), 0, 20).toFixed(2)),
      reversalMinSec: revMin,
      reversalMaxSec: revMax,
      pauseChance: Number(clamp(finiteNum(rawMove.pauseChance, 0), 0, 0.6).toFixed(2)),
    },
    flow: {
      simultaneousTargets,
      requireRecenter:
        typeof rawFlow.requireRecenter === "boolean"
          ? rawFlow.requireRecenter
          : simultaneousTargets === 1 && isTracking,
      respawnDelayMs: Math.round(clamp(finiteNum(rawFlow.respawnDelayMs, 0), 0, 1500)),
      targetLifetimeMs,
      endCondition,
      trialCount,
      durationSec,
    },
    scoring: {
      interaction,
      targetHealth: Math.round(clamp(finiteNum(rawScoring.targetHealth, 1), 1, 5)),
      missAdvancesTarget:
        typeof rawScoring.missAdvancesTarget === "boolean" ? rawScoring.missAdvancesTarget : false,
      targetShape,
      targetRadiusM,
      targetColor: sanitizeColor(rawScoring.targetColor, "#ff4655"),
      standStyle,
      shrinkOnHit: Boolean(rawScoring.shrinkOnHit),
    },
  };
}

/** Converts any built-in `LabScenarioSpec` into a full editable `DrillSpec`. */
export function drillSpecFromScenario(spec: LabScenarioSpec): DrillSpec {
  const isTracking = spec.mode === "tracking";
  if (spec.drillType === "grid_3x3") {
    return sanitizeDrillSpec({
      id: spec.id,
      label: spec.label,
      description: spec.description,
      mode: spec.mode,
      engagementType: spec.engagementType,
      spawn: {
        pattern: "grid",
        rangeMinM: spec.targetRangeM,
        rangeMaxM: spec.targetRangeM,
        gridCols: 3,
        gridRows: 3,
        gridSpacingYawDeg: 6.5,
        gridSpacingPitchDeg: 5.2,
        pitchMinDeg: -4,
        pitchMaxDeg: 6,
      },
      movement: { type: "static", speedDegPerSec: 0 },
      flow: {
        simultaneousTargets: 3,
        requireRecenter: false,
        respawnDelayMs: 0,
        targetLifetimeMs: null,
        endCondition: "both",
        trialCount: spec.trialsPerBlock,
        durationSec: spec.timedDurationSec ?? 30,
      },
      scoring: {
        interaction: "click",
        targetShape: "sphere",
        targetRadiusM: spec.targetRadiusM,
        standStyle: "orb",
        targetColor: "#2ee6c8",
      },
    });
  }

  if (spec.drillType === "timed_frenzy") {
    return sanitizeDrillSpec({
      id: spec.id,
      label: spec.label,
      description: spec.description,
      mode: spec.mode,
      engagementType: spec.engagementType,
      spawn: {
        pattern: "random_arc",
        yawMinDeg: -spec.maxAmplitudeDeg,
        yawMaxDeg: spec.maxAmplitudeDeg,
        pitchMinDeg: -2,
        pitchMaxDeg: spec.maxPitchOffsetDeg,
        rangeMinM: spec.targetRangeM,
        rangeMaxM: spec.targetRangeM,
        mirrorAlternate: true,
      },
      movement: { type: "static", speedDegPerSec: 0 },
      flow: {
        simultaneousTargets: 1,
        requireRecenter: false,
        respawnDelayMs: 0,
        targetLifetimeMs: null,
        endCondition: "timed",
        trialCount: 120,
        durationSec: spec.timedDurationSec ?? 30,
      },
      scoring: {
        interaction: "click",
        targetShape: "sphere",
        targetRadiusM: spec.targetRadiusM,
        standStyle: "orb",
        targetColor: "#ff4655",
      },
    });
  }

  if (spec.drillType === "head_level") {
    return sanitizeDrillSpec({
      id: spec.id,
      label: spec.label,
      description: spec.description,
      mode: spec.mode,
      engagementType: spec.engagementType,
      spawn: {
        pattern: "horizontal_line",
        yawMinDeg: -spec.maxAmplitudeDeg,
        yawMaxDeg: spec.maxAmplitudeDeg,
        pitchMinDeg: 0,
        pitchMaxDeg: 0,
        rangeMinM: spec.targetRangeM,
        rangeMaxM: spec.targetRangeM,
        mirrorAlternate: true,
      },
      movement: { type: "static", speedDegPerSec: 0 },
      flow: {
        simultaneousTargets: 1,
        requireRecenter: false,
        respawnDelayMs: 0,
        targetLifetimeMs: null,
        endCondition: "trial_count",
        trialCount: spec.trialsPerBlock,
        durationSec: 60,
      },
      scoring: {
        interaction: "click",
        targetShape: "head_torso",
        targetRadiusM: spec.targetRadiusM,
        standStyle: "none",
        targetColor: "#e8c15a",
      },
    });
  }

  return sanitizeDrillSpec({
    id: spec.id,
    label: spec.label,
    description: spec.description,
    mode: spec.mode,
    engagementType: spec.engagementType,
    spawn: {
      pattern: isTracking ? "peek_lane" : "random_arc",
      yawMinDeg: isTracking ? -4 : -spec.maxAmplitudeDeg,
      yawMaxDeg: isTracking ? 4 : spec.maxAmplitudeDeg,
      pitchMinDeg: isTracking ? 0 : -Math.min(spec.maxPitchOffsetDeg, 2.5),
      pitchMaxDeg: isTracking ? 0 : spec.maxPitchOffsetDeg,
      rangeMinM: spec.targetRangeM,
      rangeMaxM: spec.targetRangeM,
      mirrorAlternate: !isTracking,
    },
    movement: {
      type: isTracking
        ? spec.trackingReversals
          ? "strafe_reversal"
          : "linear_bounce"
        : "static",
      speedDegPerSec: spec.trackingSpeedDegPerSec,
      amplitudeYawDeg: isTracking ? Math.max(8, spec.maxAmplitudeDeg * 0.65) : 0,
      amplitudePitchDeg: 0,
      reversalMinSec: 0.55,
      reversalMaxSec: 1.15,
      pauseChance: 0,
    },
    flow: {
      simultaneousTargets: 1,
      requireRecenter: true,
      respawnDelayMs: 0,
      targetLifetimeMs: null,
      endCondition: "trial_count",
      trialCount: spec.trialsPerBlock,
      durationSec: isTracking ? Math.max(2, Math.round(spec.trackingDurationMs / 1000)) : 60,
    },
    scoring: {
      interaction: isTracking ? "track_hover" : "click",
      targetShape: "sphere",
      targetRadiusM: spec.targetRadiusM,
      standStyle: isTracking ? "orb" : "auto",
      targetColor: isTracking ? "#2ee6c8" : "#ff4655",
    },
  });
}

/** Projects any `DrillSpec` back into a `LabScenarioSpec` for telemetry & SQLite metrics. */
export function scenarioFromDrillSpec(drill: DrillSpec): LabScenarioSpec {
  const avgRange = Number(((drill.spawn.rangeMinM + drill.spawn.rangeMaxM) / 2).toFixed(2));
  const yawSpread = Math.max(Math.abs(drill.spawn.yawMinDeg), Math.abs(drill.spawn.yawMaxDeg));
  const isTracking = drill.mode === "tracking" || drill.scoring.interaction !== "click";
  return {
    id: drill.id,
    label: drill.label,
    description: drill.description,
    mode: drill.mode,
    drillType:
      drill.spawn.pattern === "grid"
        ? "grid_3x3"
        : drill.flow.endCondition === "timed"
          ? "timed_frenzy"
          : drill.spawn.pattern === "horizontal_line"
            ? "head_level"
            : isTracking
              ? drill.movement.type === "strafe_reversal"
                ? "tracking_reversal"
                : "tracking_smooth"
              : "center_flick",
    engagementType: drill.engagementType,
    targetRangeM: avgRange,
    distanceBand: classifyTargetRangeBand(avgRange),
    targetRadiusM: drill.scoring.targetRadiusM,
    targetAngularSizeDeg: Number(angularTargetDiameterDeg(drill.scoring.targetRadiusM, avgRange).toFixed(3)),
    minAmplitudeDeg: Math.max(1, Math.min(8, Math.round(yawSpread * 0.25))),
    maxAmplitudeDeg: Math.max(4, Math.round(yawSpread)),
    maxPitchOffsetDeg: Math.max(0, Math.round(Math.max(Math.abs(drill.spawn.pitchMinDeg), Math.abs(drill.spawn.pitchMaxDeg)))),
    fixedHeadHeight: drill.spawn.pitchMinDeg === 0 && drill.spawn.pitchMaxDeg === 0,
    trialsPerBlock: drill.flow.trialCount,
    trackingDurationMs: isTracking ? Math.max(1500, drill.flow.durationSec * 1000) : 0,
    timedDurationSec: drill.flow.endCondition === "timed" || drill.flow.endCondition === "both" ? drill.flow.durationSec : undefined,
    trackingSpeedDegPerSec: drill.movement.speedDegPerSec,
    trackingReversals: drill.movement.type === "strafe_reversal" || drill.movement.type === "jitter" || drill.movement.type === "peek_retreat",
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

export interface SpawnedTargetState {
  uid: number;
  cellKey: string;
  baseYawDeg: number;
  basePitchDeg: number;
  currentYawDeg: number;
  currentPitchDeg: number;
  rangeM: number;
  radiusM: number;
  hp: number;
  maxHp: number;
  spawnedAtMs: number;
  phaseOffset: number;
  initialDir: 1 | -1;
  flipTimesSec: number[];
}

/** Deterministic target spawn solver supporting ALL spawn patterns and floor safety. */
export function spawnTargetForDrill(args: {
  drill: DrillSpec;
  seed: string;
  spawnIndex: number;
  uid: number;
  nowMs: number;
  existing: SpawnedTargetState[];
}): SpawnedTargetState {
  const { drill, seed, spawnIndex, uid, nowMs, existing } = args;
  const rng = seededRng(`${seed}:${drill.id}:${spawnIndex}:${uid}`);
  const occupiedKeys = new Set(existing.map((e) => e.cellKey));
  const { spawn, scoring } = drill;

  const pickRange = () =>
    spawn.rangeMinM + rng() * Math.max(0, spawn.rangeMaxM - spawn.rangeMinM);

  const safePitch = (pitch: number, rangeM: number, radiusM: number) => {
    const floorMin = minSafePitchForShapeDeg(rangeM, radiusM, scoring.targetShape);
    return clamp(pitch, floorMin, 45);
  };

  let yawDeg = 0;
  let pitchDeg = 0;
  let rangeM = pickRange();
  let radiusM = scoring.targetRadiusM;
  let cellKey = `t_${spawnIndex}`;

  if (spawn.pattern === "grid") {
    const candidates: Array<{ key: string; yaw: number; pitch: number }> = [];
    const halfCols = (spawn.gridCols - 1) / 2;
    const halfRows = (spawn.gridRows - 1) / 2;
    const floorMin = minSafePitchForShapeDeg(rangeM, radiusM, scoring.targetShape);
    const lift = Math.max(0, floorMin - -halfRows * spawn.gridSpacingPitchDeg);
    for (let r = 0; r < spawn.gridRows; r += 1) {
      for (let c = 0; c < spawn.gridCols; c += 1) {
        const key = `g_${r}_${c}`;
        if (!occupiedKeys.has(key)) {
          candidates.push({
            key,
            yaw: (c - halfCols) * spawn.gridSpacingYawDeg,
            pitch: safePitch((r - halfRows) * spawn.gridSpacingPitchDeg + lift, rangeM, radiusM),
          });
        }
      }
    }
    const chosen = candidates.length
      ? candidates[Math.floor(rng() * candidates.length)]
      : { key: `g_0_0_${uid}`, yaw: 0, pitch: safePitch(0, rangeM, radiusM) };
    yawDeg = chosen.yaw;
    pitchDeg = chosen.pitch;
    cellKey = chosen.key;
  } else if (spawn.pattern === "ring") {
    const free: number[] = [];
    for (let i = 0; i < spawn.ringCount; i += 1) {
      if (!occupiedKeys.has(`r_${i}`)) free.push(i);
    }
    const slot = free.length ? free[Math.floor(rng() * free.length)] : spawnIndex % spawn.ringCount;
    const angle = (slot / spawn.ringCount) * Math.PI * 2;
    yawDeg = Math.cos(angle) * spawn.ringRadiusDeg;
    pitchDeg = safePitch(Math.sin(angle) * spawn.ringRadiusDeg, rangeM, radiusM);
    cellKey = `r_${slot}`;
  } else if (spawn.pattern === "fixed_points" && spawn.points?.length) {
    const idx = spawnIndex % spawn.points.length;
    const pt = spawn.points[idx];
    rangeM = pt.rangeM ?? rangeM;
    radiusM = pt.radiusM ?? radiusM;
    yawDeg = pt.yawDeg;
    pitchDeg = safePitch(pt.pitchDeg, rangeM, radiusM);
    cellKey = `p_${idx}`;
  } else if (spawn.pattern === "horizontal_line") {
    const center = (spawn.yawMinDeg + spawn.yawMaxDeg) / 2;
    const half = Math.max(2, (spawn.yawMaxDeg - spawn.yawMinDeg) / 2);
    const side = spawn.mirrorAlternate ? (spawnIndex % 2 === 0 ? 1 : -1) : rng() < 0.5 ? -1 : 1;
    yawDeg = center + side * (0.2 + rng() * 0.8) * half;
    pitchDeg = safePitch((spawn.pitchMinDeg + spawn.pitchMaxDeg) / 2, rangeM, radiusM);
  } else if (spawn.pattern === "vertical_line") {
    yawDeg = (spawn.yawMinDeg + spawn.yawMaxDeg) / 2;
    pitchDeg = safePitch(
      spawn.pitchMinDeg + rng() * Math.max(0.5, spawn.pitchMaxDeg - spawn.pitchMinDeg),
      rangeM,
      radiusM,
    );
  } else if (spawn.pattern === "peek_lane") {
    const side = spawn.mirrorAlternate ? (spawnIndex % 2 === 0 ? 1 : -1) : rng() < 0.5 ? -1 : 1;
    const spread = Math.max(1.5, Math.abs(spawn.yawMaxDeg - spawn.yawMinDeg) * 0.2);
    yawDeg = side * (2 + rng() * spread);
    pitchDeg = safePitch(
      spawn.pitchMinDeg + rng() * Math.max(0, spawn.pitchMaxDeg - spawn.pitchMinDeg),
      rangeM,
      radiusM,
    );
  } else if (spawn.pattern === "cluster") {
    const centerYaw = (spawn.yawMinDeg + spawn.yawMaxDeg) / 2;
    const centerPitch = (spawn.pitchMinDeg + spawn.pitchMaxDeg) / 2;
    const halfW = Math.min(10, Math.max(3, (spawn.yawMaxDeg - spawn.yawMinDeg) / 2));
    const halfH = Math.min(7, Math.max(2, (spawn.pitchMaxDeg - spawn.pitchMinDeg) / 2));
    for (let attempt = 0; attempt < 16; attempt += 1) {
      const cy = centerYaw + (rng() * 2 - 1) * halfW;
      const cp = safePitch(centerPitch + (rng() * 2 - 1) * halfH, rangeM, radiusM);
      const tooClose = existing.some(
        (e) => Math.hypot(e.currentYawDeg - cy, e.currentPitchDeg - cp) < spawn.minSeparationDeg,
      );
      yawDeg = cy;
      pitchDeg = cp;
      if (!tooClose) break;
    }
  } else {
    // random_arc
    for (let attempt = 0; attempt < 16; attempt += 1) {
      let cy = spawn.yawMinDeg + rng() * Math.max(0.5, spawn.yawMaxDeg - spawn.yawMinDeg);
      if (spawn.mirrorAlternate && spawn.yawMinDeg < 0 && spawn.yawMaxDeg > 0) {
        const side = spawnIndex % 2 === 0 ? 1 : -1;
        const mag = Math.abs(side > 0 ? spawn.yawMaxDeg : spawn.yawMinDeg);
        cy = side * (mag * 0.25 + rng() * mag * 0.75);
      }
      const cp = safePitch(
        spawn.pitchMinDeg + rng() * Math.max(0, spawn.pitchMaxDeg - spawn.pitchMinDeg),
        rangeM,
        radiusM,
      );
      const tooClose = existing.some(
        (e) => Math.hypot(e.currentYawDeg - cy, e.currentPitchDeg - cp) < spawn.minSeparationDeg,
      );
      yawDeg = cy;
      pitchDeg = cp;
      if (!tooClose) break;
    }
  }

  // Deterministic flip timeline covering up to 180s so long drills never run straight forever
  const flipTimesSec: number[] = [];
  let cursor = drill.movement.reversalMinSec + rng() * (drill.movement.reversalMaxSec - drill.movement.reversalMinSec);
  while (cursor < 180) {
    flipTimesSec.push(cursor);
    cursor += drill.movement.reversalMinSec + rng() * (drill.movement.reversalMaxSec - drill.movement.reversalMinSec);
  }

  const safeYawLimit = maxSafeYawForRangeDeg(rangeM, radiusM);
  const safeBaseYaw = clamp(yawDeg, -safeYawLimit, safeYawLimit);

  return {
    uid,
    cellKey,
    baseYawDeg: Number(safeBaseYaw.toFixed(3)),
    basePitchDeg: Number(pitchDeg.toFixed(3)),
    currentYawDeg: Number(safeBaseYaw.toFixed(3)),
    currentPitchDeg: Number(pitchDeg.toFixed(3)),
    rangeM: Number(rangeM.toFixed(2)),
    radiusM,
    hp: scoring.targetHealth,
    maxHp: scoring.targetHealth,
    spawnedAtMs: nowMs,
    phaseOffset: rng() * Math.PI * 2,
    initialDir: rng() < 0.5 ? -1 : 1,
    flipTimesSec,
  };
}

/** Evaluates live animated target coordinates for any `MovementType` — clamped safely above the floor. */
export function evaluateDrillTargetPosition(
  drill: DrillSpec,
  target: SpawnedTargetState,
  elapsedMs: number,
): { yawDeg: number; pitchDeg: number } {
  const { movement, scoring } = drill;
  const floorMin = minSafePitchForShapeDeg(target.rangeM, target.radiusM, scoring.targetShape);
  const ceilMax = Math.max(floorMin, maxSafePitchForShapeDeg(target.rangeM, target.radiusM, scoring.targetShape));
  const safeYawLimit = maxSafeYawForRangeDeg(target.rangeM, target.radiusM);

  if (movement.type === "static" || movement.speedDegPerSec <= 0) {
    return {
      yawDeg: Number(clamp(target.baseYawDeg, -safeYawLimit, safeYawLimit).toFixed(3)),
      pitchDeg: Number(clamp(target.basePitchDeg, floorMin, ceilMax).toFixed(3)),
    };
  }

  const tSec = Math.max(0, elapsedMs) / 1000;
  const ampY = Math.min(safeYawLimit, Math.max(1, movement.amplitudeYawDeg || 10));
  const ampP = Math.max(0, movement.amplitudePitchDeg);
  const speed = movement.speedDegPerSec;
  let dy = 0;
  let dp = 0;

  if (movement.type === "linear_bounce") {
    const period = (4 * ampY) / speed;
    const phase = (((tSec / period + target.phaseOffset / (Math.PI * 2)) % 1) + 1) % 1;
    const norm = phase < 0.25 ? phase * 4 : phase < 0.75 ? 2 - phase * 4 : phase * 4 - 4;
    dy = target.initialDir * norm * ampY;
  } else if (movement.type === "sinusoidal") {
    const omega = speed / Math.max(2, ampY);
    dy = Math.sin(tSec * omega + target.phaseOffset) * ampY;
    dp = Math.sin(tSec * omega * 0.7 + target.phaseOffset) * ampP;
  } else if (movement.type === "vertical_bounce") {
    const vAmp = Math.max(2, ampP || 6);
    const omega = speed / Math.max(2, vAmp);
    dp = Math.sin(tSec * omega + target.phaseOffset) * vAmp;
  } else if (movement.type === "circular") {
    const vAmp = Math.max(2, ampP || ampY * 0.55);
    const omega = speed / Math.max(2, ampY);
    dy = Math.cos(tSec * omega + target.phaseOffset) * ampY;
    dp = Math.sin(tSec * omega + target.phaseOffset) * vAmp;
  } else if (movement.type === "figure8") {
    const vAmp = Math.max(2, ampP || ampY * 0.5);
    const omega = speed / Math.max(2, ampY);
    dy = Math.sin(tSec * omega + target.phaseOffset) * ampY;
    dp = Math.sin(2 * (tSec * omega + target.phaseOffset)) * vAmp;
  } else if (movement.type === "peek_retreat") {
    // Periodic peek out -> brief hold -> retreat
    const period = Math.max(1.2, (2 * ampY) / speed + 0.5);
    const u = ((tSec + target.phaseOffset) % period) / period;
    const envelope = u < 0.3 ? u / 0.3 : u < 0.62 ? 1 : 1 - (u - 0.62) / 0.38;
    dy = target.initialDir * envelope * ampY;
  } else {
    // strafe_reversal / jitter — guaranteed reflective bounce inside [-ampY, +ampY]
    let dir: number = target.initialDir;
    let prev = 0;
    let pos = 0;
    const stepSpeed = movement.type === "jitter" ? speed * 1.15 : speed;
    const bounds = [...target.flipTimesSec, tSec];
    for (let i = 0; i < bounds.length; i += 1) {
      const end = Math.min(bounds[i], tSec);
      const isPaused = movement.pauseChance > 0 && ((i + target.uid) % 3 === 1) && movement.pauseChance >= 0.25;
      if (end > prev && !isPaused) {
        const nextRaw = pos + dir * stepSpeed * (end - prev);
        const reflected = reflectIntoBounds(nextRaw, ampY);
        if (Math.abs(nextRaw) > ampY) {
          dir = nextRaw > ampY ? -Math.abs(dir) : Math.abs(dir);
        }
        pos = reflected;
        prev = end;
      } else if (end > prev) {
        prev = end;
      }
      if (bounds[i] >= tSec) break;
      dir *= -1;
    }
    dy = pos;
    if (ampP > 0) {
      dp = Math.sin(tSec * 2.2 + target.phaseOffset) * ampP * 0.5;
    }
  }

  // Always fold & clamp strictly inside the visible tactical range bay walls, floor, and ceiling!
  const finalYaw = reflectIntoBounds(target.baseYawDeg + dy, safeYawLimit);
  return {
    yawDeg: Number(clamp(finalYaw, -safeYawLimit, safeYawLimit).toFixed(3)),
    pitchDeg: Number(clamp(target.basePitchDeg + dp, floorMin, ceilMax).toFixed(3)),
  };
}

/** Curated showcase custom drills demonstrating the full expressive power of the engine. */
export const CUSTOM_DRILL_TEMPLATES: DrillSpec[] = [
  sanitizeDrillSpec({
    id: "head_torso_peek_lane_v1",
    label: "Bot Peek Lane (Head+Torso)",
    description: "Realistic strafe-peek bots that step out at head level, pause, and retreat.",
    mode: "flick",
    engagementType: "tactical_peek",
    spawn: {
      pattern: "peek_lane",
      yawMinDeg: -10,
      yawMaxDeg: 10,
      pitchMinDeg: 0,
      pitchMaxDeg: 0,
      rangeMinM: 18,
      rangeMaxM: 28,
      mirrorAlternate: true,
    },
    movement: {
      type: "peek_retreat",
      speedDegPerSec: 11,
      amplitudeYawDeg: 8,
      pauseChance: 0.35,
    },
    flow: {
      simultaneousTargets: 1,
      requireRecenter: false,
      targetLifetimeMs: 2200,
      endCondition: "trial_count",
      trialCount: 16,
      durationSec: 60,
    },
    scoring: {
      interaction: "click",
      targetShape: "head_torso",
      targetRadiusM: 0.24,
      targetColor: "#ff4655",
      standStyle: "none",
    },
  }),
  sanitizeDrillSpec({
    id: "ring_clock_switch_v1",
    label: "Clock-Face Ring Switch (8-Way)",
    description: "5 active targets around a 14° clock ring — fluid radial flicking and braking.",
    mode: "switching",
    engagementType: "medium_range",
    spawn: {
      pattern: "ring",
      ringRadiusDeg: 14,
      ringCount: 8,
      rangeMinM: 18,
      rangeMaxM: 18,
    },
    movement: { type: "static", speedDegPerSec: 0 },
    flow: {
      simultaneousTargets: 3,
      requireRecenter: false,
      endCondition: "both",
      trialCount: 30,
      durationSec: 35,
    },
    scoring: {
      interaction: "click",
      targetShape: "sphere",
      targetRadiusM: 0.34,
      targetColor: "#2ee6c8",
      standStyle: "orb",
    },
  }),
  sanitizeDrillSpec({
    id: "elevated_reflex_flicks_v1",
    label: "Elevated Reflex (High Ground)",
    description: "Targets pop high & low at varied distances and vanish after 1.1s — pure reaction + vertical control.",
    mode: "flick",
    engagementType: "medium_range",
    spawn: {
      pattern: "random_arc",
      yawMinDeg: -26,
      yawMaxDeg: 26,
      pitchMinDeg: 0,
      pitchMaxDeg: 14,
      rangeMinM: 12,
      rangeMaxM: 32,
      mirrorAlternate: true,
    },
    movement: { type: "static", speedDegPerSec: 0 },
    flow: {
      simultaneousTargets: 1,
      requireRecenter: false,
      targetLifetimeMs: 1100,
      endCondition: "timed",
      trialCount: 60,
      durationSec: 30,
    },
    scoring: {
      interaction: "click",
      targetShape: "capsule",
      targetRadiusM: 0.25,
      targetColor: "#e8c15a",
      standStyle: "orb",
    },
  }),
  sanitizeDrillSpec({
    id: "figure8_tracking_hold_v1",
    label: "Figure-8 Tracking (Hold LMB)",
    description: "Smooth 3D figure-8 air-strafe tracking where you hold Left Mouse to fire.",
    mode: "tracking",
    engagementType: "medium_range",
    spawn: {
      pattern: "fixed_points",
      points: [{ yawDeg: 0, pitchDeg: 3, rangeM: 16 }],
      rangeMinM: 16,
      rangeMaxM: 16,
    },
    movement: {
      type: "figure8",
      speedDegPerSec: 13,
      amplitudeYawDeg: 13,
      amplitudePitchDeg: 5,
    },
    flow: {
      simultaneousTargets: 1,
      requireRecenter: true,
      endCondition: "trial_count",
      trialCount: 6,
      durationSec: 5,
    },
    scoring: {
      interaction: "track_hold_click",
      targetShape: "sphere",
      targetRadiusM: 0.36,
      targetColor: "#2ee6c8",
      standStyle: "orb",
    },
  }),
];

/** Resolves any built-in scenario ID or custom template ID into a `DrillSpec`. */
export function resolveDrillById(id: string): DrillSpec | null {
  const custom = CUSTOM_DRILL_TEMPLATES.find((d) => d.id === id);
  if (custom) return custom;
  const scen = LAB_SCENARIOS.find((s) => s.id === id);
  if (scen) return drillSpecFromScenario(scen);
  return null;
}
