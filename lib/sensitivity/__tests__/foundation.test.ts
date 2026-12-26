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
} from "../validation";
import {
  classifyDistanceBand,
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
import type { SubjectiveReport, TrialRecord } from "../types";

test("VALORANT sensitivity math and physical constraints", () => {
  const derived = calculateDerivedSensitivity({
    valorantSensitivity: 0.35,
    dpi: 800,
    usableWidthCm: 40,
  });
  // eDPI = 280; cm/360 = (360 / (280 * 0.07)) * 2.54 ≈ 46.65
  assert.equal(derived.edpi, 280);
  assert.equal(derived.degPerCount, 0.0245);
  assert.ok(Math.abs(derived.cmPer360 - 46.65) < 0.05, `unexpected cmPer360: ${derived.cmPer360}`);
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

test("domain input validation enforces boundaries", () => {
  assert.equal(
    validateHardwareConfig({
      mouseModel: "Superlight",
      mouseDpi: 800,
      pollingRateHz: 1000,
      mousepadWidthCm: 49,
      mousepadHeightCm: 42,
      usableWidthCm: 50, // exceeds mousepadWidthCm
      gripStyle: "claw",
      aimingStyle: "hybrid",
    }).ok,
    false,
  );

  assert.equal(
    validateSensitivityInput({ valorantSensitivity: -0.2, dpi: 800 }).ok,
    false,
  );

  assert.equal(
    validateSubjectiveReportInput({ phase: "post_block", comfort: 8 }).ok,
    false,
  );

  assert.equal(
    validateSubjectiveReportInput({
      phase: "post_block",
      comfort: 5,
      confidence: 3,
      fatigue: 2,
      familiarity: 6,
    }).ok,
    true,
  );

  assert.equal(validateRiotLink({ linkedRiotId: "TenZ#SEN" }).ok, false);
  assert.equal(validateRiotLink({ linkedRiotId: "TenZ#SEN", linkedRegion: "na" }).ok, true);
  assert.equal(validateRiotLink({}).ok, true);
});

test("deterministic flick and tracking metrics preserve dimensions", () => {
  assert.equal(classifyDistanceBand(5), "long");
  assert.equal(classifyDistanceBand(15), "medium");
  assert.equal(classifyDistanceBand(30), "close");

  const over = computeTrialMetrics("flick", {
    initialAngularDistanceDeg: 15,
    targetRadiusDeg: 1,
    durationMs: 320,
    hitConfirmed: true,
    initialStrokeEndMs: 210,
    initialStrokeSignedErrorDeg: 2.5,
    totalPathDeg: 20,
    microCorrectionCount: 1,
    stoppingSpeedDegPerSec: 12,
  });
  assert.equal(over.overshoot, true);
  assert.equal(over.overshootMagnitudeDeg, 1.5);
  assert.equal(over.undershoot, false);
  assert.equal(over.pathEfficiency, 0.75);

  const under = computeTrialMetrics("flick", {
    initialAngularDistanceDeg: 15,
    targetRadiusDeg: 1,
    durationMs: 360,
    hitConfirmed: true,
    initialStrokeEndMs: 220,
    initialStrokeSignedErrorDeg: -2.2,
    totalPathDeg: 16,
    microCorrectionCount: 2,
    stoppingSpeedDegPerSec: 8,
  });
  assert.equal(under.overshoot, false);
  assert.equal(under.undershoot, true);
  assert.ok(Math.abs((under.undershootMagnitudeDeg ?? 0) - 1.2) < 1e-6);

  const tracking = computeTrialMetrics("tracking", {
    initialAngularDistanceDeg: 0,
    targetRadiusDeg: 1.5,
    durationMs: 2000,
    hitConfirmed: false,
    initialStrokeEndMs: null,
    initialStrokeSignedErrorDeg: null,
    totalPathDeg: null,
    microCorrectionCount: null,
    stoppingSpeedDegPerSec: null,
    samples: [
      { tMs: 0, yawDeg: 0, pitchDeg: 0, targetYawDeg: 0, targetPitchDeg: 0 },
      { tMs: 100, yawDeg: 2, pitchDeg: 0, targetYawDeg: 1, targetPitchDeg: 0 },
      { tMs: 200, yawDeg: 5, pitchDeg: 0, targetYawDeg: 2, targetPitchDeg: 0 },
      { tMs: 300, yawDeg: 3, pitchDeg: 0, targetYawDeg: 3, targetPitchDeg: 0 },
    ],
  });
  assert.equal(tracking.trackingTimeOnTarget, 0.75);
  assert.equal(tracking.overshoot, null);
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
  assert.equal(a.length, 5); // warmup + ABBA
  assert.equal(a[2].carryoverTrialCount, 3); // switched config
});

test("adaptation state and evidence gates prevent forced TUNE decisions", () => {
  const now = 1_700_000_000_000;
  const makeTrial = (idx: number, overshoot: boolean, durationMs: number, blockRole: "primary" | "warmup" = "primary"): TrialRecord => {
    const telemetry = {
      initialAngularDistanceDeg: 15,
      targetRadiusDeg: 1,
      durationMs,
      hitConfirmed: true,
      initialStrokeEndMs: 200,
      initialStrokeSignedErrorDeg: overshoot ? 2.0 : 0.2,
      totalPathDeg: 17,
      microCorrectionCount: overshoot ? 1 : 0,
      stoppingSpeedDegPerSec: 10,
    };
    return {
      id: `t-${blockRole}-${idx}`,
      sessionId: "s-1",
      profileId: "p-1",
      sensitivityConfigId: "cfg-1",
      scenarioId: "flick_med",
      mode: "flick",
      distanceBand: "medium",
      blockRole,
      blockIndex: 0,
      trialIndex: idx,
      isCarryoverWindow: false,
      telemetry,
      metrics: computeTrialMetrics("flick", telemetry),
      recordedAt: now + idx * 1000,
    };
  };

  const trials = [
    makeTrial(0, true, 999, "warmup"),
    ...Array.from({ length: 12 }, (_, i) => makeTrial(i, i % 2 === 0, 300 + i * 5)),
  ];
  const summaries = summarizeScenarioCells(trials);
  assert.equal(summaries.length, 1);
  assert.equal(summaries[0].trialCount, 12); // warmup excluded
  assert.equal(summaries[0].overshootRate, 0.5);
  assert.ok(summaries[0].fatigueDrift.flickDurationDeltaMs! > 0);
  assert.equal(areCellsComparable(summaries[0], summaries[0]), true);

  const collecting = evaluateAdaptationState({
    profileId: "p-1",
    sensitivityConfigId: "cfg-1",
    exposures: [
      {
        sessionId: "s-1",
        recordedAt: now,
        isRetentionCheck: false,
        summaries,
        familiarity: 2,
      },
    ],
  });
  assert.equal(collecting.status, "collecting");

  const fatiguedReport: SubjectiveReport = {
    id: "sub-1",
    profileId: "p-1",
    sessionId: "s-1",
    sensitivityConfigId: "cfg-1",
    phase: "post_session",
    comfort: 6,
    confidence: 5,
    fatigue: 6,
    familiarity: 5,
    notes: null,
    recordedAt: now,
  };
  const fatiguedGate = evaluateEvidenceGates({
    summaries,
    adaptation: collecting,
    latestSubjective: fatiguedReport,
  });
  assert.equal(fatiguedGate.fatigueConfounded, true);
  assert.equal(fatiguedGate.allowedOutcomes.includes("TUNE"), false);

  const tensions = detectSubjectiveObjectiveTensions({
    subjective: fatiguedReport,
    currentSummaries: summaries,
  });
  assert.ok(tensions.some((t) => t.dimension === "comfort"));
  assert.ok(tensions.some((t) => t.dimension === "fatigue"));

  const stabilized = evaluateAdaptationState({
    profileId: "p-1",
    sensitivityConfigId: "cfg-1",
    exposures: [
      { sessionId: "s-1", recordedAt: now, isRetentionCheck: false, summaries, familiarity: 4 },
      { sessionId: "s-2", recordedAt: now + 12 * 36e5, isRetentionCheck: false, summaries, familiarity: 5 },
      { sessionId: "s-3", recordedAt: now + 40 * 36e5, isRetentionCheck: true, summaries, familiarity: 6 },
    ],
  });
  assert.equal(stabilized.status, "stabilized");
  assert.equal(stabilized.retentionChecked, true);

  const restedGate = evaluateEvidenceGates({
    summaries,
    adaptation: stabilized,
    latestSubjective: { ...fatiguedReport, fatigue: 2 },
  });
  assert.equal(restedGate.allowedOutcomes.includes("TUNE"), true);
});

test("SQLite migrations are idempotent and preserve legacy tables", () => {
  const database = new Database(":memory:");
  // Seed legacy tables matching lib/db.ts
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
  database
    .prepare("INSERT INTO advice VALUES (?, ?, ?, ?, ?)")
    .run("alice#eu1:eu", "fp1", "{}", "gemini", 123);

  const firstRun = migrateAimSchema(database);
  const secondRun = migrateAimSchema(database);
  assert.deepEqual(firstRun, [1]);
  assert.deepEqual(secondRun, []);

  // Legacy data intact
  const legacy = database.prepare("SELECT player_key FROM advice").get() as { player_key: string };
  assert.equal(legacy.player_key, "alice#eu1:eu");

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

  const loadedProfile = repo.getProfile(profile.id);
  assert.equal(loadedProfile?.activeSensitivityConfigId, cfg.id);
  assert.equal(loadedProfile?.linkedRiotId, null);

  const session = createExperimentSession({
    id: "sess-1",
    profileId: profile.id,
    protocol: "baseline",
    sensitivityConfigIds: [cfg.id],
    scenarioIds: ["flick_med"],
    now: 1002,
  });
  repo.saveSession(session);

  const telemetry = {
    initialAngularDistanceDeg: 15,
    targetRadiusDeg: 1,
    durationMs: 310,
    hitConfirmed: true,
    initialStrokeEndMs: 200,
    initialStrokeSignedErrorDeg: 1.5,
    totalPathDeg: 18,
    microCorrectionCount: 1,
    stoppingSpeedDegPerSec: 11,
  };
  repo.insertTrial({
    id: "trial-1",
    sessionId: session.id,
    profileId: profile.id,
    sensitivityConfigId: cfg.id,
    scenarioId: "flick_med",
    mode: "flick",
    distanceBand: "medium",
    blockRole: "primary",
    blockIndex: 0,
    trialIndex: 0,
    isCarryoverWindow: false,
    telemetry,
    metrics: computeTrialMetrics("flick", telemetry),
    recordedAt: 1003,
  });

  repo.insertSubjectiveReport({
    id: "sub-1",
    profileId: profile.id,
    sessionId: session.id,
    sensitivityConfigId: cfg.id,
    phase: "post_session",
    comfort: 6,
    confidence: 4,
    fatigue: 2,
    familiarity: 7,
    notes: "Felt steady.",
    recordedAt: 1004,
  });

  repo.insertObservation({
    id: "obs-1",
    profileId: profile.id,
    sessionId: session.id,
    model: "test-model",
    promptVersion: "v1",
    inputHash: "hash-1",
    summary: "Baseline recorded.",
    hypotheses: [],
    tensions: [],
    targetedQuestions: ["Did posture feel normal?"],
    uncertaintyFactors: ["Single session only"],
    evidenceRefs: ["session:sess-1"],
    createdAt: 1005,
  });

  repo.insertRecommendation({
    id: "rec-1",
    profileId: profile.id,
    observationId: "obs-1",
    outcome: "HOLD",
    confidence: "low",
    status: "proposed",
    summary: "Gather baseline sessions first.",
    rationale: "Insufficient evidence to justify changing sensitivity.",
    rejectedAlternatives: [{ outcome: "TUNE", reason: "Only 1 trial logged." }],
    evidenceRefs: ["session:sess-1"],
    uncertaintyFactors: ["Single session only"],
    nextExperiment: {
      protocol: "baseline",
      focus: "Complete 10+ trials per scenario cell",
      expectedInformationGain: "Establishes baseline variance",
    },
    createdAt: 1006,
    resolvedAt: null,
  });

  repo.saveValidationPeriod({
    id: "val-1",
    profileId: profile.id,
    recommendationId: "rec-1",
    sensitivityConfigId: cfg.id,
    status: "active",
    startedAt: 1007,
    endedAt: null,
    matchIds: ["match-abc"],
    contextSummary: {
      matchesSampled: 1,
      headshotPercentMean: 24,
      adrMean: 150,
      kdMean: 1.1,
      acsMean: 215,
      netRr: 18,
      causalClaimAllowed: false,
      disclaimer: "Contextual match statistics only; not causal proof.",
    },
    postMatchNotes: "Normal ranked game.",
  });

  assert.equal(repo.listSensitivityConfigs(profile.id).length, 1);
  assert.equal(repo.listSessions(profile.id).length, 1);
  assert.equal(repo.listTrialsForSession(session.id).length, 1);
  assert.equal(repo.listSubjectiveReports(profile.id).length, 1);
  assert.equal(repo.listRecommendations(profile.id)[0].outcome, "HOLD");
  assert.equal(repo.listValidationPeriods(profile.id)[0].contextSummary.causalClaimAllowed, false);

  database.close();
});
