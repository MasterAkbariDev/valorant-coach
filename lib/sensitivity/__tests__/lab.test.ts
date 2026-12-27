import assert from "node:assert/strict";
import test from "node:test";
import {
  angularErrorDeg,
  angularTargetDiameterDeg,
  buildTrialTelemetryFromSamples,
  evaluateCalibrationSwipe,
  evaluateTrackingTargetAngles,
  generateFlickTarget,
  getGrid3x3Cells,
  getLabScenario,
  LAB_EYE_HEIGHT_M,
  LAB_FLOOR_CLEARANCE_M,
  LAB_SCENARIOS,
  minSafePitchDeg,
  mouseCountsToAngles,
  verticalFovDegForAspect,
  worldPositionFromAngles,
} from "../lab";
import {
  BAY_HALF_WIDTH_M,
  CUSTOM_DRILL_TEMPLATES,
  evaluateDrillTargetPosition,
  maxSafePitchForShapeDeg,
  maxSafeYawForRangeDeg,
  minSafePitchForShapeDeg,
  sanitizeDrillSpec,
  spawnTargetForDrill,
} from "../drill-engine";
import { sanitizeAiPlaylist } from "../playlists";
import { parseValorantCrosshair } from "../valorant-crosshair";
import { buildDeterministicSensRound } from "../ai-sens-finder";
import { createSensitivityConfig } from "../player-profile";
import { computeTrialMetrics } from "../metrics";

test("VALORANT FOV conversion and raw count calibration match 0.07 deg/count", () => {
  // At 16:9, horizontal FOV 103° converts to ~70.53° vertical FOV
  const vFov = verticalFovDegForAspect(16 / 9);
  assert.ok(Math.abs(vFov - 70.53) < 0.1, `unexpected vFov: ${vFov}`);

  const delta = mouseCountsToAngles(100, 0, 0.5);
  assert.ok(Math.abs(delta.deltaYawDeg - -3.5) < 1e-6);
  assert.equal(delta.deltaPitchDeg, 0);

  // Full 360° at sens 0.5 = 360 / (0.5 * 0.07) ≈ 10285.7 counts
  const cal = evaluateCalibrationSwipe({
    accumulatedYawDeg: -362,
    rawCountsX: 10342,
    valorantSensitivity: 0.5,
    dpi: 800,
  });
  assert.equal(cal.withinTolerance, true);
  assert.equal(cal.errorDegFrom360, 2);

  // Target world placement and spherical angular error
  const [x, y, z] = worldPositionFromAngles(0, 0, 20);
  assert.ok(Math.abs(x) < 1e-6);
  assert.ok(Math.abs(y) < 1e-6);
  assert.ok(Math.abs(z - -20) < 1e-6);
  assert.ok(Math.abs(angularErrorDeg(179, 0, -179, 0) - 2) < 1e-6);
  assert.ok(angularTargetDiameterDeg(0.3, 35) < angularTargetDiameterDeg(0.3, 7));
});

test("scenario target generator and tracking trajectories are deterministic", () => {
  const flick = getLabScenario("flick_medium_v1")!;
  const a = generateFlickTarget(flick, "seed-123", 4);
  const b = generateFlickTarget(flick, "seed-123", 4);
  assert.deepEqual(a, b);
  assert.ok(a.amplitudeDeg >= flick.minAmplitudeDeg && a.amplitudeDeg <= flick.maxAmplitudeDeg);

  const smooth = getLabScenario("tracking_smooth_med_v1")!;
  assert.deepEqual(
    evaluateTrackingTargetAngles(smooth, 1200, "seed-t", 0),
    evaluateTrackingTargetAngles(smooth, 1200, "seed-t", 0),
  );

  const rev = getLabScenario("tracking_reversal_med_v1")!;
  assert.deepEqual(
    evaluateTrackingTargetAngles(rev, 1800, "seed-r", 1),
    evaluateTrackingTargetAngles(rev, 1800, "seed-r", 1),
  );
});

test("trajectory telemetry builder detects overshoot, corrections, and time-weighted tracking", () => {
  const flick = getLabScenario("flick_medium_v1")!;
  // Start at (0,0), target at (-10, 0) [positive deltaYaw? Wait: targetYaw = -10 so moving right = negative yaw]
  // Overshoot past -10 to -12.5, pause (primary stop), then correct back to -10
  const samples = [
    { tMs: 0, yawDeg: 0, pitchDeg: 0, targetYawDeg: -10, targetPitchDeg: 0, onTarget: false },
    { tMs: 100, yawDeg: -6, pitchDeg: 0, targetYawDeg: -10, targetPitchDeg: 0, onTarget: false },
    { tMs: 200, yawDeg: -12.5, pitchDeg: 0, targetYawDeg: -10, targetPitchDeg: 0, onTarget: false },
    { tMs: 260, yawDeg: -12.5, pitchDeg: 0, targetYawDeg: -10, targetPitchDeg: 0, onTarget: false },
    { tMs: 320, yawDeg: -10.1, pitchDeg: 0, targetYawDeg: -10, targetPitchDeg: 0, onTarget: true },
    { tMs: 380, yawDeg: -10, pitchDeg: 0, targetYawDeg: -10, targetPitchDeg: 0, onTarget: true },
  ];
  const tel = buildTrialTelemetryFromSamples({
    scenario: flick,
    samples,
    durationMs: 380,
    hitConfirmed: true,
    startYawDeg: 0,
    startPitchDeg: 0,
    targetYawDeg: -10,
    targetPitchDeg: 0,
    amplitudeDeg: 10,
  });
  const metrics = computeTrialMetrics("flick", tel);
  assert.equal(metrics.overshoot, true);
  assert.ok((metrics.microCorrectionCount ?? 0) >= 1);
  assert.ok((metrics.pathEfficiency ?? 0) < 1);
  assert.equal(tel.targetRangeM, flick.targetRangeM);
});

test("all scenarios and custom drills keep targets safely above the range floor", () => {
  const floorY = -LAB_EYE_HEIGHT_M;
  for (const scen of LAB_SCENARIOS) {
    const minP = minSafePitchDeg(scen.targetRangeM, scen.targetRadiusM);
    for (let i = 0; i < 30; i += 1) {
      const spawn = generateFlickTarget(scen, "floor-check", i);
      const [, y] = worldPositionFromAngles(spawn.targetYawDeg, spawn.targetPitchDeg, scen.targetRangeM);
      assert.ok(
        y - scen.targetRadiusM >= floorY + LAB_FLOOR_CLEARANCE_M - 0.05,
        `scenario ${scen.id} spawned too low (y=${y}, minP=${minP})`,
      );
    }
  }

  const grid = getLabScenario("gridshot_3x3_v1")!;
  const cells = getGrid3x3Cells(grid);
  assert.equal(cells.length, 9);
  for (const c of cells) {
    const [, y] = worldPositionFromAngles(c.yawDeg, c.pitchDeg, grid.targetRangeM);
    assert.ok(y - grid.targetRadiusM >= floorY + LAB_FLOOR_CLEARANCE_M - 0.05);
  }
});

test("free-form drill engine sanitizes unsafe inputs, spawns all patterns, and animates safely", () => {
  const dangerous = sanitizeDrillSpec({
    id: "AI Wild Drill!!",
    label: "Underground Test",
    mode: "flick",
    spawn: {
      pattern: "random_arc",
      rangeMinM: 35,
      rangeMaxM: 35,
      pitchMinDeg: -40,
      pitchMaxDeg: -20,
    },
    scoring: { targetShape: "head_torso", targetRadiusM: 0.25 },
  });
  const safeMinPitch = minSafePitchForShapeDeg(35, 0.25, "head_torso");
  assert.ok(dangerous.spawn.pitchMinDeg >= safeMinPitch - 0.05);
  assert.equal(dangerous.id, "ai_wild_drill");

  for (const tmpl of CUSTOM_DRILL_TEMPLATES) {
    const spawned = spawnTargetForDrill({
      drill: tmpl,
      seed: "engine-test",
      spawnIndex: 0,
      uid: 1,
      nowMs: 0,
      existing: [],
    });
    const moved = evaluateDrillTargetPosition(tmpl, spawned, 1500);
    const minP = minSafePitchForShapeDeg(spawned.rangeM, spawned.radiusM, tmpl.scoring.targetShape);
    assert.ok(moved.pitchDeg >= minP - 0.05, `${tmpl.id} moved below floor: ${moved.pitchDeg} < ${minP}`);
  }

  const aiPlaylist = sanitizeAiPlaylist({
    title: "AI Custom",
    rationale: "Custom test",
    stages: [
      {
        focusCue: "Hit high ground",
        trials: 14,
        customDrill: {
          label: "AI Ring Orbit",
          mode: "switching",
          spawn: { pattern: "ring", ringCount: 6, ringRadiusDeg: 12, rangeMinM: 20, rangeMaxM: 20 },
          movement: { type: "circular", speedDegPerSec: 8, amplitudeYawDeg: 5 },
          flow: { simultaneousTargets: 3, endCondition: "timed", durationSec: 30 },
          scoring: { targetShape: "capsule", targetHealth: 2, shrinkOnHit: true },
        },
      },
    ],
  });
  assert.ok(aiPlaylist);
  assert.equal(aiPlaylist.stages[0].customDrill?.spawn.pattern, "ring");
  assert.equal(aiPlaylist.stages[0].customDrill?.flow.simultaneousTargets, 3);
  assert.equal(aiPlaylist.stages[0].customDrill?.scoring.targetHealth, 2);
});

test("parseValorantCrosshair parses both user-supplied share codes accurately", () => {
  const cross = parseValorantCrosshair("0;P;h;0;f;0;0l;4;0v;4;0o;0;0a;1;0f;0;1b;0");
  assert.equal(cross.outlineEnabled, false);
  assert.equal(cross.innerEnabled, true);
  assert.equal(cross.innerLength, 4);
  assert.equal(cross.innerLengthV, 4);
  assert.equal(cross.innerOffset, 0);
  assert.equal(cross.innerOpacity, 1);
  assert.equal(cross.outerEnabled, false);

  const dot = parseValorantCrosshair("0;c;1;P;o;0.404;d;1;m;1;0b;0;1t;0;1l;0;1o;0;1a;0;1m;0;1f;0");
  assert.equal(dot.color, "#00ff00");
  assert.equal(dot.centerDotEnabled, true);
  assert.equal(dot.outlineOpacity, 0.404);
  assert.equal(dot.innerEnabled, false);
  assert.equal(dot.outerLength, 0);
});

test("deterministic sens finder proposes a bracketed sensitivity with custom drills", () => {
  const active = createSensitivityConfig({
    id: "cfg-1",
    profileId: "p-1",
    valorantSensitivity: 0.297,
    dpi: 1600,
    source: "manual",
  });
  const plan = buildDeterministicSensRound({
    activeConfig: active,
    candidates: [
      {
        configId: active.id,
        valorantSensitivity: active.valorantSensitivity,
        edpi: active.derived.edpi,
        cmPer360: active.derived.cmPer360,
        totalTrials: 24,
        cells: [],
      },
    ],
  });
  assert.ok(plan.nextSensitivity > 0.05 && plan.nextSensitivity < 3.0);
  assert.notEqual(plan.nextSensitivity, active.valorantSensitivity);
  assert.ok(plan.playlist.stages.length >= 2);
  assert.ok(plan.playlist.stages.every((s) => Boolean(s.customDrill)));
});

test("strafe_reversal and all moving drills stay strictly inside tactical range walls for 60s", () => {
  const wildStrafe = sanitizeDrillSpec({
    id: "strafe_track_regression",
    label: "Wild Strafe Regression",
    mode: "tracking",
    spawn: { pattern: "random_arc", yawMinDeg: -75, yawMaxDeg: 75, rangeMinM: 12, rangeMaxM: 50 },
    movement: { type: "strafe_reversal", speedDegPerSec: 45, amplitudeYawDeg: 35, reversalMinSec: 0.4, reversalMaxSec: 1.2 },
    flow: { durationSec: 60 },
  });
  // Tracking duration is capped per trial so we never log 40s single trials
  assert.ok(wildStrafe.flow.durationSec <= 12);
  assert.ok(wildStrafe.spawn.rangeMaxM <= 36);

  const tgt = spawnTargetForDrill({
    drill: wildStrafe,
    seed: "wall-check",
    spawnIndex: 0,
    uid: 1,
    nowMs: 0,
    existing: [],
  });
  const maxYaw = maxSafeYawForRangeDeg(tgt.rangeM, tgt.radiusM);
  const minP = minSafePitchForShapeDeg(tgt.rangeM, tgt.radiusM, wildStrafe.scoring.targetShape);
  const maxP = maxSafePitchForShapeDeg(tgt.rangeM, tgt.radiusM, wildStrafe.scoring.targetShape);

  // Sample continuously from 0s to 60s (far past the old 25s flip bug!)
  for (let ms = 0; ms <= 60000; ms += 500) {
    const pos = evaluateDrillTargetPosition(wildStrafe, tgt, ms);
    const [x, , z] = worldPositionFromAngles(pos.yawDeg, pos.pitchDeg, tgt.rangeM);
    assert.ok(Math.abs(pos.yawDeg) <= maxYaw + 0.01, `yaw escaped bay at ${ms}ms: ${pos.yawDeg}`);
    assert.ok(pos.pitchDeg >= minP - 0.01 && pos.pitchDeg <= maxP + 0.01, `pitch escaped bay at ${ms}ms: ${pos.pitchDeg}`);
    assert.ok(Math.abs(x) < BAY_HALF_WIDTH_M - 0.5, `clipped side wall at ${ms}ms: x=${x}`);
    assert.ok(z < -2, `went behind camera/back wall at ${ms}ms: z=${z}`);
  }
});
