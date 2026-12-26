import assert from "node:assert/strict";
import test from "node:test";
import {
  buildAllowedEvidenceRefs,
  verifyAndNormalizeCoachResponse,
  type StudioCoachBrief,
} from "../coach-guardrails";

function makeRestrictedBrief(): StudioCoachBrief {
  const allowedEvidenceRefs = buildAllowedEvidenceRefs({
    sessionIds: ["sess-1"],
    summaries: [],
    activeSensitivityConfigId: "cfg-1",
    candidateConfigId: null,
  });
  return {
    profile: {
      displayLabel: "Main Desk",
      hardware: {
        mouseModel: "GPX2",
        mouseDpi: 800,
        pollingRateHz: 1000,
        mousepadWidthCm: 49,
        mousepadHeightCm: 42,
        usableWidthCm: 42,
        gripStyle: "claw",
        aimingStyle: "hybrid",
      },
      activeSensitivity: null,
    },
    sessionCount: 1,
    summaries: [],
    adaptation: {
      profileId: "p-1",
      sensitivityConfigId: "cfg-1",
      status: "collecting",
      exposureCount: 1,
      firstExposureAt: 1000,
      lastExposureAt: 1000,
      elapsedHours: 0,
      latestFamiliarity: 3,
      retentionChecked: false,
      retentionGapHours: null,
      cellCoverage: {
        matchedKeys: [],
        missingInLatestKeys: [],
        missingInEarliestKeys: [],
        isUnequal: false,
      },
      perCellDeltas: [],
      dimensionDeltas: {
        hitRateDelta: null,
        overshootRateDelta: null,
        undershootRateDelta: null,
        flickDurationDeltaMs: null,
        trackingTimeOnTargetDelta: null,
      },
      notes: ["Only 1 exposure."],
    },
    evidenceGates: {
      allowedOutcomes: ["HOLD", "TRAIN"],
      confidenceCeiling: "low",
      blockingReasons: ["No matched comparison exists."],
      fatigueConfounded: false,
      sufficientTrials: false,
      gateChecks: {
        sufficientTrials: false,
        fatigueClear: true,
        adaptationStabilized: false,
        hasMatchedComparison: false,
        orderControlled: false,
        uncertaintyAcceptable: false,
        meaningfulEffectDetected: false,
        trackingQualityClear: true,
      },
      tradeOffNotes: [],
    },
    comparison: null,
    latestSubjective: null,
    detectedTensions: [],
    priorObservations: [],
    priorRecommendations: [],
    allowedEvidenceRefs,
  };
}

test("coach guardrail downgrades disallowed TUNE, clamps confidence, and strips fabricated refs", () => {
  const brief = makeRestrictedBrief();
  const rawLlm = JSON.stringify({
    outcome: "TUNE",
    confidence: "high",
    summary: "Lower sensitivity immediately.",
    rationale: "Assumed high sensitivity.",
    rejectedAlternatives: [{ outcome: "HOLD", reason: "Wanted decisive pick." }],
    evidenceRefs: ["session:sess-1", "invented:fake-ref-99"],
    uncertaintyFactors: [],
    targetedQuestions: ["Did you change chair height?"],
    nextExperiment: {
      protocol: "baseline",
      focus: "Complete 10+ trials per scenario cell",
      expectedInformationGain: "Establishes baseline variance",
    },
  });

  const verified = verifyAndNormalizeCoachResponse(rawLlm, brief);
  assert.equal(verified.outcome, "HOLD");
  assert.equal(verified.confidence, "low");
  assert.deepEqual(verified.evidenceRefs, ["session:sess-1"]);
  assert.ok(verified.guardrailNotes.length >= 3);
  assert.ok(verified.uncertaintyFactors.length >= 1);
});

test("coach guardrail rejects malformed or missing summary responses", () => {
  const brief = makeRestrictedBrief();
  assert.throws(() =>
    verifyAndNormalizeCoachResponse(
      JSON.stringify({ outcome: "HOLD", confidence: "low", summary: "", rationale: "" }),
      brief,
    ),
  );
  assert.throws(() =>
    verifyAndNormalizeCoachResponse("not json at all", brief),
  );
});
