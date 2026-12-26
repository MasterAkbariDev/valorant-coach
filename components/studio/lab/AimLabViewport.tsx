"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import {
  angularErrorDeg,
  buildTrialTelemetryFromSamples,
  clampPitchDeg,
  evaluateCalibrationSwipe,
  evaluateTrackingTargetAngles,
  generateFlickTarget,
  mouseCountsToAngles,
  verticalFovDegForAspect,
  worldPositionFromAngles,
  wrapAngleDeg,
  type LabScenarioSpec,
} from "@/lib/sensitivity/lab";
import type { AngularSample, TrialTelemetry } from "@/lib/sensitivity/types";

export interface CompletedLabTrial {
  trialIndex: number;
  telemetry: TrialTelemetry;
}

export interface AimLabViewportProps {
  mode: "calibration" | "scenario";
  scenario: LabScenarioSpec | null;
  seed: string;
  valorantSensitivity: number;
  dpi: number;
  totalTrials: number;
  onTrialComplete: (trial: CompletedLabTrial) => void;
  onBlockComplete: () => void;
}

interface LiveCameraRef {
  yawDeg: number;
  pitchDeg: number;
  rawCountsX: number;
  accumulatedYawDeg: number;
}

interface SceneProps {
  labMode: "calibration" | "scenario";
  scenario: LabScenarioSpec | null;
  seed: string;
  locked: boolean;
  cameraStateRef: React.MutableRefObject<LiveCameraRef>;
  totalTrials: number;
  onTrialComplete: (trial: CompletedLabTrial) => void;
  onBlockComplete: () => void;
  onHudUpdate: (hud: HudSnapshot) => void;
  resetSignal: number;
}

interface HudSnapshot {
  trialIndex: number;
  phase: "idle" | "recenter" | "active" | "done";
  onTarget: boolean;
  lastFeedback: "hit" | "miss" | null;
  yawDeg: number;
  pitchDeg: number;
  rawCountsX: number;
  accumulatedYawDeg: number;
}

function RangeEnvironment({ rangeM }: { rangeM: number }) {
  const safeRange = Math.max(8, rangeM);
  return (
    <group>
      <color attach="background" args={["#0b0e14"]} />
      <ambientLight intensity={0.65} />
      <directionalLight position={[10, 18, 12]} intensity={1.1} />

      {/* Ground grid for depth perception without clutter */}
      <gridHelper args={[120, 48, "#283044", "#181d28"]} position={[0, -1.65, 0]} />

      {/* Horizon & reference vertical markers behind scenario range */}
      <mesh position={[0, 0, -(safeRange + 4)]}>
        <planeGeometry args={[140, 60]} />
        <meshStandardMaterial color="#101520" roughness={0.95} metalness={0.05} />
      </mesh>
      <mesh position={[0, 0, -(safeRange + 3.95)]}>
        <boxGeometry args={[140, 0.05, 0.02]} />
        <meshBasicMaterial color="#2a354d" />
      </mesh>
      {[-30, -15, 0, 15, 30].map((deg) => {
        const [x, y, z] = worldPositionFromAngles(deg, 0, safeRange + 3.8);
        return (
          <mesh key={deg} position={[x, y, z]}>
            <boxGeometry args={[deg === 0 ? 0.08 : 0.04, deg === 0 ? 2.8 : 1.4, 0.02]} />
            <meshBasicMaterial color={deg === 0 ? "#4a5a7a" : "#253046"} />
          </mesh>
        );
      })}
    </group>
  );
}

function CalibrationAndTrialScene({
  labMode,
  scenario,
  seed,
  locked,
  cameraStateRef,
  totalTrials,
  onTrialComplete,
  onBlockComplete,
  onHudUpdate,
  resetSignal,
}: SceneProps) {
  const { size } = useThree();
  const targetMeshRef = useRef<THREE.Mesh>(null);
  const recenterMeshRef = useRef<THREE.Mesh>(null);
  const lastAspectRef = useRef(0);

  const trialIndexRef = useRef(0);
  const phaseRef = useRef<"idle" | "recenter" | "active" | "done">("idle");
  const startTimeRef = useRef(0);
  const startYawRef = useRef(0);
  const startPitchRef = useRef(0);
  const targetYawRef = useRef(0);
  const targetPitchRef = useRef(0);
  const amplitudeRef = useRef(0);
  const samplesRef = useRef<AngularSample[]>([]);
  const lastFeedbackRef = useRef<"hit" | "miss" | null>(null);
  const hudThrottleRef = useRef(0);
  const blockDoneCalledRef = useRef(false);

  // Reset block state when resetSignal or scenario/mode changes
  useEffect(() => {
    trialIndexRef.current = 0;
    phaseRef.current = labMode === "scenario" && scenario ? "recenter" : "idle";
    samplesRef.current = [];
    lastFeedbackRef.current = null;
    blockDoneCalledRef.current = false;
    cameraStateRef.current = {
      yawDeg: 0,
      pitchDeg: 0,
      rawCountsX: 0,
      accumulatedYawDeg: 0,
    };
  }, [labMode, scenario, resetSignal, cameraStateRef]);

  const startActiveTrial = useCallback(() => {
    if (!scenario) return;
    const idx = trialIndexRef.current;
    const now = performance.now();
    startTimeRef.current = now;
    startYawRef.current = cameraStateRef.current.yawDeg;
    startPitchRef.current = cameraStateRef.current.pitchDeg;
    samplesRef.current = [];

    if (scenario.mode === "tracking") {
      const init = evaluateTrackingTargetAngles(scenario, 0, seed, idx);
      targetYawRef.current = init.targetYawDeg;
      targetPitchRef.current = init.targetPitchDeg;
      amplitudeRef.current = scenario.maxAmplitudeDeg;
    } else {
      const spawn = generateFlickTarget(scenario, seed, idx);
      targetYawRef.current = spawn.targetYawDeg;
      targetPitchRef.current = spawn.targetPitchDeg;
      amplitudeRef.current = spawn.amplitudeDeg;
    }

    const initErr = angularErrorDeg(
      cameraStateRef.current.yawDeg,
      cameraStateRef.current.pitchDeg,
      targetYawRef.current,
      targetPitchRef.current,
    );
    const radiusDeg = scenario.targetAngularSizeDeg / 2;
    samplesRef.current.push({
      tMs: 0,
      yawDeg: cameraStateRef.current.yawDeg,
      pitchDeg: cameraStateRef.current.pitchDeg,
      targetYawDeg: targetYawRef.current,
      targetPitchDeg: targetPitchRef.current,
      onTarget: initErr <= radiusDeg,
    });
    phaseRef.current = "active";
  }, [scenario, seed, cameraStateRef]);

  // Handle mouse clicks for flick/micro-adjust trials while pointer locked
  useEffect(() => {
    if (labMode !== "scenario" || !scenario || scenario.mode === "tracking") return;

    function onMouseDown(event: MouseEvent) {
      if (event.button !== 0 || !locked || !scenario) return;
      if (phaseRef.current === "recenter") {
        const distFromCenter = angularErrorDeg(
          cameraStateRef.current.yawDeg,
          cameraStateRef.current.pitchDeg,
          0,
          0,
        );
        if (distFromCenter <= 2.5) {
          startActiveTrial();
        }
        return;
      }
      if (phaseRef.current !== "active") return;

      const now = performance.now();
      const durationMs = now - startTimeRef.current;
      const radiusDeg = scenario.targetAngularSizeDeg / 2;
      const err = angularErrorDeg(
        cameraStateRef.current.yawDeg,
        cameraStateRef.current.pitchDeg,
        targetYawRef.current,
        targetPitchRef.current,
      );
      const hitConfirmed = err <= radiusDeg;
      samplesRef.current.push({
        tMs: durationMs,
        yawDeg: cameraStateRef.current.yawDeg,
        pitchDeg: cameraStateRef.current.pitchDeg,
        targetYawDeg: targetYawRef.current,
        targetPitchDeg: targetPitchRef.current,
        onTarget: hitConfirmed,
      });

      const telemetry = buildTrialTelemetryFromSamples({
        scenario,
        samples: samplesRef.current,
        durationMs,
        hitConfirmed,
        startYawDeg: startYawRef.current,
        startPitchDeg: startPitchRef.current,
        targetYawDeg: targetYawRef.current,
        targetPitchDeg: targetPitchRef.current,
        amplitudeDeg: amplitudeRef.current,
      });

      lastFeedbackRef.current = hitConfirmed ? "hit" : "miss";
      onTrialComplete({ trialIndex: trialIndexRef.current, telemetry });

      const nextIndex = trialIndexRef.current + 1;
      if (nextIndex >= totalTrials) {
        phaseRef.current = "done";
        if (!blockDoneCalledRef.current) {
          blockDoneCalledRef.current = true;
          onBlockComplete();
        }
      } else {
        trialIndexRef.current = nextIndex;
        phaseRef.current = "recenter";
      }
    }

    window.addEventListener("mousedown", onMouseDown);
    return () => window.removeEventListener("mousedown", onMouseDown);
  }, [labMode, scenario, locked, totalTrials, onTrialComplete, onBlockComplete, cameraStateRef, startActiveTrial]);

  useFrame((frameState) => {
    const cam = frameState.camera as THREE.PerspectiveCamera;
    const aspect = size.width / Math.max(1, size.height);
    if (cam.isPerspectiveCamera && Math.abs(aspect - lastAspectRef.current) > 1e-4) {
      lastAspectRef.current = aspect;
      cam.fov = verticalFovDegForAspect(aspect);
      cam.near = 0.05;
      cam.far = 200;
      cam.updateProjectionMatrix();
    }

    const camState = cameraStateRef.current;
    cam.rotation.order = "YXZ";
    cam.rotation.y = (camState.yawDeg * Math.PI) / 180;
    cam.rotation.x = (camState.pitchDeg * Math.PI) / 180;
    cam.rotation.z = 0;

    let onTarget = false;
    if (labMode === "scenario" && scenario) {
      const radiusDeg = scenario.targetAngularSizeDeg / 2;

      if (phaseRef.current === "recenter") {
        const distCenter = angularErrorDeg(camState.yawDeg, camState.pitchDeg, 0, 0);
        if (recenterMeshRef.current) {
          recenterMeshRef.current.visible = true;
          const [rx, ry, rz] = worldPositionFromAngles(0, 0, scenario.targetRangeM);
          recenterMeshRef.current.position.set(rx, ry, rz);
        }
        if (targetMeshRef.current) targetMeshRef.current.visible = false;

        // Auto-start tracking trials once centered; flick trials allow click or brief center hold
        if (scenario.mode === "tracking" && locked && distCenter <= 2.0) {
          startActiveTrial();
        }
      } else if (phaseRef.current === "active") {
        if (recenterMeshRef.current) recenterMeshRef.current.visible = false;

        const now = performance.now();
        const elapsedMs = now - startTimeRef.current;

        if (scenario.mode === "tracking") {
          const nextPos = evaluateTrackingTargetAngles(
            scenario,
            elapsedMs,
            seed,
            trialIndexRef.current,
          );
          targetYawRef.current = nextPos.targetYawDeg;
          targetPitchRef.current = nextPos.targetPitchDeg;
        }

        const err = angularErrorDeg(
          camState.yawDeg,
          camState.pitchDeg,
          targetYawRef.current,
          targetPitchRef.current,
        );
        onTarget = err <= radiusDeg;

        // Record every frame while active
        if (locked) {
          samplesRef.current.push({
            tMs: elapsedMs,
            yawDeg: camState.yawDeg,
            pitchDeg: camState.pitchDeg,
            targetYawDeg: targetYawRef.current,
            targetPitchDeg: targetPitchRef.current,
            onTarget,
          });
        }

        if (targetMeshRef.current) {
          targetMeshRef.current.visible = true;
          const [tx, ty, tz] = worldPositionFromAngles(
            targetYawRef.current,
            targetPitchRef.current,
            scenario.targetRangeM,
          );
          targetMeshRef.current.position.set(tx, ty, tz);
        }

        // Complete tracking trial when duration elapses
        if (scenario.mode === "tracking" && elapsedMs >= scenario.trackingDurationMs) {
          const telemetry = buildTrialTelemetryFromSamples({
            scenario,
            samples: samplesRef.current,
            durationMs: elapsedMs,
            hitConfirmed: samplesRef.current.some((s) => s.onTarget),
            startYawDeg: startYawRef.current,
            startPitchDeg: startPitchRef.current,
            targetYawDeg: targetYawRef.current,
            targetPitchDeg: targetPitchRef.current,
            amplitudeDeg: amplitudeRef.current,
          });
          onTrialComplete({ trialIndex: trialIndexRef.current, telemetry });

          const nextIndex = trialIndexRef.current + 1;
          if (nextIndex >= totalTrials) {
            phaseRef.current = "done";
            if (!blockDoneCalledRef.current) {
              blockDoneCalledRef.current = true;
              onBlockComplete();
            }
          } else {
            trialIndexRef.current = nextIndex;
            phaseRef.current = "recenter";
          }
        }
      } else {
        if (targetMeshRef.current) targetMeshRef.current.visible = false;
        if (recenterMeshRef.current) recenterMeshRef.current.visible = false;
      }
    }

    const nowMs = performance.now();
    if (nowMs - hudThrottleRef.current > 40) {
      hudThrottleRef.current = nowMs;
      onHudUpdate({
        trialIndex: trialIndexRef.current,
        phase: phaseRef.current,
        onTarget,
        lastFeedback: lastFeedbackRef.current,
        yawDeg: wrapAngleDeg(camState.yawDeg),
        pitchDeg: camState.pitchDeg,
        rawCountsX: camState.rawCountsX,
        accumulatedYawDeg: camState.accumulatedYawDeg,
      });
    }
  });

  const rangeM = scenario?.targetRangeM ?? 16;
  const targetRadiusM = scenario?.targetRadiusM ?? 0.25;

  return (
    <>
      <RangeEnvironment rangeM={rangeM} />

      {/* Center recenter orb */}
      <mesh ref={recenterMeshRef} visible={false}>
        <sphereGeometry args={[Math.max(0.14, targetRadiusM * 0.6), 24, 24]} />
        <meshStandardMaterial color="#e8b84a" emissive="#e8b84a" emissiveIntensity={0.45} />
      </mesh>

      {/* Primary scenario target */}
      <mesh ref={targetMeshRef} visible={false}>
        <sphereGeometry args={[targetRadiusM, 32, 32]} />
        <meshStandardMaterial
          color="#ff4655"
          emissive="#ff4655"
          emissiveIntensity={0.3}
          roughness={0.35}
        />
      </mesh>
    </>
  );
}

export default function AimLabViewport({
  mode,
  scenario,
  seed,
  valorantSensitivity,
  dpi,
  totalTrials,
  onTrialComplete,
  onBlockComplete,
}: AimLabViewportProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const cameraStateRef = useRef<LiveCameraRef>({
    yawDeg: 0,
    pitchDeg: 0,
    rawCountsX: 0,
    accumulatedYawDeg: 0,
  });
  const [locked, setLocked] = useState(false);
  const [resetSignal, setResetSignal] = useState(0);
  const [hud, setHud] = useState<HudSnapshot>({
    trialIndex: 0,
    phase: mode === "scenario" ? "recenter" : "idle",
    onTarget: false,
    lastFeedback: null,
    yawDeg: 0,
    pitchDeg: 0,
    rawCountsX: 0,
    accumulatedYawDeg: 0,
  });

  useEffect(() => {
    function onPointerLockChange() {
      setLocked(document.pointerLockElement === containerRef.current);
    }
    function onMouseMove(event: MouseEvent) {
      if (document.pointerLockElement !== containerRef.current) return;
      const { deltaYawDeg, deltaPitchDeg } = mouseCountsToAngles(
        event.movementX,
        event.movementY,
        valorantSensitivity,
      );
      const state = cameraStateRef.current;
      state.yawDeg = wrapAngleDeg(state.yawDeg + deltaYawDeg);
      state.pitchDeg = clampPitchDeg(state.pitchDeg + deltaPitchDeg);
      state.rawCountsX += event.movementX;
      state.accumulatedYawDeg += deltaYawDeg;
    }

    document.addEventListener("pointerlockchange", onPointerLockChange);
    document.addEventListener("mousemove", onMouseMove);
    return () => {
      document.removeEventListener("pointerlockchange", onPointerLockChange);
      document.removeEventListener("mousemove", onMouseMove);
    };
  }, [valorantSensitivity]);

  const requestLock = useCallback(() => {
    containerRef.current?.requestPointerLock?.();
  }, []);

  const calibration = evaluateCalibrationSwipe({
    accumulatedYawDeg: hud.accumulatedYawDeg,
    rawCountsX: hud.rawCountsX,
    valorantSensitivity,
    dpi,
  });

  return (
    <div className="space-y-3">
      <div
        ref={containerRef}
        onClick={() => {
          if (!locked && hud.phase !== "done") requestLock();
        }}
        className="relative h-[460px] w-full overflow-hidden rounded-2xl border border-[var(--line)] bg-[#0b0e14] select-none cursor-crosshair"
        role="application"
        aria-label="Calibrated 3D Aim Laboratory viewport"
      >
        <Canvas dpr={[1, 2]} camera={{ position: [0, 0, 0], near: 0.05, far: 200 }}>
          <CalibrationAndTrialScene
            labMode={mode}
            scenario={scenario}
            seed={seed}
            locked={locked}
            cameraStateRef={cameraStateRef}
            totalTrials={totalTrials}
            onTrialComplete={onTrialComplete}
            onBlockComplete={onBlockComplete}
            onHudUpdate={setHud}
            resetSignal={resetSignal}
          />
        </Canvas>

        {/* Precision center crosshair */}
        <div className="pointer-events-none absolute inset-0 grid place-items-center">
          <div className="relative h-4 w-4">
            <span
              className={`absolute left-1/2 top-1/2 h-1.5 w-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full ${
                hud.onTarget ? "bg-[var(--good)]" : "bg-white"
              }`}
            />
            <span className="absolute left-0 top-1/2 h-px w-1 -translate-y-1/2 bg-white/80" />
            <span className="absolute right-0 top-1/2 h-px w-1 -translate-y-1/2 bg-white/80" />
            <span className="absolute left-1/2 top-0 h-1 w-px -translate-x-1/2 bg-white/80" />
            <span className="absolute bottom-0 left-1/2 h-1 w-px -translate-x-1/2 bg-white/80" />
          </div>
        </div>

        {/* Minimal HUD */}
        <div className="pointer-events-none absolute left-4 top-4 flex flex-wrap gap-2 text-xs">
          {mode === "scenario" && scenario ? (
            <>
              <span className="rounded-lg border border-white/10 bg-black/55 px-2.5 py-1 tabular-nums">
                Trial {Math.min(hud.trialIndex + 1, totalTrials)} / {totalTrials}
              </span>
              <span className="rounded-lg border border-white/10 bg-black/55 px-2.5 py-1">
                {hud.phase === "recenter"
                  ? scenario.mode === "tracking"
                    ? "Center on gold orb to begin"
                    : "Center on gold orb & click"
                  : hud.phase === "active"
                    ? scenario.mode === "tracking"
                      ? "Track target"
                      : "Click target"
                    : "Block complete"}
              </span>
              {hud.lastFeedback && (
                <span
                  className={`rounded-lg px-2.5 py-1 font-semibold uppercase ${
                    hud.lastFeedback === "hit"
                      ? "bg-[var(--good)]/20 text-[var(--good)]"
                      : "bg-[var(--bad)]/20 text-[var(--bad)]"
                  }`}
                >
                  {hud.lastFeedback}
                </span>
              )}
            </>
          ) : (
            <span className="rounded-lg border border-white/10 bg-black/55 px-2.5 py-1 tabular-nums">
              Turn: {calibration.measuredTurnDeg}° / 360° ({calibration.measuredCounts} /{" "}
              {calibration.expectedCountsFor360} counts)
            </span>
          )}
        </div>

        <div className="pointer-events-none absolute right-4 top-4 text-xs">
          <span className="rounded-lg border border-white/10 bg-black/55 px-2.5 py-1 tabular-nums text-[var(--muted)]">
            {valorantSensitivity} sens · 0.07°/cnt · ESC to unlock
          </span>
        </div>

        {!locked && hud.phase !== "done" && (
          <div className="absolute inset-0 grid place-items-center bg-black/50 backdrop-blur-[2px]">
            <div className="rounded-2xl border border-[var(--line)] bg-[#0f131b]/95 px-6 py-5 text-center space-y-2 max-w-sm">
              <p className="display text-lg font-semibold">
                {mode === "calibration" ? "Click to start 360° calibration" : "Click to lock pointer & aim"}
              </p>
              <p className="text-xs text-[var(--muted)]">
                Uses raw Pointer Lock deltas calibrated to VALORANT&apos;s exact 0.07 deg/count yaw and 103° horizontal FOV. Press ESC anytime to release the cursor.
              </p>
            </div>
          </div>
        )}
      </div>

      {mode === "calibration" && (
        <div className="glass rounded-xl p-4 flex flex-wrap items-center justify-between gap-4 text-sm">
          <div className="space-y-0.5">
            <p className="font-semibold">
              Physical 360° check:{" "}
              <span
                className={
                  calibration.measuredTurnDeg < 20
                    ? "text-[var(--muted)]"
                    : calibration.withinTolerance
                      ? "text-[var(--good)]"
                      : "text-[var(--warn)]"
                }
              >
                {calibration.measuredTurnDeg < 20
                  ? "Move mouse horizontally for one full 360° turn"
                  : calibration.withinTolerance
                    ? `Aligned (${calibration.errorDegFrom360 > 0 ? "+" : ""}${calibration.errorDegFrom360}°)`
                    : `Offset ${calibration.errorDegFrom360 > 0 ? "+" : ""}${calibration.errorDegFrom360}°`}
              </span>
            </p>
            <p className="text-xs text-[var(--muted)] tabular-nums">
              Expected {calibration.expectedCountsFor360} raw counts at {valorantSensitivity} sens ({dpi} DPI). Check that Windows Enhance Pointer Precision is disabled.
            </p>
          </div>
          <button
            type="button"
            className="nav-pill text-xs"
            onClick={() => {
              cameraStateRef.current = {
                yawDeg: 0,
                pitchDeg: 0,
                rawCountsX: 0,
                accumulatedYawDeg: 0,
              };
              setResetSignal((n) => n + 1);
            }}
          >
            Reset turn counter
          </button>
        </div>
      )}
    </div>
  );
}
