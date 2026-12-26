import assert from "node:assert/strict";
import test from "node:test";
import {
  angularErrorDeg,
  angularTargetDiameterDeg,
  buildTrialTelemetryFromSamples,
  evaluateCalibrationSwipe,
  evaluateTrackingTargetAngles,
  generateFlickTarget,
  getLabScenario,
  mouseCountsToAngles,
  verticalFovDegForAspect,
  worldPositionFromAngles,
} from "../lab";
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
