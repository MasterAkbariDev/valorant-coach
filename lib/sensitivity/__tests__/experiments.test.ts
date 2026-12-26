import assert from "node:assert/strict";
import test from "node:test";
import {
  buildCandidateComparisons,
  buildLearningCurve,
  createExperimentSession,
  evaluateRetentionDue,
} from "../experiments";
import { getLabScenario } from "../lab";
import {
  classifyMovementAmplitudeBand,
  classifyTargetRangeBand,
  computeTrialMetrics,
  summarizeScenarioCells,
} from "../metrics";
import type { TrialRecord } from "../types";

function makeTrial(args: {
  id: string;
  sessionId: string;
  configId: string;
  hitConfirmed: boolean;
  blockRole?: TrialRecord["blockRole"];
  isCarryoverWindow?: boolean;
  trialIndex: number;
  recordedAt: number;
}): TrialRecord {
  const telemetry = {
    initialAngularDistanceDeg: 15,
    movementAmplitudeDeg: 15,
    targetRangeM: 18,
    targetAngularSizeDeg: 2,
    targetRadiusDeg: 1,
    durationMs: 300,
    hitConfirmed: args.hitConfirmed,
    initialStrokeEndMs: 200,
    initialStrokeSignedErrorDeg: args.hitConfirmed ? 0.2 : 2.1,
    totalPathDeg: 17,
    microCorrectionCount: args.hitConfirmed ? 0 : 1,
    stoppingSpeedDegPerSec: 10,
  };
  return {
    id: args.id,
    sessionId: args.sessionId,
    profileId: "p-1",
    sensitivityConfigId: args.configId,
    scenarioId: "flick_med",
    mode: "flick",
    engagementType: "medium_range",
    distanceBand: classifyTargetRangeBand(18),
    movementAmplitudeBand: classifyMovementAmplitudeBand(15),
    targetRangeM: 18,
    targetAngularSizeDeg: 2,
    blockRole: args.blockRole ?? "primary",
    blockIndex: 0,
    trialIndex: args.trialIndex,
    isCarryoverWindow: args.isCarryoverWindow ?? false,
    telemetry,
    metrics: computeTrialMetrics("flick", telemetry),
    recordedAt: args.recordedAt,
  };
}

test("buildCandidateComparisons pairs replicated ABBA sessions and checks direction consistency", () => {
  const now = 1_700_000_000_000;
  const s1 = createExperimentSession({
    id: "cc-1",
    profileId: "p-1",
    protocol: "controlled_comparison",
    sensitivityConfigIds: ["cfg-a", "cfg-b"],
    scenarioIds: ["flick_med"],
    seed: "seed-1",
    includeWarmup: true,
    now,
  });
  const s2 = createExperimentSession({
    id: "cc-2",
    profileId: "p-1",
    protocol: "controlled_comparison",
    sensitivityConfigIds: ["cfg-a", "cfg-b"],
    scenarioIds: ["flick_med"],
    seed: "seed-2",
    now: now + 36e5,
  });

  // In both sessions: cfg-a hits 6/10 (60%), cfg-b hits 9/10 (90%); plus warmup + carryover misses that MUST be excluded
  const buildSessionTrials = (sid: string) => [
    makeTrial({ id: `${sid}-w`, sessionId: sid, configId: "cfg-b", hitConfirmed: false, blockRole: "warmup", trialIndex: 0, recordedAt: now }),
    makeTrial({ id: `${sid}-co`, sessionId: sid, configId: "cfg-b", hitConfirmed: false, isCarryoverWindow: true, trialIndex: 0, recordedAt: now }),
    ...Array.from({ length: 10 }, (_, i) =>
      makeTrial({ id: `${sid}-a-${i}`, sessionId: sid, configId: "cfg-a", hitConfirmed: i < 6, trialIndex: i, recordedAt: now + i }),
    ),
    ...Array.from({ length: 10 }, (_, i) =>
      makeTrial({ id: `${sid}-b-${i}`, sessionId: sid, configId: "cfg-b", hitConfirmed: i < 9, trialIndex: i, recordedAt: now + i }),
    ),
  ];

  const trialsBySession = new Map<string, TrialRecord[]>([
    [s1.id, buildSessionTrials(s1.id)],
    [s2.id, buildSessionTrials(s2.id)],
  ]);

  const comp = buildCandidateComparisons({
    sessions: [s1, s2],
    trialsBySession,
    currentConfigId: "cfg-a",
    candidateConfigId: "cfg-b",
  });
  assert.ok(comp);
  assert.equal(comp.orderControlled, true);
  assert.equal(comp.matchedPairs.length, 1);
  assert.equal(comp.matchedPairs[0].sessionCount, 2);
  assert.equal(comp.matchedPairs[0].consistentDirection, true);
  assert.ok(Math.abs(comp.matchedPairs[0].candidate.hitRate - 0.9) < 1e-6);

  // Flip session 2 direction => consistentDirection MUST become false
  const flipped = new Map<string, TrialRecord[]>([
    [s1.id, buildSessionTrials(s1.id)],
    [
      s2.id,
      [
        ...Array.from({ length: 10 }, (_, i) =>
          makeTrial({ id: `f-a-${i}`, sessionId: s2.id, configId: "cfg-a", hitConfirmed: i < 9, trialIndex: i, recordedAt: now + i }),
        ),
        ...Array.from({ length: 10 }, (_, i) =>
          makeTrial({ id: `f-b-${i}`, sessionId: s2.id, configId: "cfg-b", hitConfirmed: i < 5, trialIndex: i, recordedAt: now + i }),
        ),
      ],
    ],
  ]);
  const mixed = buildCandidateComparisons({
    sessions: [s1, s2],
    trialsBySession: flipped,
    currentConfigId: "cfg-a",
    candidateConfigId: "cfg-b",
  });
  assert.equal(mixed?.matchedPairs[0].consistentDirection, false);
});

test("learning curve ordering, retention due check, and expanded scenarios", () => {
  const now = 1_700_000_000_000;
  const sum = summarizeScenarioCells(
    Array.from({ length: 10 }, (_, i) =>
      makeTrial({ id: `lc-${i}`, sessionId: "s-1", configId: "cfg-a", hitConfirmed: i < 7, trialIndex: i, recordedAt: now + i }),
    ),
  );
  const exposures = [
    { sessionId: "s-2", recordedAt: now + 6 * 36e5, isRetentionCheck: false, summaries: sum, familiarity: 5 as const },
    { sessionId: "s-1", recordedAt: now, isRetentionCheck: false, summaries: sum, familiarity: 3 as const },
  ];
  const curve = buildLearningCurve(exposures);
  assert.equal(curve[0].sessionId, "s-1");
  assert.equal(curve[1].sessionId, "s-2");

  assert.equal(evaluateRetentionDue({ exposures, now: now + 10 * 36e5 }).due, false);
  assert.equal(evaluateRetentionDue({ exposures, now: now + 36 * 36e5 }).due, true);

  assert.equal(getLabScenario("switching_med_v1")?.mode, "switching");
  assert.equal(getLabScenario("tactical_peek_long_v1")?.engagementType, "tactical_peek");
});
