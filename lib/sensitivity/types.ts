/**
 * Core domain types for Aim Adaptation Studio.
 *
 * Design rules:
 * - Subjective self-reports and objective telemetry are strictly separate types.
 * - No single composite "aim score" type exists; dimensions stay explicit.
 * - Uses erasable TypeScript syntax only (union types, no enums) for clean
 *   compatibility with strict TypeScript and Node native test execution.
 */

export type GripStyle = "claw" | "palm" | "fingertip" | "hybrid" | "unknown";

export type AimingStyle = "wrist" | "arm" | "hybrid" | "unknown";

export type RiotRegionCode = "eu" | "na" | "ap" | "kr" | "latam" | "br";

export type AimMode = "flick" | "tracking" | "switching" | "micro_adjust";

/** Target range band derived strictly from physical/simulated world distance (meters), never mouse amplitude. */
export type DistanceBand = "close" | "medium" | "long";

/** Required angular movement displacement band (separate from target range). */
export type MovementAmplitudeBand = "small" | "medium" | "large";

/** Explicit engagement context declared by the scenario (never inferred from movement amplitude alone). */
export type EngagementType =
  | "close_range"
  | "medium_range"
  | "long_range"
  | "tactical_peek"
  | "unspecified";

export type BlockRole = "warmup" | "primary" | "retention" | "validation";

export type ExperimentProtocol =
  | "baseline"
  | "controlled_comparison"
  | "adaptation_tracking"
  | "retention_check"
  | "validation";

export type SessionStatus = "planned" | "active" | "completed" | "aborted";

export type SensitivitySource =
  | "manual"
  | "imported"
  | "experiment_variant"
  | "recommendation_applied";

export type SubjectivePhase =
  | "pre_session"
  | "post_block"
  | "post_session"
  | "post_match";

export type RecommendationOutcome = "TRAIN" | "TUNE" | "ADAPT" | "HOLD";

export type ConfidenceLevel = "low" | "moderate" | "high";

export type RecommendationStatus =
  | "proposed"
  | "accepted"
  | "declined"
  | "superseded"
  | "completed";

export type AdaptationStatus =
  | "baseline_needed"
  | "collecting"
  | "adapting"
  | "stabilized"
  | "inconclusive";

export type ValidationPeriodStatus = "active" | "completed" | "cancelled";

/** Physical and ergonomic setup facts reported by the player. */
export interface HardwareConfig {
  mouseModel: string | null;
  mouseDpi: number;
  pollingRateHz: number | null;
  mousepadWidthCm: number | null;
  mousepadHeightCm: number | null;
  usableWidthCm: number | null;
  gripStyle: GripStyle;
  aimingStyle: AimingStyle;
}

/** Derived VALORANT-calibrated physical sensitivity values. */
export interface DerivedSensitivity {
  edpi: number;
  degPerCount: number;
  cmPer360: number;
  inPer360: number;
  /** Number of full usable mousepad widths needed for a 360° turn, if known. */
  swipesPer360: number | null;
}

/** Immutable record of a sensitivity configuration used by a profile. */
export interface SensitivityConfig {
  id: string;
  profileId: string;
  valorantSensitivity: number;
  scopedMultiplier: number;
  dpi: number;
  derived: DerivedSensitivity;
  source: SensitivitySource;
  note: string | null;
  createdAt: number;
}

/**
 * Private player profile.
 * Never keyed solely by Riot ID; `linkedRiotId` is optional contextual metadata.
 */
export interface PlayerProfile {
  id: string;
  ownerKeyHash: string | null;
  displayLabel: string;
  linkedRiotId: string | null;
  linkedRegion: RiotRegionCode | null;
  hardware: HardwareConfig;
  activeSensitivityConfigId: string | null;
  createdAt: number;
  updatedAt: number;
}

/** A single planned block inside an experiment session. */
export interface PlannedBlock {
  blockIndex: number;
  sensitivityConfigId: string;
  blockRole: BlockRole;
  scenarioIds: string[];
  /** Number of initial trials flagged as carryover-exposed after a switch. */
  carryoverTrialCount: number;
}

export interface SessionMetadata {
  warmupCompleted: boolean;
  restBreakMinutes: number | null;
  environmentNotes: string | null;
  carryoverNotes: string | null;
}

export interface ExperimentSession {
  id: string;
  profileId: string;
  protocol: ExperimentProtocol;
  status: SessionStatus;
  randomizationSeed: string | null;
  blockOrder: PlannedBlock[];
  metadata: SessionMetadata;
  startedAt: number;
  completedAt: number | null;
}

/** Single raw angular sample captured during a calibrated 3D trial. */
export interface AngularSample {
  /** Monotonic timestamp relative to trial start in milliseconds. */
  tMs: number;
  /** Player yaw error from target center in degrees (positive = past target). */
  yawDeg: number;
  /** Player pitch error from target center in degrees. */
  pitchDeg: number;
  /** Target yaw in degrees relative to trial start origin. */
  targetYawDeg: number;
  /** Target pitch in degrees relative to trial start origin. */
  targetPitchDeg: number;
  /** True when the player's crosshair is within the target hit radius. */
  onTarget?: boolean;
}

/** Objective trial telemetry — contains zero subjective fields. */
export interface TrialTelemetry {
  /**
   * Required angular movement amplitude from start crosshair to target center (deg).
   * Kept alongside `movementAmplitudeDeg` for backwards compatibility.
   */
  initialAngularDistanceDeg: number;
  /** Explicit alias for angular movement amplitude (deg). Takes precedence over `initialAngularDistanceDeg` if provided. */
  movementAmplitudeDeg?: number;
  /** Simulated world distance to target in meters (separate from angular size and movement amplitude). */
  targetRangeM?: number | null;
  /** Apparent angular diameter of the target (deg). Defaults to `targetRadiusDeg * 2` when omitted. */
  targetAngularSizeDeg?: number;
  targetRadiusDeg: number;
  durationMs: number;
  hitConfirmed: boolean;
  /** Timestamp of primary ballistic stroke completion, if detected or provided. */
  initialStrokeEndMs: number | null;
  /** Signed displacement along the ideal initial-to-target axis at primary stop (deg). */
  initialStrokeSignedErrorDeg: number | null;
  /** Total path length travelled in degrees. */
  totalPathDeg: number | null;
  /** Number of discrete corrective sub-movements after initial stroke. */
  microCorrectionCount: number | null;
  /** Terminal angular speed (deg/s) inside the target stop window. */
  stoppingSpeedDegPerSec: number | null;
  /** Optional raw sample series for deterministic trajectory / time-weighted tracking calculation. */
  samples?: AngularSample[];
}

/** Sampling quality metadata for time-weighted tracking telemetry. */
export interface TrackingSamplingStats {
  sampleCount: number;
  totalDurationMs: number;
  meanIntervalMs: number | null;
  maxIntervalMs: number | null;
  /** Ratio of maxIntervalMs to meanIntervalMs (1.0 = perfectly fixed interval). */
  jitterRatio: number | null;
  /** True when timestamps are strictly monotonic and contain no gap exceeding the experimental limit. */
  intervalValid: boolean;
  hasLargeGap: boolean;
}

/**
 * Multi-dimensional deterministic metrics derived from a single trial.
 * Preserves individual dimensions; never flattened into a single score.
 */
export interface TrialMetrics {
  overshoot: boolean | null;
  overshootMagnitudeDeg: number | null;
  undershoot: boolean | null;
  undershootMagnitudeDeg: number | null;
  /** Signed error after initial stroke (>0 overshoot, <0 undershoot). */
  initialMovementErrorDeg: number | null;
  microCorrectionCount: number | null;
  /** Ideal distance divided by actual path length (0..1], higher = cleaner path. */
  pathEfficiency: number | null;
  /** Residual speed at stop (deg/s), lower = sharper braking/stop. */
  stoppingPrecisionDegPerSec: number | null;
  flickDurationMs: number | null;
  hitConfirmed: boolean;
  /** Time-weighted fraction of tracking duration on target (0..1). */
  trackingTimeOnTarget: number | null;
  /** Time-weighted mean angular tracking error in degrees. */
  trackingMeanErrorDeg: number | null;
  /** Sampling integrity stats for tracking trials. */
  trackingSampling: TrackingSamplingStats | null;
}

/**
 * Descriptive early-to-late shift inside a matched scenario cell.
 * Does NOT imply fatigue without independent corroborating evidence.
 */
export interface PerformanceDrift {
  flickDurationDeltaMs: number | null;
  overshootRateDelta: number | null;
  trackingTimeOnTargetDelta: number | null;
  interpretationStatus: "descriptive_only" | "fatigue_corroborated";
}

/** Aggregate multi-dimensional summary for one matched scenario cell. */
export interface ScenarioCellSummary {
  scenarioId: string;
  mode: AimMode;
  engagementType: EngagementType;
  /** Target range band (from world distance in meters, NOT mouse movement amplitude). */
  distanceBand: DistanceBand;
  /** Angular movement amplitude band (separate from target range). */
  movementAmplitudeBand: MovementAmplitudeBand;
  targetRangeM: number | null;
  targetAngularSizeDeg: number | null;
  sensitivityConfigId: string;
  trialCount: number;
  hitRate: number;
  overshootRate: number | null;
  meanOvershootDeg: number | null;
  undershootRate: number | null;
  meanUndershootDeg: number | null;
  meanInitialErrorDeg: number | null;
  meanMicroCorrections: number | null;
  medianPathEfficiency: number | null;
  medianStoppingSpeedDegPerSec: number | null;
  medianFlickDurationMs: number | null;
  flickDurationIqrMs: number | null;
  flickDurationCv: number | null;
  meanTrackingTimeOnTarget: number | null;
  meanTrackingErrorDeg: number | null;
  /** True if any tracking trial in this cell failed interval validation or exceeded the gap threshold. */
  trackingQualityWarning: boolean;
  /** Descriptive early-to-late performance shift (not labeled fatigue without independent evidence). */
  performanceDrift: PerformanceDrift;
}

/** Recorded objective trial entity. */
export interface TrialRecord {
  id: string;
  sessionId: string;
  profileId: string;
  sensitivityConfigId: string;
  scenarioId: string;
  mode: AimMode;
  engagementType: EngagementType;
  /** Target range band (explicitly declared from physical/simulated range, never inferred from amplitude). */
  distanceBand: DistanceBand;
  /** Angular movement amplitude band (separate from target range). */
  movementAmplitudeBand: MovementAmplitudeBand;
  targetRangeM: number | null;
  targetAngularSizeDeg: number | null;
  blockRole: BlockRole;
  blockIndex: number;
  trialIndex: number;
  isCarryoverWindow: boolean;
  telemetry: TrialTelemetry;
  metrics: TrialMetrics;
  recordedAt: number;
}

/** Ordinal 1-7 self-report scale. */
export type SubjectiveScale = 1 | 2 | 3 | 4 | 5 | 6 | 7;

/**
 * Self-reported player perception, strictly separated from objective telemetry.
 * Comfort, confidence, fatigue, and familiarity are distinct dimensions.
 */
export interface SubjectiveReport {
  id: string;
  profileId: string;
  sessionId: string | null;
  sensitivityConfigId: string | null;
  phase: SubjectivePhase;
  comfort: SubjectiveScale | null;
  confidence: SubjectiveScale | null;
  fatigue: SubjectiveScale | null;
  familiarity: SubjectiveScale | null;
  notes: string | null;
  recordedAt: number;
}

export interface AdaptationCellDelta {
  cellKey: string;
  scenarioId: string;
  mode: AimMode;
  engagementType: EngagementType;
  distanceBand: DistanceBand;
  movementAmplitudeBand: MovementAmplitudeBand;
  hitRateDelta: number;
  overshootRateDelta: number | null;
  undershootRateDelta: number | null;
  flickDurationDeltaMs: number | null;
  trackingTimeOnTargetDelta: number | null;
}

export interface AdaptationCellCoverage {
  matchedKeys: string[];
  missingInLatestKeys: string[];
  missingInEarliestKeys: string[];
  isUnequal: boolean;
}

/** Adaptation snapshot for one sensitivity config across dated exposures. */
export interface AdaptationState {
  profileId: string;
  sensitivityConfigId: string;
  status: AdaptationStatus;
  exposureCount: number;
  firstExposureAt: number | null;
  lastExposureAt: number | null;
  elapsedHours: number | null;
  latestFamiliarity: SubjectiveScale | null;
  retentionChecked: boolean;
  retentionGapHours: number | null;
  /** Cell coverage between earliest and latest exposure so unequal/missing sets are explicit. */
  cellCoverage: AdaptationCellCoverage;
  /** Paired deltas strictly per matched equivalent cell (preserves trade-offs). */
  perCellDeltas: AdaptationCellDelta[];
  /** Averages strictly over matched cells only (null when no matched cells exist). */
  dimensionDeltas: {
    hitRateDelta: number | null;
    overshootRateDelta: number | null;
    undershootRateDelta: number | null;
    flickDurationDeltaMs: number | null;
    trackingTimeOnTargetDelta: number | null;
  };
  notes: string[];
}

export interface SubjectiveObjectiveTension {
  dimension: "comfort" | "confidence" | "fatigue" | "familiarity";
  description: string;
  implication: string;
}

export interface NextExperimentProposal {
  protocol: ExperimentProtocol;
  focus: string;
  expectedInformationGain: string;
}

/** Structured AI observation stored for auditability and session memory. */
export interface AiObservation {
  id: string;
  profileId: string;
  sessionId: string | null;
  model: string;
  promptVersion: string;
  inputHash: string;
  summary: string;
  hypotheses: string[];
  tensions: SubjectiveObjectiveTension[];
  targetedQuestions: string[];
  uncertaintyFactors: string[];
  evidenceRefs: string[];
  createdAt: number;
}

/** Evidence-gated recommendation record. */
export interface Recommendation {
  id: string;
  profileId: string;
  observationId: string | null;
  outcome: RecommendationOutcome;
  confidence: ConfidenceLevel;
  status: RecommendationStatus;
  summary: string;
  rationale: string;
  rejectedAlternatives: Array<{ outcome: RecommendationOutcome; reason: string }>;
  evidenceRefs: string[];
  uncertaintyFactors: string[];
  nextExperiment: NextExperimentProposal | null;
  createdAt: number;
  resolvedAt: number | null;
}

/** Contextual HenrikDev match validation window (never causal proof). */
export interface ValidationContextSummary {
  matchesSampled: number;
  headshotPercentMean: number | null;
  adrMean: number | null;
  kdMean: number | null;
  acsMean: number | null;
  netRr: number | null;
  /** Always explicit: match stats provide context, not causal proof. */
  causalClaimAllowed: false;
  disclaimer: string;
}

export interface ValidationPeriod {
  id: string;
  profileId: string;
  recommendationId: string | null;
  sensitivityConfigId: string;
  status: ValidationPeriodStatus;
  startedAt: number;
  endedAt: number | null;
  matchIds: string[];
  contextSummary: ValidationContextSummary;
  postMatchNotes: string | null;
}

export type ValidationResult<T> =
  | { ok: true; value: T }
  | { ok: false; errors: string[] };
