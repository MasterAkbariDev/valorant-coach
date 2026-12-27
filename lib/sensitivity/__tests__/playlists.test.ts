import assert from "node:assert/strict";
import test from "node:test";
import {
  buildAdaptivePlaylistFromSummaries,
  FULL_DIAGNOSTIC_PLAYLIST,
  sanitizeAiPlaylist,
} from "../playlists";
import {
  describeSpeedAccuracyProfile,
  estimateBehavioralHints,
  suggestMissingProfileUpdates,
} from "../subjective-estimator";
import type { ScenarioCellSummary } from "../types";

function mockSummary(overrides: Partial<ScenarioCellSummary>): ScenarioCellSummary {
  return {
    scenarioId: "flick_medium_v1",
    mode: "flick",
    engagementType: "medium_range",
    distanceBand: "medium",
    movementAmplitudeBand: "medium",
    targetRangeM: 18,
    targetAngularSizeDeg: 1.65,
    sensitivityConfigId: "cfg-1",
    trialCount: 20,
    hitRate: 0.75,
    overshootRate: 0.1,
    meanOvershootDeg: 0.4,
    undershootRate: 0.1,
    meanUndershootDeg: 0.4,
    meanInitialErrorDeg: 0.1,
    meanMicroCorrections: 0.5,
    medianPathEfficiency: 0.88,
    medianStoppingSpeedDegPerSec: 12,
    medianFlickDurationMs: 310,
    flickDurationIqrMs: 40,
    flickDurationCv: 0.15,
    meanTrackingTimeOnTarget: null,
    meanTrackingErrorDeg: null,
    trackingQualityWarning: false,
    performanceDrift: {
      flickDurationDeltaMs: 10,
      overshootRateDelta: 0,
      trackingTimeOnTargetDelta: null,
      interpretationStatus: "descriptive_only",
    },
    ...overrides,
  };
}

test("full diagnostic balances >=10 trials per click cell without excess fatigue", () => {
  assert.equal(FULL_DIAGNOSTIC_PLAYLIST.stages.length, 8);
  const totalTrials = FULL_DIAGNOSTIC_PLAYLIST.stages.reduce((acc, s) => acc + s.trials, 0);
  assert.ok(totalTrials >= 70, `expected >= 70 trials, got ${totalTrials}`);
  assert.ok(FULL_DIAGNOSTIC_PLAYLIST.estimatedMinutes >= 4 && FULL_DIAGNOSTIC_PLAYLIST.estimatedMinutes <= 7);

  const adaptive = buildAdaptivePlaylistFromSummaries([
    mockSummary({ overshootRate: 0.5 }),
    mockSummary({
      scenarioId: "tracking_smooth_med_v1",
      mode: "tracking",
      meanTrackingTimeOnTarget: 0.35,
    }),
  ]);
  assert.ok(adaptive);
  assert.equal(adaptive.source, "deterministic");
  const ids = adaptive.stages.map((s) => s.scenarioId);
  assert.ok(ids.includes("flick_medium_v1"));
  assert.ok(ids.includes("tracking_smooth_med_v1"));
});

test("speed-accuracy profile separates fast+overshooting from slow+cautious", () => {
  const fastSloppy = describeSpeedAccuracyProfile(
    mockSummary({ hitRate: 0.55, medianFlickDurationMs: 280, overshootRate: 0.5 }),
  );
  const slowCareful = describeSpeedAccuracyProfile(
    mockSummary({ hitRate: 0.9, medianFlickDurationMs: 780, overshootRate: 0.05 }),
  );
  const decisive = describeSpeedAccuracyProfile(
    mockSummary({ hitRate: 0.85, medianFlickDurationMs: 320, overshootRate: 0.1 }),
  );
  assert.equal(fastSloppy.label, "Fast + overshooting");
  assert.equal(slowCareful.label, "Slow & cautious");
  assert.equal(decisive.label, "Decisive & accurate");
});

test("behavioral proxy hints and missing profile suggestions stay bounded and transparent", () => {
  const hints = estimateBehavioralHints({
    trials: Array.from({ length: 8 }, (_, i) => ({
      mode: "flick" as const,
      telemetry: {
        initialAngularDistanceDeg: 15,
        movementAmplitudeDeg: 15,
        targetRangeM: 18,
        targetAngularSizeDeg: 1.6,
        targetRadiusDeg: 0.8,
        durationMs: i < 4 ? 300 : 480, // slowed down late => higher fatigue hint
        hitConfirmed: i < 6,
        initialStrokeEndMs: 220,
        initialStrokeSignedErrorDeg: 0.3,
        totalPathDeg: 17,
        microCorrectionCount: 1,
        stoppingSpeedDegPerSec: 12,
      },
    })),
  });
  assert.ok(hints.fatigue >= 5);
  assert.ok(hints.comfort >= 1 && hints.comfort <= 7);
  assert.ok(hints.confidence >= 1 && hints.confidence <= 7);
  assert.ok(hints.familiarity >= 1 && hints.familiarity <= 7);

  const fill = suggestMissingProfileUpdates({
    hardware: {
      mouseModel: null,
      mouseDpi: 800,
      pollingRateHz: null,
      mousepadWidthCm: null,
      mousepadHeightCm: null,
      usableWidthCm: null,
      gripStyle: "unknown",
      aimingStyle: "unknown",
    },
    derived: { edpi: 200, degPerCount: 0.0175, cmPer360: 65, inPer360: 25.6, swipesPer360: null },
  });
  assert.equal(fill.suggestions[0]?.field, "aimingStyle");
  assert.equal(fill.suggestions[0]?.suggestedValue, "arm");
  assert.ok(fill.missingPhysicalFields.length >= 2);
});

test("sanitizeAiPlaylist drops fake scenario IDs and clamps trial counts", () => {
  const cleaned = sanitizeAiPlaylist({
    title: "My Custom Plan",
    rationale: "Focus on stops and tracking.",
    stages: [
      { scenarioId: "fake_scenario_xyz", trials: 10, focusCue: "Ignore me" },
      { scenarioId: "flick_long_v1", trials: 99, focusCue: "Brake smoothly" },
      { scenarioId: "tracking_reversal_med_v1", trials: 1, focusCue: "Stay calm" },
    ],
  });
  assert.ok(cleaned);
  assert.equal(cleaned.stages.length, 2);
  assert.equal(cleaned.stages[0].trials, 30);
  assert.equal(cleaned.stages[1].trials, 6);

  assert.equal(
    sanitizeAiPlaylist({
      title: "All fake",
      stages: [{ scenarioId: "nope", trials: 10, focusCue: "x" }],
    }),
    null,
  );
});
