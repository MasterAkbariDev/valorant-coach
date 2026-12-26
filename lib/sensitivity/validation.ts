import type {
  AimingStyle,
  GripStyle,
  HardwareConfig,
  RiotRegionCode,
  SensitivitySource,
  SubjectivePhase,
  SubjectiveScale,
  TrialTelemetry,
  ValidationResult,
} from "./types";

const GRIP_STYLES = new Set<GripStyle>(["claw", "palm", "fingertip", "hybrid", "unknown"]);
const AIMING_STYLES = new Set<AimingStyle>(["wrist", "arm", "hybrid", "unknown"]);
const REGIONS = new Set<RiotRegionCode>(["eu", "na", "ap", "kr", "latam", "br"]);
const SENSITIVITY_SOURCES = new Set<SensitivitySource>([
  "manual",
  "imported",
  "experiment_variant",
  "recommendation_applied",
]);
const SUBJECTIVE_PHASES = new Set<SubjectivePhase>([
  "pre_session",
  "post_block",
  "post_session",
  "post_match",
]);

function isFinitePositive(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

function isNullablePositive(value: unknown): value is number | null {
  return value === null || value === undefined || isFinitePositive(value);
}

function isScale(value: unknown): value is SubjectiveScale {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 7;
}

export function validateHardwareConfig(input: unknown): ValidationResult<HardwareConfig> {
  const errors: string[] = [];
  if (!input || typeof input !== "object") {
    return { ok: false, errors: ["hardware config must be an object"] };
  }
  const obj = input as Record<string, unknown>;

  if (obj.mouseModel !== null && obj.mouseModel !== undefined && typeof obj.mouseModel !== "string") {
    errors.push("mouseModel must be a string or null");
  }
  if (!isFinitePositive(obj.mouseDpi) || !Number.isInteger(obj.mouseDpi) || obj.mouseDpi < 50 || obj.mouseDpi > 64000) {
    errors.push("mouseDpi must be an integer between 50 and 64000");
  }
  if (obj.pollingRateHz !== null && obj.pollingRateHz !== undefined) {
    if (typeof obj.pollingRateHz !== "number" || !Number.isInteger(obj.pollingRateHz) || obj.pollingRateHz < 125 || obj.pollingRateHz > 8000) {
      errors.push("pollingRateHz must be an integer between 125 and 8000");
    }
  }
  if (!isNullablePositive(obj.mousepadWidthCm)) {
    errors.push("mousepadWidthCm must be a positive number or null");
  }
  if (!isNullablePositive(obj.mousepadHeightCm)) {
    errors.push("mousepadHeightCm must be a positive number or null");
  }
  if (!isNullablePositive(obj.usableWidthCm)) {
    errors.push("usableWidthCm must be a positive number or null");
  }
  if (
    typeof obj.mousepadWidthCm === "number" &&
    typeof obj.usableWidthCm === "number" &&
    obj.usableWidthCm > obj.mousepadWidthCm
  ) {
    errors.push("usableWidthCm cannot exceed mousepadWidthCm");
  }
  const gripStyle = (obj.gripStyle ?? "unknown") as GripStyle;
  if (!GRIP_STYLES.has(gripStyle)) {
    errors.push(`gripStyle must be one of: ${Array.from(GRIP_STYLES).join(", ")}`);
  }
  const aimingStyle = (obj.aimingStyle ?? "unknown") as AimingStyle;
  if (!AIMING_STYLES.has(aimingStyle)) {
    errors.push(`aimingStyle must be one of: ${Array.from(AIMING_STYLES).join(", ")}`);
  }

  if (errors.length) return { ok: false, errors };

  return {
    ok: true,
    value: {
      mouseModel: typeof obj.mouseModel === "string" ? obj.mouseModel.trim() || null : null,
      mouseDpi: obj.mouseDpi as number,
      pollingRateHz: (obj.pollingRateHz as number | undefined) ?? null,
      mousepadWidthCm: (obj.mousepadWidthCm as number | undefined) ?? null,
      mousepadHeightCm: (obj.mousepadHeightCm as number | undefined) ?? null,
      usableWidthCm: (obj.usableWidthCm as number | undefined) ?? null,
      gripStyle,
      aimingStyle,
    },
  };
}

export function validateSensitivityInput(input: {
  valorantSensitivity: number;
  scopedMultiplier?: number;
  dpi: number;
  source?: SensitivitySource;
}): ValidationResult<{
  valorantSensitivity: number;
  scopedMultiplier: number;
  dpi: number;
  source: SensitivitySource;
}> {
  const errors: string[] = [];
  if (!isFinitePositive(input.valorantSensitivity) || input.valorantSensitivity > 10) {
    errors.push("valorantSensitivity must be a finite number in (0, 10]");
  }
  const scoped = input.scopedMultiplier ?? 1;
  if (!isFinitePositive(scoped) || scoped > 5) {
    errors.push("scopedMultiplier must be a finite number in (0, 5]");
  }
  if (!isFinitePositive(input.dpi) || !Number.isInteger(input.dpi) || input.dpi < 50 || input.dpi > 64000) {
    errors.push("dpi must be an integer between 50 and 64000");
  }
  const source = input.source ?? "manual";
  if (!SENSITIVITY_SOURCES.has(source)) {
    errors.push(`source must be one of: ${Array.from(SENSITIVITY_SOURCES).join(", ")}`);
  }
  if (errors.length) return { ok: false, errors };
  return {
    ok: true,
    value: {
      valorantSensitivity: input.valorantSensitivity,
      scopedMultiplier: scoped,
      dpi: input.dpi,
      source,
    },
  };
}

export function validateSubjectiveReportInput(input: {
  phase: SubjectivePhase;
  comfort?: number | null;
  confidence?: number | null;
  fatigue?: number | null;
  familiarity?: number | null;
  notes?: string | null;
}): ValidationResult<{
  phase: SubjectivePhase;
  comfort: SubjectiveScale | null;
  confidence: SubjectiveScale | null;
  fatigue: SubjectiveScale | null;
  familiarity: SubjectiveScale | null;
  notes: string | null;
}> {
  const errors: string[] = [];
  if (!SUBJECTIVE_PHASES.has(input.phase)) {
    errors.push(`phase must be one of: ${Array.from(SUBJECTIVE_PHASES).join(", ")}`);
  }
  const fields = ["comfort", "confidence", "fatigue", "familiarity"] as const;
  let anyRated = false;
  for (const field of fields) {
    const val = input[field];
    if (val !== null && val !== undefined) {
      if (!isScale(val)) {
        errors.push(`${field} must be an integer from 1 to 7 or null`);
      } else {
        anyRated = true;
      }
    }
  }
  if (!anyRated && !(input.notes && input.notes.trim())) {
    errors.push("subjective report must include at least one rating (1-7) or note");
  }
  if (errors.length) return { ok: false, errors };
  return {
    ok: true,
    value: {
      phase: input.phase,
      comfort: (input.comfort ?? null) as SubjectiveScale | null,
      confidence: (input.confidence ?? null) as SubjectiveScale | null,
      fatigue: (input.fatigue ?? null) as SubjectiveScale | null,
      familiarity: (input.familiarity ?? null) as SubjectiveScale | null,
      notes: input.notes?.trim() || null,
    },
  };
}

export function validateTrialTelemetry(input: unknown): ValidationResult<TrialTelemetry> {
  const errors: string[] = [];
  if (!input || typeof input !== "object") {
    return { ok: false, errors: ["telemetry must be an object"] };
  }
  const obj = input as Record<string, unknown>;
  if (typeof obj.initialAngularDistanceDeg !== "number" || !Number.isFinite(obj.initialAngularDistanceDeg) || obj.initialAngularDistanceDeg < 0) {
    errors.push("initialAngularDistanceDeg must be a finite number >= 0");
  }
  if (obj.movementAmplitudeDeg !== undefined) {
    if (typeof obj.movementAmplitudeDeg !== "number" || !Number.isFinite(obj.movementAmplitudeDeg) || obj.movementAmplitudeDeg < 0) {
      errors.push("movementAmplitudeDeg must be a finite number >= 0");
    }
  }
  if (obj.targetRangeM !== undefined && obj.targetRangeM !== null) {
    if (!isFinitePositive(obj.targetRangeM)) {
      errors.push("targetRangeM must be a finite positive number or null");
    }
  }
  if (obj.targetAngularSizeDeg !== undefined) {
    if (!isFinitePositive(obj.targetAngularSizeDeg)) {
      errors.push("targetAngularSizeDeg must be a finite positive number");
    }
  }
  if (!isFinitePositive(obj.targetRadiusDeg)) {
    errors.push("targetRadiusDeg must be a finite positive number");
  }
  if (typeof obj.durationMs !== "number" || !Number.isFinite(obj.durationMs) || obj.durationMs < 0) {
    errors.push("durationMs must be a finite number >= 0");
  }
  if (typeof obj.hitConfirmed !== "boolean") {
    errors.push("hitConfirmed must be a boolean");
  }
  if (obj.samples !== undefined) {
    if (!Array.isArray(obj.samples)) {
      errors.push("samples must be an array when provided");
    } else {
      let prevT = -Infinity;
      for (let i = 0; i < obj.samples.length; i += 1) {
        const s = obj.samples[i] as Record<string, unknown> | null;
        if (
          !s ||
          typeof s.tMs !== "number" ||
          !Number.isFinite(s.tMs) ||
          s.tMs < 0 ||
          typeof s.yawDeg !== "number" ||
          !Number.isFinite(s.yawDeg) ||
          typeof s.pitchDeg !== "number" ||
          !Number.isFinite(s.pitchDeg) ||
          typeof s.targetYawDeg !== "number" ||
          !Number.isFinite(s.targetYawDeg) ||
          typeof s.targetPitchDeg !== "number" ||
          !Number.isFinite(s.targetPitchDeg)
        ) {
          errors.push(
            `samples[${i}] must include finite non-negative tMs and finite yawDeg, pitchDeg, targetYawDeg, targetPitchDeg`,
          );
          break;
        }
        if (s.tMs < prevT) {
          errors.push(`samples[${i}].tMs must be monotonically non-decreasing`);
          break;
        }
        prevT = s.tMs;
      }
    }
  }
  if (errors.length) return { ok: false, errors };
  return { ok: true, value: input as TrialTelemetry };
}

export function validateRiotLink(input: {
  linkedRiotId?: string | null;
  linkedRegion?: string | null;
}): ValidationResult<{ linkedRiotId: string | null; linkedRegion: RiotRegionCode | null }> {
  const id = input.linkedRiotId?.trim() || null;
  const region = input.linkedRegion?.trim().toLowerCase() || null;
  if (!id && !region) {
    return { ok: true, value: { linkedRiotId: null, linkedRegion: null } };
  }
  const errors: string[] = [];
  if (id && !/^[^#]{1,32}#[^#]{1,10}$/.test(id)) {
    errors.push("linkedRiotId must look like Name#Tag");
  }
  if (region && !REGIONS.has(region as RiotRegionCode)) {
    errors.push(`linkedRegion must be one of: ${Array.from(REGIONS).join(", ")}`);
  }
  if (id && !region) {
    errors.push("linkedRegion is required when linkedRiotId is provided");
  }
  if (errors.length) return { ok: false, errors };
  return {
    ok: true,
    value: {
      linkedRiotId: id,
      linkedRegion: region as RiotRegionCode | null,
    },
  };
}
