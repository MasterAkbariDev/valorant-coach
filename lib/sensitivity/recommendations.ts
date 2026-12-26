import type {
  AdaptationState,
  ConfidenceLevel,
  RecommendationOutcome,
  ScenarioCellSummary,
  SubjectiveObjectiveTension,
  SubjectiveReport,
} from "./types";

/**
 * EXPERIMENTAL evidence gate thresholds.
 * All numerical defaults are starting hypotheses pending player-data calibration.
 */
export const EXPERIMENTAL_EVIDENCE_GATES = {
  minTrialsPerCell: 10,
  minSessionsForTune: 2,
  highFatigueRating: 5,
  lowComfortRating: 3,
  lowConfidenceRating: 3,
  highConfidenceRating: 5,
  highComfortRating: 5,
  minMeaningfulOvershootDelta: 0.08,
  minMeaningfulHitRateDelta: 0.05,
} as const;

export interface EvidenceGateResult {
  allowedOutcomes: RecommendationOutcome[];
  confidenceCeiling: ConfidenceLevel;
  blockingReasons: string[];
  fatigueConfounded: boolean;
  sufficientTrials: boolean;
}

/**
 * Deterministic gate that prevents forcing TUNE (or high-confidence claims)
 * when sample size, fatigue, or adaptation state cannot justify it.
 */
export function evaluateEvidenceGates(args: {
  summaries: ScenarioCellSummary[];
  adaptation: AdaptationState;
  latestSubjective: SubjectiveReport | null;
}): EvidenceGateResult {
  const blockingReasons: string[] = [];
  const sufficientTrials =
    args.summaries.length > 0 &&
    args.summaries.every((s) => s.trialCount >= EXPERIMENTAL_EVIDENCE_GATES.minTrialsPerCell);

  if (!args.summaries.length) {
    blockingReasons.push("No non-warmup scenario cell summaries are available.");
  } else if (!sufficientTrials) {
    const minObserved = Math.min(...args.summaries.map((s) => s.trialCount));
    blockingReasons.push(
      `Minimum trial count not met (${minObserved} < ${EXPERIMENTAL_EVIDENCE_GATES.minTrialsPerCell} experimental default).`,
    );
  }

  const fatigueRating = args.latestSubjective?.fatigue ?? null;
  const fatigueConfounded =
    fatigueRating !== null && fatigueRating >= EXPERIMENTAL_EVIDENCE_GATES.highFatigueRating;
  if (fatigueConfounded) {
    blockingReasons.push(
      `High self-reported fatigue (${fatigueRating}/7) may confound observed aim metrics.`,
    );
  }

  const allowed = new Set<RecommendationOutcome>(["HOLD", "TRAIN"]);
  let confidenceCeiling: ConfidenceLevel = "low";

  if (sufficientTrials && !fatigueConfounded) {
    if (args.adaptation.status === "adapting" || args.adaptation.status === "collecting") {
      allowed.add("ADAPT");
      confidenceCeiling = "moderate";
    } else if (args.adaptation.status === "stabilized") {
      allowed.add("ADAPT");
      if (args.adaptation.exposureCount >= EXPERIMENTAL_EVIDENCE_GATES.minSessionsForTune) {
        allowed.add("TUNE");
        confidenceCeiling = "high";
      } else {
        confidenceCeiling = "moderate";
      }
    } else if (
      args.adaptation.status === "inconclusive" &&
      args.adaptation.exposureCount >= EXPERIMENTAL_EVIDENCE_GATES.minSessionsForTune
    ) {
      allowed.add("ADAPT");
      confidenceCeiling = "moderate";
      blockingReasons.push(
        "Retention has not been verified yet; TUNE remains gated until adaptation state stabilizes.",
      );
    }
  }

  return {
    allowedOutcomes: Array.from(allowed),
    confidenceCeiling,
    blockingReasons,
    fatigueConfounded,
    sufficientTrials,
  };
}

/**
 * Surfaces notable discrepancies between player self-reports and objective
 * telemetry without diagnosing psychology or asserting causation.
 */
export function detectSubjectiveObjectiveTensions(args: {
  subjective: SubjectiveReport | null;
  currentSummaries: ScenarioCellSummary[];
  baselineSummaries?: ScenarioCellSummary[];
}): SubjectiveObjectiveTension[] {
  const tensions: SubjectiveObjectiveTension[] = [];
  const sub = args.subjective;
  if (!sub || !args.currentSummaries.length) return tensions;

  const avgHitRate =
    args.currentSummaries.reduce((acc, s) => acc + s.hitRate, 0) / args.currentSummaries.length;
  const overshootVals = args.currentSummaries
    .map((s) => s.overshootRate)
    .filter((v): v is number => v !== null);
  const avgOvershoot = overshootVals.length
    ? overshootVals.reduce((acc, v) => acc + v, 0) / overshootVals.length
    : null;

  const baselineHit = args.baselineSummaries?.length
    ? args.baselineSummaries.reduce((acc, s) => acc + s.hitRate, 0) /
      args.baselineSummaries.length
    : null;

  if (
    sub.comfort !== null &&
    sub.comfort >= EXPERIMENTAL_EVIDENCE_GATES.highComfortRating &&
    avgOvershoot !== null &&
    avgOvershoot >= 0.35
  ) {
    tensions.push({
      dimension: "comfort",
      description: `High comfort (${sub.comfort}/7) coincides with elevated overshoot rate (${Math.round(avgOvershoot * 100)}%).`,
      implication:
        "Familiar feeling may mask braking or stopping habits; compare close- vs long-range trials before changing sensitivity.",
    });
  }

  if (
    sub.confidence !== null &&
    sub.confidence <= EXPERIMENTAL_EVIDENCE_GATES.lowConfidenceRating &&
    baselineHit !== null &&
    avgHitRate >= baselineHit + EXPERIMENTAL_EVIDENCE_GATES.minMeaningfulHitRateDelta
  ) {
    tensions.push({
      dimension: "confidence",
      description: `Low self-reported confidence (${sub.confidence}/7) despite hit rate improving from ${Math.round(baselineHit * 100)}% to ${Math.round(avgHitRate * 100)}%.`,
      implication:
        "Perceived shakiness may reflect adaptation or low familiarity rather than objective regression.",
    });
  }

  if (
    sub.familiarity !== null &&
    sub.comfort !== null &&
    sub.familiarity >= 5 &&
    sub.comfort <= EXPERIMENTAL_EVIDENCE_GATES.lowComfortRating
  ) {
    tensions.push({
      dimension: "familiarity",
      description: `High familiarity (${sub.familiarity}/7) paired with low physical comfort (${sub.comfort}/7).`,
      implication:
        "Ingrained habit may be compensating for ergonomic or physical strain; review mousepad space and grip/aiming style.",
    });
  }

  if (
    sub.fatigue !== null &&
    sub.fatigue >= EXPERIMENTAL_EVIDENCE_GATES.highFatigueRating &&
    sub.confidence !== null &&
    sub.confidence >= EXPERIMENTAL_EVIDENCE_GATES.highConfidenceRating
  ) {
    tensions.push({
      dimension: "fatigue",
      description: `High confidence (${sub.confidence}/7) reported alongside elevated fatigue (${sub.fatigue}/7).`,
      implication:
        "Avoid finalizing sensitivity decisions during fatigued sessions; verify on a rested baseline.",
    });
  }

  return tensions;
}
