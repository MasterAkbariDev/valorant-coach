import { areCellsComparable } from "./experiments";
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
  minMeaningfulFlickDurationDeltaMs: 25,
  minMeaningfulTrackingDelta: 0.05,
  maxFlickDurationCvForTune: 0.35,
} as const;

export interface MatchedCellComparison {
  current: ScenarioCellSummary;
  candidate: ScenarioCellSummary;
  /** Number of independent matched comparison sessions supporting this cell pair. */
  sessionCount: number;
  /** Whether the observed direction of change repeated across replicated sessions. */
  consistentDirection: boolean;
}

export interface CandidateComparisonInput {
  currentConfigId: string;
  candidateConfigId: string;
  /** True when comparison used counterbalanced/randomized block ordering to control order effects. */
  orderControlled: boolean;
  matchedPairs: MatchedCellComparison[];
}

export interface GateCheckBreakdown {
  sufficientTrials: boolean;
  fatigueClear: boolean;
  adaptationStabilized: boolean;
  hasMatchedComparison: boolean;
  orderControlled: boolean;
  uncertaintyAcceptable: boolean;
  meaningfulEffectDetected: boolean;
  trackingQualityClear: boolean;
}

export interface EvidenceGateResult {
  allowedOutcomes: RecommendationOutcome[];
  confidenceCeiling: ConfidenceLevel;
  blockingReasons: string[];
  fatigueConfounded: boolean;
  sufficientTrials: boolean;
  gateChecks: GateCheckBreakdown;
  tradeOffNotes: string[];
}

function pairHasMeaningfulEffect(pair: MatchedCellComparison): {
  meaningful: boolean;
  improvedDimensions: string[];
  regressedDimensions: string[];
} {
  const improved: string[] = [];
  const regressed: string[] = [];

  const hitDelta = pair.candidate.hitRate - pair.current.hitRate;
  if (hitDelta >= EXPERIMENTAL_EVIDENCE_GATES.minMeaningfulHitRateDelta) improved.push("hitRate");
  else if (hitDelta <= -EXPERIMENTAL_EVIDENCE_GATES.minMeaningfulHitRateDelta) regressed.push("hitRate");

  if (pair.current.overshootRate !== null && pair.candidate.overshootRate !== null) {
    const overDelta = pair.candidate.overshootRate - pair.current.overshootRate;
    if (overDelta <= -EXPERIMENTAL_EVIDENCE_GATES.minMeaningfulOvershootDelta) improved.push("overshootRate");
    else if (overDelta >= EXPERIMENTAL_EVIDENCE_GATES.minMeaningfulOvershootDelta) regressed.push("overshootRate");
  }

  if (
    pair.current.medianFlickDurationMs !== null &&
    pair.candidate.medianFlickDurationMs !== null
  ) {
    const durDelta = pair.candidate.medianFlickDurationMs - pair.current.medianFlickDurationMs;
    if (durDelta <= -EXPERIMENTAL_EVIDENCE_GATES.minMeaningfulFlickDurationDeltaMs) improved.push("flickDuration");
    else if (durDelta >= EXPERIMENTAL_EVIDENCE_GATES.minMeaningfulFlickDurationDeltaMs) regressed.push("flickDuration");
  }

  if (
    pair.current.meanTrackingTimeOnTarget !== null &&
    pair.candidate.meanTrackingTimeOnTarget !== null
  ) {
    const trackDelta =
      pair.candidate.meanTrackingTimeOnTarget - pair.current.meanTrackingTimeOnTarget;
    if (trackDelta >= EXPERIMENTAL_EVIDENCE_GATES.minMeaningfulTrackingDelta) improved.push("trackingTimeOnTarget");
    else if (trackDelta <= -EXPERIMENTAL_EVIDENCE_GATES.minMeaningfulTrackingDelta) regressed.push("trackingTimeOnTarget");
  }

  return {
    meaningful: improved.length > 0 || regressed.length > 0,
    improvedDimensions: improved,
    regressedDimensions: regressed,
  };
}

/**
 * Deterministic gate that prevents forcing TUNE (or high-confidence claims)
 * unless ALL conditions hold:
 * 1. Sufficient trials on current AND candidate matched cells.
 * 2. No high self-reported fatigue confound.
 * 3. Adaptation stabilized with retention checked.
 * 4. Proper matched candidate comparison across >= minSessionsForTune replicated sessions.
 * 5. Order-controlled comparison (counterbalanced/randomized).
 * 6. Acceptable uncertainty (consistent direction + bounded dispersion).
 * 7. Meaningful effect size exceeding experimental thresholds.
 * 8. Tracking telemetry passes sampling-interval integrity checks.
 */
export function evaluateEvidenceGates(args: {
  summaries: ScenarioCellSummary[];
  adaptation: AdaptationState;
  latestSubjective: SubjectiveReport | null;
  comparison?: CandidateComparisonInput | null;
}): EvidenceGateResult {
  const blockingReasons: string[] = [];
  const tradeOffNotes: string[] = [];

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
  const fatigueClear = !fatigueConfounded;
  if (fatigueConfounded) {
    blockingReasons.push(
      `High self-reported fatigue (${fatigueRating}/7) may confound observed aim metrics.`,
    );
  }

  const trackingQualityClear = !args.summaries.some((s) => s.trackingQualityWarning);
  if (!trackingQualityClear) {
    blockingReasons.push(
      "Tracking telemetry has irregular sampling intervals or large gaps; verify capture quality before tuning.",
    );
  }

  const adaptationStabilized =
    args.adaptation.status === "stabilized" && args.adaptation.retentionChecked;

  let hasMatchedComparison = false;
  let orderControlled = false;
  let uncertaintyAcceptable = false;
  let meaningfulEffectDetected = false;

  const comp = args.comparison ?? null;
  if (!comp || !comp.matchedPairs.length) {
    blockingReasons.push(
      "No matched candidate sensitivity comparison exists; TUNE requires comparing equivalent cells between current and candidate configs.",
    );
  } else {
    const validPairs = comp.matchedPairs.filter(
      (pair) =>
        pair.current.sensitivityConfigId === comp.currentConfigId &&
        pair.candidate.sensitivityConfigId === comp.candidateConfigId &&
        areCellsComparable(pair.current, pair.candidate) &&
        pair.current.trialCount >= EXPERIMENTAL_EVIDENCE_GATES.minTrialsPerCell &&
        pair.candidate.trialCount >= EXPERIMENTAL_EVIDENCE_GATES.minTrialsPerCell &&
        pair.sessionCount >= EXPERIMENTAL_EVIDENCE_GATES.minSessionsForTune &&
        !pair.current.trackingQualityWarning &&
        !pair.candidate.trackingQualityWarning,
    );

    hasMatchedComparison = validPairs.length > 0;
    if (!hasMatchedComparison) {
      blockingReasons.push(
        `Matched comparison lacks equivalent cells with >=${EXPERIMENTAL_EVIDENCE_GATES.minTrialsPerCell} trials and >=${EXPERIMENTAL_EVIDENCE_GATES.minSessionsForTune} replicated sessions on both configs.`,
      );
    }

    orderControlled = comp.orderControlled;
    if (!orderControlled) {
      blockingReasons.push(
        "Candidate comparison was not order-controlled (counterbalanced/randomized).",
      );
    }

    if (validPairs.length > 0) {
      const consistentPairs = validPairs.filter((p) => {
        const cvOk =
          (p.current.flickDurationCv === null ||
            p.current.flickDurationCv <= EXPERIMENTAL_EVIDENCE_GATES.maxFlickDurationCvForTune) &&
          (p.candidate.flickDurationCv === null ||
            p.candidate.flickDurationCv <= EXPERIMENTAL_EVIDENCE_GATES.maxFlickDurationCvForTune);
        return p.consistentDirection && cvOk;
      });
      uncertaintyAcceptable = consistentPairs.length > 0;
      if (!uncertaintyAcceptable) {
        blockingReasons.push(
          "Uncertainty too high: paired direction was inconsistent across sessions or flick-duration CV exceeded experimental threshold.",
        );
      }

      for (const pair of consistentPairs) {
        const effect = pairHasMeaningfulEffect(pair);
        if (effect.meaningful) {
          meaningfulEffectDetected = true;
        }
        if (effect.improvedDimensions.length && effect.regressedDimensions.length) {
          tradeOffNotes.push(
            `Trade-off in ${pair.current.scenarioId} (${pair.current.engagementType}/${pair.current.movementAmplitudeBand}): improved [${effect.improvedDimensions.join(", ")}], regressed [${effect.regressedDimensions.join(", ")}].`,
          );
        }
      }
      if (!meaningfulEffectDetected) {
        blockingReasons.push(
          "No matched cell showed a meaningful effect size exceeding experimental thresholds.",
        );
      }
    }
  }

  const allowed = new Set<RecommendationOutcome>(["HOLD", "TRAIN"]);
  let confidenceCeiling: ConfidenceLevel = "low";

  if (sufficientTrials && fatigueClear && trackingQualityClear) {
    if (args.adaptation.status === "adapting" || args.adaptation.status === "collecting") {
      allowed.add("ADAPT");
      confidenceCeiling = "moderate";
    } else if (
      args.adaptation.status === "inconclusive" &&
      args.adaptation.exposureCount >= EXPERIMENTAL_EVIDENCE_GATES.minSessionsForTune
    ) {
      allowed.add("ADAPT");
      confidenceCeiling = "moderate";
      blockingReasons.push(
        "Retention has not been verified yet; TUNE remains gated until adaptation state stabilizes.",
      );
    } else if (adaptationStabilized) {
      allowed.add("ADAPT");
      confidenceCeiling = "moderate";
      if (
        hasMatchedComparison &&
        orderControlled &&
        uncertaintyAcceptable &&
        meaningfulEffectDetected
      ) {
        allowed.add("TUNE");
        confidenceCeiling = tradeOffNotes.length > 0 ? "moderate" : "high";
      }
    }
  }

  return {
    allowedOutcomes: Array.from(allowed),
    confidenceCeiling,
    blockingReasons,
    fatigueConfounded,
    sufficientTrials,
    gateChecks: {
      sufficientTrials,
      fatigueClear,
      adaptationStabilized,
      hasMatchedComparison,
      orderControlled,
      uncertaintyAcceptable,
      meaningfulEffectDetected,
      trackingQualityClear,
    },
    tradeOffNotes,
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
        "Familiar feeling may mask braking or stopping habits; compare across target range and movement amplitude cells before changing sensitivity.",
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
