import assert from "node:assert/strict";
import test from "node:test";
import Database from "better-sqlite3";
import {
  calculateDerivedSensitivity,
  createPlayerProfile,
  createSensitivityConfig,
  describePhysicalConstraints,
} from "../player-profile";
import {
  validateHardwareConfig,
  validateRiotLink,
  validateSensitivityInput,
  validateSubjectiveReportInput,
  validateTrialTelemetry,
} from "../validation";
import {
  classifyMovementAmplitudeBand,
  classifyTargetRangeBand,
  computeTrialMetrics,
  summarizeScenarioCells,
} from "../metrics";
import {
  areCellsComparable,
  buildCounterbalancedBlockOrder,
  createExperimentSession,
} from "../experiments";
import { evaluateAdaptationState } from "../adaptation";
import {
  detectSubjectiveObjectiveTensions,
  evaluateEvidenceGates,
} from "../recommendations";
import { createAimRepository, migrateAimSchema } from "../repository";
import { generateOwnerToken, hashOwnerToken, profileOwnedBy } from "../owner";
import type { ScenarioCellSummary, SubjectiveReport, TrialRecord } from "../types";

function buildFlickTrial(args: {
  id: string;
  configId: string;
  scenarioId?: string;
  engagementType?: TrialRecord["engagementType"];
  targetRangeM?: number;
  amplitudeDeg?: number;
  overshoot?: boolean;
  durationMs?: number;
  hitConfirmed?: boolean;
  blockRole?: TrialRecord["blockRole"];
  trialIndex: number;
  recordedAt: number;
}): TrialRecord {
  const amp = args.amplitudeDeg ?? 15;
  const rangeM = args.targetRangeM ?? 18;
  const telemetry = {
    initialAngularDistanceDeg: amp,
    movementAmplitudeDeg: amp,
    targetRangeM: rangeM,
    targetAngularSizeDeg: 2,
    targetRadiusDeg: 1,
    durationMs: args.durationMs ?? 300,
    hitConfirmed: args.hitConfirmed ?? true,
    initialStrokeEndMs: 200,
    initialStrokeSignedErrorDeg: args.overshoot ? 2.0 : 0.2,
    totalPathDeg: amp + 2,
    microCorrectionCount: args.overshoot ? 1 : 0,
    stoppingSpeedDegPerSec: 10,
  };
  return {
    id: args.id,
    sessionId: "s-1",
    profileId: "p-1",
    sensitivityConfigId: args.configId,
    scenarioId: args.scenarioId ?? "flick_med",
    mode: "flick",
    engagementType: args.engagementType ?? "medium_range",
    distanceBand: classifyTargetRangeBand(rangeM),
    movementAmplitudeBand: classifyMovementAmplitudeBand(amp),
    targetRangeM: rangeM,
    targetAngularSizeDeg: 2,
    blockRole: args.blockRole ?? "primary",
    blockIndex: 0,
    trialIndex: args.trialIndex,
    isCarryoverWindow: false,
    telemetry,
    metrics: computeTrialMetrics("flick", telemetry),
    recordedAt: args.recordedAt,
  };
}

test("VALORANT sensitivity math and physical constraints", () => {
  const derived = calculateDerivedSensitivity({
    valorantSensitivity: 0.35,
    dpi: 800,
    usableWidthCm: 40,
  });
  assert.equal(derived.edpi, 280);
  assert.equal(derived.degPerCount, 0.0245);
  assert.ok(Math.abs(derived.cmPer360 - 46.65) < 0.05);
  assert.ok(derived.swipesPer360 && derived.swipesPer360 > 1.1);

  const notes = describePhysicalConstraints(
    {
      mouseModel: "Test Mouse",
      mouseDpi: 800,
      pollingRateHz: 1000,
      mousepadWidthCm: 40,
      mousepadHeightCm: 40,
      usableWidthCm: 20,
      gripStyle: "claw",
      aimingStyle: "wrist",
    },
    derived,
  );
  assert.equal(notes.length, 2);
});

test("domain input validation enforces boundaries and tracking timestamp monotonicity", () => {
  assert.equal(
    validateHardwareConfig({
      mouseModel: "Superlight",
      mouseDpi: 800,
      pollingRateHz: 1000,
      mousepadWidthCm: 49,
      mousepadHeightCm: 42,
      usableWidthCm: 50,
      gripStyle: "claw",
      aimingStyle: "hybrid",
    }).ok,
    false,
  );

  assert.equal(validateSensitivityInput({ valorantSensitivity: -0.2, dpi: 800 }).ok, false);
  assert.equal(validateSubjectiveReportInput({ phase: "post_block", comfort: 8 }).ok, false);
  assert.equal(validateSubjectiveReportInput({ phase: "post_block", comfort: 5, familiarity: 6 }).ok, true);
  assert.equal(validateRiotLink({ linkedRiotId: "TenZ#SEN" }).ok, false);
  assert.equal(validateRiotLink({ linkedRiotId: "TenZ#SEN", linkedRegion: "na" }).ok, true);
  assert.equal(validateRiotLink({}).ok, true);

  // Backwards timestamp jump rejected
  assert.equal(
    validateTrialTelemetry({
      initialAngularDistanceDeg: 0,
      targetRadiusDeg: 1.5,
      durationMs: 1000,
      hitConfirmed: false,
      initialStrokeEndMs: null,
      initialStrokeSignedErrorDeg: null,
      totalPathDeg: null,
      microCorrectionCount: null,
      stoppingSpeedDegPerSec: null,
      samples: [
        { tMs: 50, yawDeg: 0, pitchDeg: 0, targetYawDeg: 0, targetPitchDeg: 0 },
        { tMs: 40, yawDeg: 0, pitchDeg: 0, targetYawDeg: 0, targetPitchDeg: 0 },
      ],
    }).ok,
    false,
  );
});

test("target range, angular size, movement amplitude, and engagement type stay separate", () => {
  assert.equal(classifyTargetRangeBand(8), "close");
  assert.equal(classifyTargetRangeBand(18), "medium");
  assert.equal(classifyTargetRangeBand(35), "long");

  assert.equal(classifyMovementAmplitudeBand(4), "small");
  assert.equal(classifyMovementAmplitudeBand(15), "medium");
  assert.equal(classifyMovementAmplitudeBand(32), "large");

  // Long-range 40m target requiring a LARGE 30° swipe stays distanceBand="long", movementAmplitudeBand="large"
  const longRangeWideSwipe = buildFlickTrial({
    id: "tr-1",
    configId: "cfg-1",
    engagementType: "long_range",
    targetRangeM: 40,
    amplitudeDeg: 30,
    trialIndex: 0,
    recordedAt: 1000,
  });
  const closeRangeMicro = buildFlickTrial({
    id: "tr-2",
    configId: "cfg-1",
    engagementType: "close_range",
    targetRangeM: 6,
    amplitudeDeg: 4,
    trialIndex: 1,
    recordedAt: 2000,
  });

  const [sumA] = summarizeScenarioCells([longRangeWideSwipe]);
  const [sumB] = summarizeScenarioCells([closeRangeMicro]);
  assert.equal(sumA.distanceBand, "long");
  assert.equal(sumA.movementAmplitudeBand, "large");
  assert.equal(sumB.distanceBand, "close");
  assert.equal(sumB.movementAmplitudeBand, "small");
  assert.equal(areCellsComparable(sumA, sumB), false);
});

test("tracking metrics are time-weighted and flag large sampling gaps", () => {
  // 0..10ms on target (dt=10ms), 10..110ms off target? Wait use <=100ms gaps for clean valid test:
  // 0..10ms on target (10ms), 10..100ms off target (90ms) — unweighted count would falsely give 1/3 or 2/3;
  // trapezoidal dt-weighted: segment1 (0->10, both on=1) = 10; segment2 (10->100, on=1->0) = 45;
  // total = 55 / 100 = 0.55. Compare with burst of extra on-target samples at 0..10ms!
  const sparse = computeTrialMetrics("tracking", {
    initialAngularDistanceDeg: 0,
    targetRadiusDeg: 1.5,
    durationMs: 100,
    hitConfirmed: false,
    initialStrokeEndMs: null,
    initialStrokeSignedErrorDeg: null,
    totalPathDeg: null,
    microCorrectionCount: null,
    stoppingSpeedDegPerSec: null,
    samples: [
      { tMs: 0, yawDeg: 0, pitchDeg: 0, targetYawDeg: 0, targetPitchDeg: 0, onTarget: true },
      { tMs: 10, yawDeg: 0, pitchDeg: 0, targetYawDeg: 0, targetPitchDeg: 0, onTarget: true },
      { tMs: 100, yawDeg: 5, pitchDeg: 0, targetYawDeg: 0, targetPitchDeg: 0, onTarget: false },
    ],
  });

  const bursty = computeTrialMetrics("tracking", {
    initialAngularDistanceDeg: 0,
    targetRadiusDeg: 1.5,
    durationMs: 100,
    hitConfirmed: false,
    initialStrokeEndMs: null,
    initialStrokeSignedErrorDeg: null,
    totalPathDeg: null,
    microCorrectionCount: null,
    stoppingSpeedDegPerSec: null,
    samples: [
      { tMs: 0, yawDeg: 0, pitchDeg: 0, targetYawDeg: 0, targetPitchDeg: 0, onTarget: true },
      { tMs: 2, yawDeg: 0, pitchDeg: 0, targetYawDeg: 0, targetPitchDeg: 0, onTarget: true },
      { tMs: 4, yawDeg: 0, pitchDeg: 0, targetYawDeg: 0, targetPitchDeg: 0, onTarget: true },
      { tMs: 6, yawDeg: 0, pitchDeg: 0, targetYawDeg: 0, targetPitchDeg: 0, onTarget: true },
      { tMs: 10, yawDeg: 0, pitchDeg: 0, targetYawDeg: 0, targetPitchDeg: 0, onTarget: true },
      { tMs: 100, yawDeg: 5, pitchDeg: 0, targetYawDeg: 0, targetPitchDeg: 0, onTarget: false },
    ],
  });

  assert.ok(Math.abs((sparse.trackingTimeOnTarget ?? 0) - 0.55) < 1e-6);
  assert.ok(Math.abs((bursty.trackingTimeOnTarget ?? 0) - 0.55) < 1e-6);
  assert.equal(sparse.trackingSampling?.intervalValid, true);

  // Large sampling gap (>100ms) is flagged
  const gapped = computeTrialMetrics("tracking", {
    initialAngularDistanceDeg: 0,
    targetRadiusDeg: 1.5,
    durationMs: 250,
    hitConfirmed: false,
    initialStrokeEndMs: null,
    initialStrokeSignedErrorDeg: null,
    totalPathDeg: null,
    microCorrectionCount: null,
    stoppingSpeedDegPerSec: null,
    samples: [
      { tMs: 0, yawDeg: 0, pitchDeg: 0, targetYawDeg: 0, targetPitchDeg: 0, onTarget: true },
      { tMs: 250, yawDeg: 0, pitchDeg: 0, targetYawDeg: 0, targetPitchDeg: 0, onTarget: true },
    ],
  });
  assert.equal(gapped.trackingSampling?.hasLargeGap, true);
  assert.equal(gapped.trackingSampling?.intervalValid, false);
});

test("performance drift stays descriptive without independent fatigue evidence", () => {
  const trials = Array.from({ length: 12 }, (_, i) =>
    buildFlickTrial({ id: `t-${i}`, configId: "cfg-1", durationMs: 300 + i * 10, trialIndex: i, recordedAt: 1000 + i * 500 }),
  );
  const [descriptive] = summarizeScenarioCells(trials);
  assert.equal(descriptive.performanceDrift.interpretationStatus, "descriptive_only");
  assert.ok((descriptive.performanceDrift.flickDurationDeltaMs ?? 0) > 0);

  const [corroborated] = summarizeScenarioCells(trials, { hasIndependentFatigueEvidence: true });
  assert.equal(corroborated.performanceDrift.interpretationStatus, "fatigue_corroborated");
});

test("adaptation compares only matched equivalent cells and reports unequal coverage", () => {
  const now = 1_700_000_000_000;
  const cellMed = summarizeScenarioCells(
    Array.from({ length: 10 }, (_, i) =>
      buildFlickTrial({ id: `m-${i}`, configId: "cfg-1", scenarioId: "flick_med", engagementType: "medium_range", targetRangeM: 18, amplitudeDeg: 15, hitConfirmed: i < 6, trialIndex: i, recordedAt: now + i * 100 }),
    ),
  )[0];
  const cellClose = summarizeScenarioCells(
    Array.from({ length: 10 }, (_, i) =>
      buildFlickTrial({ id: `c-${i}`, configId: "cfg-1", scenarioId: "flick_close", engagementType: "close_range", targetRangeM: 6, amplitudeDeg: 30, hitConfirmed: i < 9, trialIndex: i, recordedAt: now + i * 100 }),
    ),
  )[0];
  const cellMedLater: ScenarioCellSummary = { ...cellMed, hitRate: 0.8 };

  // Exposure 1 has [med, close]; Exposure 2 has only [med]
  const unequal = evaluateAdaptationState({
    profileId: "p-1",
    sensitivityConfigId: "cfg-1",
    exposures: [
      { sessionId: "s-1", recordedAt: now, isRetentionCheck: false, summaries: [cellMed, cellClose], familiarity: 4 },
      { sessionId: "s-2", recordedAt: now + 12 * 36e5, isRetentionCheck: false, summaries: [cellMedLater], familiarity: 5 },
      { sessionId: "s-3", recordedAt: now + 40 * 36e5, isRetentionCheck: true, summaries: [cellMedLater], familiarity: 6 },
    ],
  });
  assert.equal(unequal.cellCoverage.isUnequal, true);
  assert.equal(unequal.cellCoverage.matchedKeys.length, 1);
  assert.equal(unequal.cellCoverage.missingInLatestKeys.length, 1);
  // Delta must reflect ONLY matched med cell (0.8 - 0.6 = 0.2), NOT polluted by close cell (0.9)!
  assert.ok(Math.abs((unequal.dimensionDeltas.hitRateDelta ?? 0) - 0.2) < 1e-6);

  // Completely disjoint cell sets => inconclusive with null deltas
  const disjoint = evaluateAdaptationState({
    profileId: "p-1",
    sensitivityConfigId: "cfg-1",
    exposures: [
      { sessionId: "s-1", recordedAt: now, isRetentionCheck: false, summaries: [cellClose], familiarity: 5 },
      { sessionId: "s-2", recordedAt: now + 12 * 36e5, isRetentionCheck: false, summaries: [cellMed], familiarity: 5 },
      { sessionId: "s-3", recordedAt: now + 40 * 36e5, isRetentionCheck: true, summaries: [cellMed], familiarity: 6 },
    ],
  });
  assert.equal(disjoint.status, "inconclusive");
  assert.equal(disjoint.dimensionDeltas.hitRateDelta, null);
});

test("evidence gates block TUNE without matched order-controlled comparison and meaningful effect", () => {
  const now = 1_700_000_000_000;
  const currentTrials = Array.from({ length: 12 }, (_, i) =>
    buildFlickTrial({ id: `cur-${i}`, configId: "cfg-a", overshoot: i % 2 === 0, hitConfirmed: i < 8, durationMs: 320, trialIndex: i, recordedAt: now + i * 100 }),
  );
  const candidateTrials = Array.from({ length: 12 }, (_, i) =>
    buildFlickTrial({ id: `cand-${i}`, configId: "cfg-b", overshoot: i % 5 === 0, hitConfirmed: i < 10, durationMs: 300, trialIndex: i, recordedAt: now + i * 100 }),
  );
  const [curSummary] = summarizeScenarioCells(currentTrials);
  const [candSummary] = summarizeScenarioCells(candidateTrials);

  const stabilized = evaluateAdaptationState({
    profileId: "p-1",
    sensitivityConfigId: "cfg-a",
    exposures: [
      { sessionId: "s-1", recordedAt: now, isRetentionCheck: false, summaries: [curSummary], familiarity: 5 },
      { sessionId: "s-2", recordedAt: now + 12 * 36e5, isRetentionCheck: false, summaries: [curSummary], familiarity: 6 },
      { sessionId: "s-3", recordedAt: now + 40 * 36e5, isRetentionCheck: true, summaries: [curSummary], familiarity: 6 },
    ],
  });
  const restedReport: SubjectiveReport = {
    id: "sub-1",
    profileId: "p-1",
    sessionId: "s-3",
    sensitivityConfigId: "cfg-a",
    phase: "post_session",
    comfort: 6,
    confidence: 5,
    fatigue: 2,
    familiarity: 6,
    notes: null,
    recordedAt: now + 40 * 36e5,
  };

  // Even when stabilized + rested + >=12 trials, NO comparison => TUNE strictly blocked!
  const noComp = evaluateEvidenceGates({
    summaries: [curSummary],
    adaptation: stabilized,
    latestSubjective: restedReport,
  });
  assert.equal(noComp.allowedOutcomes.includes("TUNE"), false);
  assert.equal(noComp.gateChecks.hasMatchedComparison, false);

  // Uncontrolled order => TUNE blocked!
  const noOrder = evaluateEvidenceGates({
    summaries: [curSummary],
    adaptation: stabilized,
    latestSubjective: restedReport,
    comparison: {
      currentConfigId: "cfg-a",
      candidateConfigId: "cfg-b",
      orderControlled: false,
      matchedPairs: [{ current: curSummary, candidate: candSummary, sessionCount: 2, consistentDirection: true }],
    },
  });
  assert.equal(noOrder.allowedOutcomes.includes("TUNE"), false);

  // Full valid matched order-controlled comparison with meaningful delta => TUNE allowed!
  const valid = evaluateEvidenceGates({
    summaries: [curSummary],
    adaptation: stabilized,
    latestSubjective: restedReport,
    comparison: {
      currentConfigId: "cfg-a",
      candidateConfigId: "cfg-b",
      orderControlled: true,
      matchedPairs: [{ current: curSummary, candidate: candSummary, sessionCount: 2, consistentDirection: true }],
    },
  });
  assert.equal(valid.allowedOutcomes.includes("TUNE"), true);
  assert.equal(valid.gateChecks.meaningfulEffectDetected, true);

  // Subjective-objective tension check still detects comfort vs overshoot mismatch
  const tensions = detectSubjectiveObjectiveTensions({
    subjective: restedReport,
    currentSummaries: [curSummary],
  });
  assert.ok(tensions.some((t) => t.dimension === "comfort"));
});

test("counterbalanced ordering is deterministic and flags carryover", () => {
  const a = buildCounterbalancedBlockOrder({
    sensitivityConfigIds: ["cfg-a", "cfg-b"],
    scenarioIds: ["flick_med"],
    seed: "seed-42",
    includeWarmup: true,
    carryoverTrialCount: 3,
  });
  const b = buildCounterbalancedBlockOrder({
    sensitivityConfigIds: ["cfg-a", "cfg-b"],
    scenarioIds: ["flick_med"],
    seed: "seed-42",
    includeWarmup: true,
    carryoverTrialCount: 3,
  });
  assert.deepEqual(a, b);
  assert.equal(a[0].blockRole, "warmup");
  assert.equal(a.length, 5);
  assert.equal(a[2].carryoverTrialCount, 3);
});

test("SQLite migrations v1+v2 are idempotent and preserve legacy tables", () => {
  const database = new Database(":memory:");
  database.exec(`
    CREATE TABLE advice (
      player_key TEXT PRIMARY KEY,
      fingerprint TEXT NOT NULL,
      advice_json TEXT NOT NULL,
      model TEXT,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE match_reviews (
      key TEXT PRIMARY KEY,
      review_json TEXT NOT NULL,
      model TEXT,
      created_at INTEGER NOT NULL
    );
  `);
  database.prepare("INSERT INTO advice VALUES (?, ?, ?, ?, ?)").run("alice#eu1:eu", "fp1", "{}", "gemini", 123);

  assert.deepEqual(migrateAimSchema(database), [1, 2]);
  assert.deepEqual(migrateAimSchema(database), []);
  assert.equal((database.prepare("SELECT player_key FROM advice").get() as { player_key: string }).player_key, "alice#eu1:eu");

  const repo = createAimRepository(database);
  const profile = createPlayerProfile({
    id: "prof-uuid-1",
    ownerKeyHash: "sha256:owner-a",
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
    linkedRiotId: null,
    linkedRegion: null,
    now: 1000,
  });
  repo.saveProfile(profile);

  const cfg = createSensitivityConfig({
    id: "cfg-uuid-1",
    profileId: profile.id,
    valorantSensitivity: 0.35,
    dpi: 800,
    usableWidthCm: 42,
    note: "Initial baseline",
    now: 1001,
  });
  repo.insertSensitivityConfig(cfg, true);

  const session = createExperimentSession({
    id: "sess-1",
    profileId: profile.id,
    protocol: "baseline",
    sensitivityConfigIds: [cfg.id],
    scenarioIds: ["flick_med"],
    now: 1002,
  });
  repo.saveSession(session);

  const trial = buildFlickTrial({
    id: "trial-1",
    configId: cfg.id,
    engagementType: "long_range",
    targetRangeM: 35,
    amplitudeDeg: 28,
    trialIndex: 0,
    recordedAt: 1003,
  });
  repo.insertTrial({ ...trial, sessionId: session.id, profileId: profile.id });

  const loadedTrials = repo.listTrialsForSession(session.id);
  assert.equal(loadedTrials.length, 1);
  assert.equal(loadedTrials[0].engagementType, "long_range");
  assert.equal(loadedTrials[0].distanceBand, "long");
  assert.equal(loadedTrials[0].movementAmplitudeBand, "large");
  assert.equal(loadedTrials[0].targetRangeM, 35);
  assert.equal(loadedTrials[0].targetAngularSizeDeg, 2);

  // Owner isolation helpers + listProfilesByOwner + getSession
  const token = generateOwnerToken();
  const hash = hashOwnerToken(token);
  assert.ok(hash.startsWith("sha256:"));
  assert.equal(hash.includes(token), false);
  assert.equal(profileOwnedBy(profile, "sha256:owner-a"), true);
  assert.equal(profileOwnedBy(profile, "sha256:owner-b"), false);
  assert.equal(repo.listProfilesByOwner("sha256:owner-a").length, 1);
  assert.equal(repo.listProfilesByOwner("sha256:owner-b").length, 0);
  assert.equal(repo.getSession(session.id)?.protocol, "baseline");

  database.close();
});
