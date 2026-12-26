import type {
  DerivedSensitivity,
  HardwareConfig,
  PlayerProfile,
  RiotRegionCode,
  SensitivityConfig,
  SensitivitySource,
} from "./types";
import { validateHardwareConfig, validateRiotLink, validateSensitivityInput } from "./validation";

/**
 * VALORANT's standard base yaw per raw mouse count at sensitivity 1.0.
 * Source: VALORANT community/engine calibration constant (0.07 deg/count).
 */
export const VALORANT_YAW_DEG_PER_COUNT = 0.07;

const CM_PER_INCH = 2.54;

/** EXPERIMENTAL threshold: >2 full usable pad widths for 360° means a 180° exceeds one swipe. */
export const EXPERIMENTAL_PAD_SWIPES_360_NOTICE = 2.0;

export function calculateDerivedSensitivity(args: {
  valorantSensitivity: number;
  dpi: number;
  usableWidthCm?: number | null;
}): DerivedSensitivity {
  const { valorantSensitivity, dpi, usableWidthCm } = args;
  if (!(valorantSensitivity > 0 && Number.isFinite(valorantSensitivity))) {
    throw new Error("valorantSensitivity must be a finite positive number");
  }
  if (!(dpi > 0 && Number.isFinite(dpi))) {
    throw new Error("dpi must be a finite positive number");
  }
  const edpi = Number((valorantSensitivity * dpi).toFixed(2));
  const degPerCount = Number((valorantSensitivity * VALORANT_YAW_DEG_PER_COUNT).toFixed(6));
  const inPer360 = Number((360 / (dpi * valorantSensitivity * VALORANT_YAW_DEG_PER_COUNT)).toFixed(4));
  const cmPer360 = Number((inPer360 * CM_PER_INCH).toFixed(2));
  const swipesPer360 =
    usableWidthCm && usableWidthCm > 0 && Number.isFinite(usableWidthCm)
      ? Number((cmPer360 / usableWidthCm).toFixed(2))
      : null;

  return { edpi, degPerCount, cmPer360, inPer360, swipesPer360 };
}

/**
 * Returns non-prescriptive physical constraint notes for a hardware + sensitivity pairing.
 * Never claims a sensitivity is "good" or "bad" from cm/360 alone.
 */
export function describePhysicalConstraints(
  hardware: HardwareConfig,
  derived: DerivedSensitivity,
): string[] {
  const notes: string[] = [];
  const effectiveWidth = hardware.usableWidthCm ?? hardware.mousepadWidthCm;
  if (effectiveWidth && effectiveWidth > 0) {
    const swipes = derived.cmPer360 / effectiveWidth;
    if (swipes > EXPERIMENTAL_PAD_SWIPES_360_NOTICE) {
      notes.push(
        `A 180° turn requires ~${(swipes / 2).toFixed(2)} full ${
          hardware.usableWidthCm ? "usable" : "total"
        } mousepad swipes (${derived.cmPer360.toFixed(1)} cm/360° on ${effectiveWidth.toFixed(1)} cm). Consider this when evaluating close-range turns.`,
      );
    }
  }
  if (hardware.aimingStyle === "wrist" && derived.cmPer360 > 45) {
    notes.push(
      `Player reports wrist-dominant aiming with ${derived.cmPer360.toFixed(1)} cm/360°; monitor fatigue and wide-sweep comfort separately.`,
    );
  }
  return notes;
}

export function createPlayerProfile(args: {
  id: string;
  ownerKeyHash?: string | null;
  displayLabel: string;
  hardware: HardwareConfig;
  linkedRiotId?: string | null;
  linkedRegion?: RiotRegionCode | null;
  now?: number;
}): PlayerProfile {
  const label = args.displayLabel.trim();
  if (!label) {
    throw new Error("displayLabel is required");
  }
  const hwCheck = validateHardwareConfig(args.hardware);
  if (!hwCheck.ok) {
    throw new Error(`Invalid hardware config: ${hwCheck.errors.join("; ")}`);
  }
  const linkCheck = validateRiotLink({
    linkedRiotId: args.linkedRiotId,
    linkedRegion: args.linkedRegion,
  });
  if (!linkCheck.ok) {
    throw new Error(`Invalid Riot link: ${linkCheck.errors.join("; ")}`);
  }
  const now = args.now ?? Date.now();
  return {
    id: args.id,
    ownerKeyHash: args.ownerKeyHash ?? null,
    displayLabel: label,
    linkedRiotId: linkCheck.value.linkedRiotId,
    linkedRegion: linkCheck.value.linkedRegion,
    hardware: hwCheck.value,
    activeSensitivityConfigId: null,
    createdAt: now,
    updatedAt: now,
  };
}

export function createSensitivityConfig(args: {
  id: string;
  profileId: string;
  valorantSensitivity: number;
  scopedMultiplier?: number;
  dpi: number;
  usableWidthCm?: number | null;
  source?: SensitivitySource;
  note?: string | null;
  now?: number;
}): SensitivityConfig {
  const check = validateSensitivityInput({
    valorantSensitivity: args.valorantSensitivity,
    scopedMultiplier: args.scopedMultiplier,
    dpi: args.dpi,
    source: args.source,
  });
  if (!check.ok) {
    throw new Error(`Invalid sensitivity config: ${check.errors.join("; ")}`);
  }
  return {
    id: args.id,
    profileId: args.profileId,
    valorantSensitivity: check.value.valorantSensitivity,
    scopedMultiplier: check.value.scopedMultiplier,
    dpi: check.value.dpi,
    derived: calculateDerivedSensitivity({
      valorantSensitivity: check.value.valorantSensitivity,
      dpi: check.value.dpi,
      usableWidthCm: args.usableWidthCm,
    }),
    source: check.value.source,
    note: args.note?.trim() || null,
    createdAt: args.now ?? Date.now(),
  };
}
