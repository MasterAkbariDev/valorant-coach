"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import {
  drillSpecFromScenario,
  evaluateDrillTargetPosition,
  scenarioFromDrillSpec,
  spawnTargetForDrill,
  type DrillSpec,
  type SpawnedTargetState,
  type TargetShape,
} from "@/lib/sensitivity/drill-engine";
import {
  angularErrorDeg,
  buildTrialTelemetryFromSamples,
  clampPitchDeg,
  evaluateCalibrationSwipe,
  mouseCountsToAngles,
  verticalFovDegForAspect,
  worldPositionFromAngles,
  wrapAngleDeg,
  type LabScenarioSpec,
} from "@/lib/sensitivity/lab";
import {
  DEFAULT_LAB_AUDIO,
  playCompleteCue,
  playHitSound,
  playMissSound,
  playRecenterCue,
  playStartCue,
  type LabAudioSettings,
} from "@/lib/sensitivity/lab-audio";
import {
  CROSSHAIR_PRESETS,
  parseValorantCrosshair,
  type ValorantCrosshairSpec,
} from "@/lib/sensitivity/valorant-crosshair";
import type { AngularSample, TrialTelemetry } from "@/lib/sensitivity/types";
import {
  CustomButton,
  CustomInput,
  CustomSegmented,
  CustomSlider,
  CustomSwitch,
} from "@/components/studio/ui";

export interface CompletedLabTrial {
  trialIndex: number;
  telemetry: TrialTelemetry;
}

export interface AimLabViewportProps {
  mode: "calibration" | "scenario";
  scenario: LabScenarioSpec | null;
  drill?: DrillSpec | null;
  seed: string;
  valorantSensitivity: number;
  dpi: number;
  totalTrials: number;
  autoMaximize?: boolean;
  onTrialComplete: (trial: CompletedLabTrial) => void;
  onBlockComplete: () => void;
  onExit?: () => void;
}

interface LiveCameraRef {
  yawDeg: number;
  pitchDeg: number;
  rawCountsX: number;
  accumulatedYawDeg: number;
}

interface HudSnapshot {
  trialIndex: number;
  hits: number;
  misses: number;
  elapsedSec: number;
  timerRemainingSec: number | null;
  phase: "idle" | "recenter" | "active" | "done";
  onTarget: boolean;
  lastFeedback: "hit" | "miss" | null;
  feedbackId: number;
  yawDeg: number;
  pitchDeg: number;
  rawCountsX: number;
  accumulatedYawDeg: number;
}

const EYE_HEIGHT_M = 1.65;

const TARGET_COLOR_OPTIONS = [
  { value: "", label: "Drill default" },
  { value: "#ff4655", label: "Crimson" },
  { value: "#2ee6c8", label: "Cyan" },
  { value: "#e8c15a", label: "Amber" },
  { value: "#3dd68c", label: "Green" },
];

function createFloorTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 1024;
  canvas.height = 1024;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#2b303a";
  ctx.fillRect(0, 0, 1024, 1024);
  for (let i = 0; i < 6000; i += 1) {
    const x = Math.random() * 1024;
    const y = Math.random() * 1024;
    const alpha = Math.random() * 0.04;
    ctx.fillStyle = Math.random() > 0.5 ? `rgba(255,255,255,${alpha})` : `rgba(0,0,0,${alpha})`;
    ctx.fillRect(x, y, 2, 2);
  }
  ctx.strokeStyle = "rgba(15, 18, 24, 0.5)";
  ctx.lineWidth = 3;
  for (let i = 0; i <= 1024; i += 128) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i, 1024);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, i);
    ctx.lineTo(1024, i);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(4, 10);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createRibbedWallTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#242933";
  ctx.fillRect(0, 0, 512, 512);
  for (let x = 0; x < 512; x += 24) {
    ctx.fillStyle = "#1b2029";
    ctx.fillRect(x, 0, 8, 512);
    ctx.fillStyle = "#303644";
    ctx.fillRect(x + 8, 0, 4, 512);
  }
  ctx.fillStyle = "#181c24";
  ctx.fillRect(0, 340, 512, 20);
  ctx.fillStyle = "#383f4d";
  ctx.fillRect(0, 360, 512, 152);
  ctx.strokeStyle = "rgba(12,15,20,0.4)";
  ctx.lineWidth = 3;
  for (let x = 0; x <= 512; x += 128) {
    ctx.beginPath();
    ctx.moveTo(x, 360);
    ctx.lineTo(x, 512);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.repeat.set(6, 1);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createBackstopTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 2048;
  canvas.height = 512;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#212630";
  ctx.fillRect(0, 0, 2048, 512);
  ctx.strokeStyle = "rgba(255,255,255,0.04)";
  ctx.lineWidth = 2;
  for (let x = 0; x <= 2048; x += 128) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, 512);
    ctx.stroke();
  }
  const midY = 290;
  ctx.strokeStyle = "rgba(235, 240, 250, 0.45)";
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(160, midY);
  ctx.lineTo(1888, midY);
  ctx.stroke();
  ctx.fillStyle = "rgba(235, 240, 250, 0.85)";
  ctx.font = "600 32px system-ui, sans-serif";
  ctx.textAlign = "center";
  for (const deg of [-30, -15, 0, 15, 30]) {
    const px = 1024 + (deg / 40) * 820;
    ctx.strokeStyle = deg === 0 ? "rgba(255,70,85,0.85)" : "rgba(235,240,250,0.5)";
    ctx.lineWidth = deg === 0 ? 4 : 3;
    ctx.beginPath();
    ctx.moveTo(px, midY - 26);
    ctx.lineTo(px, midY + 26);
    ctx.stroke();
    ctx.fillText(deg > 0 ? `+${deg}°` : `${deg}°`, px, midY - 40);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createDistanceStripeTexture(label: string): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext("2d")!;
  ctx.clearRect(0, 0, 512, 128);
  ctx.fillStyle = "rgba(240, 244, 250, 0.55)";
  ctx.fillRect(0, 16, 512, 10);
  ctx.font = "700 68px system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.fillStyle = "rgba(240, 244, 250, 0.72)";
  ctx.fillText(label, 256, 102);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function TacticalRangeBay() {
  const floorTex = useMemo(() => createFloorTexture(), []);
  const wallTex = useMemo(() => createRibbedWallTexture(), []);
  const backstopTex = useMemo(() => createBackstopTexture(), []);
  const stripe7 = useMemo(() => createDistanceStripeTexture("7m"), []);
  const stripe16 = useMemo(() => createDistanceStripeTexture("16m"), []);
  const stripe25 = useMemo(() => createDistanceStripeTexture("25m"), []);
  const stripe35 = useMemo(() => createDistanceStripeTexture("35m"), []);

  useEffect(() => {
    return () => {
      floorTex.dispose();
      wallTex.dispose();
      backstopTex.dispose();
      stripe7.dispose();
      stripe16.dispose();
      stripe25.dispose();
      stripe35.dispose();
    };
  }, [floorTex, wallTex, backstopTex, stripe7, stripe16, stripe25, stripe35]);

  const bayHalfW = 18;
  const bayDepth = 46;
  const ceilingY = 5.4;
  const floorY = -EYE_HEIGHT_M;

  return (
    <group>
      <color attach="background" args={["#151921"]} />
      <fog attach="fog" args={["#151921", 30, 72]} />
      <hemisphereLight args={["#dfe8ff", "#2a2e38", 1.15]} />
      <directionalLight position={[6, 14, 10]} intensity={0.95} color="#f5efe6" />
      <pointLight position={[0, 3.8, -8]} intensity={24} distance={24} color="#fff5e4" />
      <pointLight position={[0, 3.8, -22]} intensity={28} distance={26} color="#eef3ff" />
      <pointLight position={[0, 3.8, -36]} intensity={28} distance={26} color="#fff5e4" />

      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, floorY, -bayDepth / 2 + 4]}>
        <planeGeometry args={[bayHalfW * 2, bayDepth]} />
        <meshStandardMaterial map={floorTex} roughness={0.88} metalness={0.08} />
      </mesh>
      {[-9, 9].map((x) => (
        <mesh key={x} rotation={[-Math.PI / 2, 0, 0]} position={[x, floorY + 0.006, -bayDepth / 2 + 4]}>
          <planeGeometry args={[0.14, bayDepth - 4]} />
          <meshBasicMaterial color="#e6ebf5" transparent opacity={0.22} />
        </mesh>
      ))}
      {[
        { z: -7, tex: stripe7 },
        { z: -16, tex: stripe16 },
        { z: -25, tex: stripe25 },
        { z: -35, tex: stripe35 },
      ].map(({ z, tex }) => (
        <mesh key={z} rotation={[-Math.PI / 2, 0, 0]} position={[0, floorY + 0.01, z]}>
          <planeGeometry args={[12, 3]} />
          <meshBasicMaterial map={tex} transparent depthWrite={false} />
        </mesh>
      ))}
      <mesh rotation={[0, Math.PI / 2, 0]} position={[-bayHalfW, floorY + (ceilingY - floorY) / 2, -bayDepth / 2 + 4]}>
        <planeGeometry args={[bayDepth, ceilingY - floorY]} />
        <meshStandardMaterial map={wallTex} roughness={0.78} metalness={0.25} />
      </mesh>
      <mesh rotation={[0, -Math.PI / 2, 0]} position={[bayHalfW, floorY + (ceilingY - floorY) / 2, -bayDepth / 2 + 4]}>
        <planeGeometry args={[bayDepth, ceilingY - floorY]} />
        <meshStandardMaterial map={wallTex} roughness={0.78} metalness={0.25} />
      </mesh>
      {[-4, -11, -18, -25, -32, -39].map((z) => (
        <group key={z}>
          <mesh position={[-bayHalfW + 0.25, floorY + (ceilingY - floorY) / 2, z]}>
            <boxGeometry args={[0.5, ceilingY - floorY, 0.55]} />
            <meshStandardMaterial color="#171b24" roughness={0.65} metalness={0.45} />
          </mesh>
          <mesh position={[bayHalfW - 0.25, floorY + (ceilingY - floorY) / 2, z]}>
            <boxGeometry args={[0.5, ceilingY - floorY, 0.55]} />
            <meshStandardMaterial color="#171b24" roughness={0.65} metalness={0.45} />
          </mesh>
          <mesh position={[0, ceilingY - 0.15, z]}>
            <boxGeometry args={[bayHalfW * 2, 0.35, 0.55]} />
            <meshStandardMaterial color="#151921" roughness={0.7} metalness={0.4} />
          </mesh>
        </group>
      ))}
      <mesh rotation={[Math.PI / 2, 0, 0]} position={[0, ceilingY, -bayDepth / 2 + 4]}>
        <planeGeometry args={[bayHalfW * 2, bayDepth]} />
        <meshStandardMaterial color="#1f242e" roughness={0.95} metalness={0.1} />
      </mesh>
      {[-8, -18, -28, -36].map((z) => (
        <mesh key={z} position={[0, ceilingY - 0.04, z]}>
          <boxGeometry args={[4.6, 0.06, 1.4]} />
          <meshBasicMaterial color="#f5efe4" />
        </mesh>
      ))}
      <mesh position={[0, 1.2, -41.5]}>
        <planeGeometry args={[bayHalfW * 2, 10]} />
        <meshStandardMaterial map={backstopTex} roughness={0.9} metalness={0.08} />
      </mesh>
      <mesh rotation={[0, Math.PI, 0]} position={[0, 1.2, 4]}>
        <planeGeometry args={[bayHalfW * 2, 10]} />
        <meshStandardMaterial color="#1c212b" roughness={0.92} metalness={0.08} />
      </mesh>
    </group>
  );
}

/** Accurate CSS renderer for VALORANT share-code crosshairs. */
export function ValorantCrosshairOverlay({
  spec,
  onTarget,
}: {
  spec: ValorantCrosshairSpec;
  onTarget: boolean;
}) {
  const color = onTarget ? "#3dd68c" : spec.color;
  const outlineShadow = spec.outlineEnabled
    ? `0 0 0 ${spec.outlineThickness}px rgba(0,0,0,${spec.outlineOpacity})`
    : "none";

  const drawBar = (
    enabled: boolean,
    lenH: number,
    lenV: number,
    thickness: number,
    offset: number,
    opacity: number,
  ) => {
    if (!enabled || opacity <= 0 || thickness <= 0) return null;
    return (
      <>
        {lenH > 0 && (
          <>
            <span
              className="absolute top-1/2 -translate-y-1/2"
              style={{
                right: offset,
                width: lenH,
                height: thickness,
                backgroundColor: color,
                opacity,
                boxShadow: outlineShadow,
              }}
            />
            <span
              className="absolute top-1/2 -translate-y-1/2"
              style={{
                left: offset,
                width: lenH,
                height: thickness,
                backgroundColor: color,
                opacity,
                boxShadow: outlineShadow,
              }}
            />
          </>
        )}
        {lenV > 0 && (
          <>
            <span
              className="absolute left-1/2 -translate-x-1/2"
              style={{
                bottom: offset,
                height: lenV,
                width: thickness,
                backgroundColor: color,
                opacity,
                boxShadow: outlineShadow,
              }}
            />
            <span
              className="absolute left-1/2 -translate-x-1/2"
              style={{
                top: offset,
                height: lenV,
                width: thickness,
                backgroundColor: color,
                opacity,
                boxShadow: outlineShadow,
              }}
            />
          </>
        )}
      </>
    );
  };

  return (
    <div className="relative h-0 w-0">
      {drawBar(
        spec.outerEnabled,
        spec.outerLength,
        spec.outerLengthV,
        spec.outerThickness,
        spec.outerOffset,
        spec.outerOpacity,
      )}
      {drawBar(
        spec.innerEnabled,
        spec.innerLength,
        spec.innerLengthV,
        spec.innerThickness,
        spec.innerOffset,
        spec.innerOpacity,
      )}
      {spec.centerDotEnabled && spec.centerDotOpacity > 0 && (
        <span
          className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2"
          style={{
            width: spec.centerDotSize,
            height: spec.centerDotSize,
            backgroundColor: color,
            opacity: spec.centerDotOpacity,
            boxShadow: outlineShadow,
          }}
        />
      )}
    </div>
  );
}

/** Builds a target mesh + optional pedestal with crisp geometry matching `TargetShape`. */
function TargetShapeMesh({
  shape,
  radiusM,
  color,
  emissiveIntensity,
  uid,
}: {
  shape: TargetShape;
  radiusM: number;
  color: string;
  emissiveIntensity: number;
  uid: number;
}) {
  if (shape === "head_torso") {
    return (
      <group>
        {/* Shootable Head */}
        <mesh userData={{ targetUid: uid, isHead: true }}>
          <sphereGeometry args={[radiusM, 28, 28]} />
          <meshStandardMaterial
            color={color}
            emissive={color}
            emissiveIntensity={emissiveIntensity}
            roughness={0.25}
            metalness={0.12}
          />
        </mesh>
        {/* Subtle dark neck + torso silhouette for realistic head-level reference */}
        <mesh position={[0, -radiusM * 2.15, 0]}>
          <boxGeometry args={[radiusM * 2.3, radiusM * 2.9, radiusM * 1.1]} />
          <meshStandardMaterial color="#1f2532" roughness={0.75} metalness={0.25} />
        </mesh>
        <mesh position={[0, -radiusM * 1.05, 0]}>
          <cylinderGeometry args={[radiusM * 0.42, radiusM * 0.5, radiusM * 0.85, 16]} />
          <meshStandardMaterial color="#1b202b" roughness={0.8} metalness={0.2} />
        </mesh>
      </group>
    );
  }

  if (shape === "capsule") {
    return (
      <mesh userData={{ targetUid: uid }}>
        <capsuleGeometry args={[radiusM * 0.72, radiusM * 1.6, 12, 24]} />
        <meshStandardMaterial
          color={color}
          emissive={color}
          emissiveIntensity={emissiveIntensity}
          roughness={0.28}
          metalness={0.12}
        />
      </mesh>
    );
  }

  if (shape === "cylinder") {
    return (
      <mesh userData={{ targetUid: uid }}>
        <cylinderGeometry args={[radiusM * 0.75, radiusM * 0.75, radiusM * 2.6, 24]} />
        <meshStandardMaterial
          color={color}
          emissive={color}
          emissiveIntensity={emissiveIntensity}
          roughness={0.3}
          metalness={0.15}
        />
      </mesh>
    );
  }

  if (shape === "box") {
    return (
      <mesh userData={{ targetUid: uid }}>
        <boxGeometry args={[radiusM * 1.75, radiusM * 1.75, radiusM * 1.75]} />
        <meshStandardMaterial
          color={color}
          emissive={color}
          emissiveIntensity={emissiveIntensity}
          roughness={0.28}
          metalness={0.15}
        />
      </mesh>
    );
  }

  return (
    <mesh userData={{ targetUid: uid }}>
      <sphereGeometry args={[radiusM, 32, 32]} />
      <meshStandardMaterial
        color={color}
        emissive={color}
        emissiveIntensity={emissiveIntensity}
        roughness={0.28}
        metalness={0.12}
      />
    </mesh>
  );
}

const MAX_RENDER_SLOTS = 12;

function DynamicDrillScene({
  labMode,
  drill,
  scenarioForTelemetry,
  seed,
  locked,
  paused,
  targetStyleOverride,
  targetColorOverride,
  audioSettings,
  cameraStateRef,
  totalTrials,
  onTrialComplete,
  onBlockComplete,
  onHudUpdate,
  resetSignal,
}: {
  labMode: "calibration" | "scenario";
  drill: DrillSpec | null;
  scenarioForTelemetry: LabScenarioSpec | null;
  seed: string;
  locked: boolean;
  paused: boolean;
  targetStyleOverride: "auto" | "pedestal" | "orb";
  targetColorOverride: string;
  audioSettings: LabAudioSettings;
  cameraStateRef: React.MutableRefObject<LiveCameraRef>;
  totalTrials: number;
  onTrialComplete: (trial: CompletedLabTrial) => void;
  onBlockComplete: () => void;
  onHudUpdate: (hud: HudSnapshot) => void;
  resetSignal: number;
}) {
  const { size } = useThree();
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const raycasterRef = useRef(new THREE.Raycaster());
  const centerNdcRef = useRef(new THREE.Vector2(0, 0));
  const recenterMeshRef = useRef<THREE.Mesh>(null);
  const slotRefs = useRef<Array<THREE.Group | null>>(Array(MAX_RENDER_SLOTS).fill(null));
  const standRefs = useRef<Array<THREE.Mesh | null>>(Array(MAX_RENDER_SLOTS).fill(null));
  const lastAspectRef = useRef(0);

  const mouseDownRef = useRef(false);
  const activeTargetsRef = useRef<SpawnedTargetState[]>([]);
  const nextUidRef = useRef(1);
  const spawnCounterRef = useRef(0);
  const trialsRecordedRef = useRef(0);
  const hitsRef = useRef(0);
  const missesRef = useRef(0);
  const activeElapsedMsRef = useRef(0);
  const trialElapsedMsRef = useRef(0);
  const lastFrameNowRef = useRef(0);
  const phaseRef = useRef<"idle" | "recenter" | "active" | "done">("idle");
  const startYawRef = useRef(0);
  const startPitchRef = useRef(0);
  const samplesRef = useRef<AngularSample[]>([]);
  const lastFeedbackRef = useRef<"hit" | "miss" | null>(null);
  const lastMissAudioMsRef = useRef(0);
  const feedbackIdRef = useRef(0);
  const hudThrottleRef = useRef(0);
  const blockDoneCalledRef = useRef(false);
  const [renderTargets, setRenderTargets] = useState<SpawnedTargetState[]>([]);

  const isTrackingMode = Boolean(
    drill && (drill.mode === "tracking" || drill.scoring.interaction !== "click"),
  );
  const resolvedColor = targetColorOverride || drill?.scoring.targetColor || "#ff4655";
  const effectiveStandStyle =
    targetStyleOverride !== "auto"
      ? targetStyleOverride
      : drill?.scoring.standStyle === "auto"
        ? drill?.flow.simultaneousTargets === 1 &&
          drill?.scoring.targetShape === "sphere" &&
          drill?.spawn.pattern === "random_arc" &&
          !isTrackingMode
          ? "pedestal"
          : "none"
        : drill?.scoring.standStyle ?? "none";

  const needsSyncRef = useRef(false);

  const refillTargets = useCallback(
    (nowMs: number) => {
      if (!drill) return;
      const needed = drill.flow.simultaneousTargets - activeTargetsRef.current.length;
      if (needed > 0) {
        for (let i = 0; i < needed; i += 1) {
          const next = spawnTargetForDrill({
            drill,
            seed,
            spawnIndex: spawnCounterRef.current,
            uid: nextUidRef.current,
            nowMs,
            existing: activeTargetsRef.current,
          });
          spawnCounterRef.current += 1;
          nextUidRef.current += 1;
          activeTargetsRef.current.push(next);
        }
      }
      needsSyncRef.current = true;
    },
    [drill, seed],
  );

  const finishBlock = useCallback(() => {
    phaseRef.current = "done";
    activeTargetsRef.current = [];
    setRenderTargets([]);
    playCompleteCue(audioSettings);
    if (!blockDoneCalledRef.current) {
      blockDoneCalledRef.current = true;
      onBlockComplete();
    }
  }, [audioSettings, onBlockComplete]);

  const startActivePhase = useCallback(() => {
    if (!drill) return;
    startYawRef.current = cameraStateRef.current.yawDeg;
    startPitchRef.current = cameraStateRef.current.pitchDeg;
    trialElapsedMsRef.current = 0;
    samplesRef.current = [];
    activeTargetsRef.current = [];
    refillTargets(activeElapsedMsRef.current);
    phaseRef.current = "active";
  }, [drill, cameraStateRef, refillTargets]);

  useEffect(() => {
    activeTargetsRef.current = [];
    needsSyncRef.current = true;
    nextUidRef.current = 1;
    spawnCounterRef.current = 0;
    trialsRecordedRef.current = 0;
    hitsRef.current = 0;
    missesRef.current = 0;
    activeElapsedMsRef.current = 0;
    trialElapsedMsRef.current = 0;
    lastFrameNowRef.current = performance.now();
    samplesRef.current = [];
    lastFeedbackRef.current = null;
    feedbackIdRef.current = 0;
    blockDoneCalledRef.current = false;
    cameraStateRef.current = {
      yawDeg: 0,
      pitchDeg: 0,
      rawCountsX: 0,
      accumulatedYawDeg: 0,
    };

    if (labMode === "scenario" && drill) {
      if (drill.flow.requireRecenter) {
        phaseRef.current = "recenter";
      } else {
        startActivePhase();
      }
    } else {
      phaseRef.current = "idle";
    }
  }, [labMode, drill, resetSignal, cameraStateRef, startActivePhase]);

  // Exact Three.js raycast check from screen center (0, 0) against active target meshes
  const raycastCenterHit = useCallback((): SpawnedTargetState | null => {
    const cam = cameraRef.current;
    if (!cam) return null;
    cam.updateMatrixWorld();
    raycasterRef.current.setFromCamera(centerNdcRef.current, cam);

    const hitObjects: THREE.Object3D[] = [];
    for (let i = 0; i < MAX_RENDER_SLOTS; i += 1) {
      const grp = slotRefs.current[i];
      if (grp && grp.visible) {
        grp.updateMatrixWorld(true);
        hitObjects.push(grp);
      }
    }
    if (!hitObjects.length) return null;

    const hits = raycasterRef.current.intersectObjects(hitObjects, true);
    for (const h of hits) {
      const uid = h.object.userData?.targetUid;
      if (typeof uid === "number") {
        return activeTargetsRef.current.find((t) => t.uid === uid) ?? null;
      }
    }
    return null;
  }, []);

  const recordClickOutcome = useCallback(
    (hitTarget: SpawnedTargetState | null, expired: boolean) => {
      if (!drill || !scenarioForTelemetry) return;
      const targetForMetrics = hitTarget ?? activeTargetsRef.current[0];
      const hitConfirmed = Boolean(hitTarget) && !expired;

      if (hitConfirmed) {
        hitsRef.current += 1;
        playHitSound(audioSettings);
      } else {
        missesRef.current += 1;
        const nowAudio = performance.now();
        if (nowAudio - lastMissAudioMsRef.current >= 180) {
          lastMissAudioMsRef.current = nowAudio;
          playMissSound(audioSettings);
        }
      }

      if (targetForMetrics) {
        samplesRef.current.push({
          tMs: trialElapsedMsRef.current,
          yawDeg: cameraStateRef.current.yawDeg,
          pitchDeg: cameraStateRef.current.pitchDeg,
          targetYawDeg: targetForMetrics.currentYawDeg,
          targetPitchDeg: targetForMetrics.currentPitchDeg,
          onTarget: hitConfirmed,
        });

        const amp = Math.hypot(
          wrapAngleDeg(targetForMetrics.currentYawDeg - startYawRef.current),
          targetForMetrics.currentPitchDeg - startPitchRef.current,
        );

        const telemetry = buildTrialTelemetryFromSamples({
          scenario: {
            ...scenarioForTelemetry,
            targetRangeM: targetForMetrics.rangeM,
            targetRadiusM: targetForMetrics.radiusM,
          },
          samples: samplesRef.current,
          durationMs: trialElapsedMsRef.current,
          hitConfirmed,
          startYawDeg: startYawRef.current,
          startPitchDeg: startPitchRef.current,
          targetYawDeg: targetForMetrics.currentYawDeg,
          targetPitchDeg: targetForMetrics.currentPitchDeg,
          amplitudeDeg: Math.max(0.5, amp),
        });

        const tIdx = trialsRecordedRef.current;
        trialsRecordedRef.current += 1;
        onTrialComplete({ trialIndex: tIdx, telemetry });
      }

      lastFeedbackRef.current = hitConfirmed ? "hit" : "miss";
      feedbackIdRef.current += 1;

      // Immediate HUD push for zero-lag flash feedback
      const timerRem =
        drill.flow.endCondition === "timed" || drill.flow.endCondition === "both"
          ? Math.max(0, drill.flow.durationSec - activeElapsedMsRef.current / 1000)
          : null;
      onHudUpdate({
        trialIndex: trialsRecordedRef.current,
        hits: hitsRef.current,
        misses: missesRef.current,
        elapsedSec: activeElapsedMsRef.current / 1000,
        timerRemainingSec: timerRem,
        phase: phaseRef.current,
        onTarget: hitConfirmed,
        lastFeedback: lastFeedbackRef.current,
        feedbackId: feedbackIdRef.current,
        yawDeg: wrapAngleDeg(cameraStateRef.current.yawDeg),
        pitchDeg: cameraStateRef.current.pitchDeg,
        rawCountsX: cameraStateRef.current.rawCountsX,
        accumulatedYawDeg: cameraStateRef.current.accumulatedYawDeg,
      });

      const countReached =
        drill.flow.endCondition !== "timed" && trialsRecordedRef.current >= totalTrials;
      const timeReached =
        (drill.flow.endCondition === "timed" || drill.flow.endCondition === "both") &&
        activeElapsedMsRef.current >= drill.flow.durationSec * 1000;

      if (countReached || timeReached) {
        finishBlock();
        return;
      }

      // Remove cleared or missed-advancing target (avoid phantom expiry buzzer right after a missed click!)
      const shouldAdvanceOnMiss =
        !hitTarget &&
        !expired &&
        drill.flow.simultaneousTargets === 1 &&
        drill.flow.targetLifetimeMs !== null &&
        activeTargetsRef.current.length > 0 &&
        drill.flow.targetLifetimeMs - (activeElapsedMsRef.current - activeTargetsRef.current[0].spawnedAtMs) < 400;

      if (hitTarget) {
        activeTargetsRef.current = activeTargetsRef.current.filter((t) => t.uid !== hitTarget.uid);
      } else if ((expired || drill.scoring.missAdvancesTarget || shouldAdvanceOnMiss) && activeTargetsRef.current.length) {
        activeTargetsRef.current.shift();
      }

      if (drill.flow.requireRecenter && (hitTarget || expired || drill.scoring.missAdvancesTarget || shouldAdvanceOnMiss)) {
        activeTargetsRef.current = [];
        setRenderTargets([]);
        phaseRef.current = "recenter";
      } else {
        startYawRef.current = cameraStateRef.current.yawDeg;
        startPitchRef.current = cameraStateRef.current.pitchDeg;
        trialElapsedMsRef.current = 0;
        samplesRef.current = [];
        refillTargets(activeElapsedMsRef.current);
      }
    },
    [
      drill,
      scenarioForTelemetry,
      audioSettings,
      cameraStateRef,
      totalTrials,
      onTrialComplete,
      onHudUpdate,
      finishBlock,
      refillTargets,
    ],
  );

  // Track LMB state for click firing + track_hold_click mode
  useEffect(() => {
    function onMouseDown(event: MouseEvent) {
      if (event.button !== 0) return;
      mouseDownRef.current = true;
      if (labMode !== "scenario" || !drill || isTrackingMode || !locked || paused) return;

      if (phaseRef.current === "recenter") {
        const dist = angularErrorDeg(
          cameraStateRef.current.yawDeg,
          cameraStateRef.current.pitchDeg,
          0,
          0,
        );
        if (dist <= 2.8) {
          playRecenterCue(audioSettings);
          startActivePhase();
        }
        return;
      }
      if (phaseRef.current !== "active") return;

      const hitTarget = raycastCenterHit();
      if (hitTarget) {
        if (hitTarget.hp > 1) {
          hitTarget.hp -= 1;
          hitsRef.current += 1;
          playHitSound(audioSettings);
          lastFeedbackRef.current = "hit";
          feedbackIdRef.current += 1;
          setRenderTargets([...activeTargetsRef.current]);
          return;
        }
        recordClickOutcome(hitTarget, false);
      } else {
        recordClickOutcome(null, false);
      }
    }
    function onMouseUp(event: MouseEvent) {
      if (event.button === 0) mouseDownRef.current = false;
    }

    window.addEventListener("mousedown", onMouseDown);
    window.addEventListener("mouseup", onMouseUp);
    return () => {
      window.removeEventListener("mousedown", onMouseDown);
      window.removeEventListener("mouseup", onMouseUp);
    };
  }, [
    labMode,
    drill,
    isTrackingMode,
    locked,
    paused,
    audioSettings,
    cameraStateRef,
    startActivePhase,
    raycastCenterHit,
    recordClickOutcome,
  ]);

  useFrame((frameState) => {
    if (needsSyncRef.current) {
      needsSyncRef.current = false;
      setRenderTargets([...activeTargetsRef.current]);
    }
    const cam = frameState.camera as THREE.PerspectiveCamera;
    cameraRef.current = cam;

    const aspect = size.width / Math.max(1, size.height);
    if (cam.isPerspectiveCamera && Math.abs(aspect - lastAspectRef.current) > 1e-4) {
      lastAspectRef.current = aspect;
      cam.fov = verticalFovDegForAspect(aspect);
      cam.near = 0.05;
      cam.far = 200;
      cam.updateProjectionMatrix();
    }

    const nowMs = performance.now();
    const dtMs = Math.min(80, Math.max(0, nowMs - lastFrameNowRef.current));
    lastFrameNowRef.current = nowMs;

    const camState = cameraStateRef.current;
    cam.rotation.order = "YXZ";
    cam.rotation.y = (camState.yawDeg * Math.PI) / 180;
    cam.rotation.x = (camState.pitchDeg * Math.PI) / 180;
    cam.rotation.z = 0;

    if (locked && !paused && phaseRef.current === "active") {
      activeElapsedMsRef.current += dtMs;
      trialElapsedMsRef.current += dtMs;
    }

    let onTarget = false;
    if (labMode === "scenario" && drill) {
      if (phaseRef.current === "recenter") {
        if (recenterMeshRef.current) {
          recenterMeshRef.current.visible = true;
          const [rx, ry, rz] = worldPositionFromAngles(0, 0, drill.spawn.rangeMinM);
          recenterMeshRef.current.position.set(rx, ry, rz);
        }
        const distCenter = angularErrorDeg(camState.yawDeg, camState.pitchDeg, 0, 0);
        if (isTrackingMode && locked && !paused && distCenter <= 2.2) {
          playStartCue(audioSettings);
          startActivePhase();
        }
      } else if (phaseRef.current === "active") {
        if (recenterMeshRef.current) recenterMeshRef.current.visible = false;

        // Update animated target coordinates & meshes
        for (let i = 0; i < renderTargets.length && i < MAX_RENDER_SLOTS; i += 1) {
          const tgt = activeTargetsRef.current[i];
          const grp = slotRefs.current[i];
          if (!tgt || !grp) continue;

          const ageMs = activeElapsedMsRef.current - tgt.spawnedAtMs;
          const pos = evaluateDrillTargetPosition(drill, tgt, ageMs);
          tgt.currentYawDeg = pos.yawDeg;
          tgt.currentPitchDeg = pos.pitchDeg;
          const [tx, ty, tz] = worldPositionFromAngles(pos.yawDeg, pos.pitchDeg, tgt.rangeM);
          grp.visible = true;
          grp.position.set(tx, ty, tz);

          const scaleFactor =
            drill.scoring.shrinkOnHit && tgt.maxHp > 1
              ? 0.72 + 0.28 * (tgt.hp / tgt.maxHp)
              : 1;
          grp.scale.setScalar(scaleFactor);

          const stand = standRefs.current[i];
          if (stand) {
            const showStand = effectiveStandStyle === "pedestal" && drill.scoring.targetShape === "sphere";
            stand.visible = showStand;
            if (showStand) {
              const floorLocalY = -EYE_HEIGHT_M - ty;
              const standH = Math.max(0.1, Math.abs(floorLocalY) - tgt.radiusM * 0.9);
              stand.scale.set(1, standH, 1);
              stand.position.set(0, floorLocalY + standH / 2, 0);
            }
          }
        }

        const hitMesh = raycastCenterHit();
        const holdingOk = drill.scoring.interaction !== "track_hold_click" || mouseDownRef.current;
        onTarget = Boolean(hitMesh) && (isTrackingMode ? holdingOk : true);

        if (locked && !paused && activeTargetsRef.current.length) {
          const primary = hitMesh ?? activeTargetsRef.current[0];
          // Downsample high-FPS tracking logs slightly so SQLite payloads stay crisp and fast
          const lastS = samplesRef.current[samplesRef.current.length - 1];
          const minSampleGapMs = isTrackingMode ? 22 : 8;
          if (!lastS || trialElapsedMsRef.current - lastS.tMs >= minSampleGapMs) {
            samplesRef.current.push({
              tMs: trialElapsedMsRef.current,
              yawDeg: camState.yawDeg,
              pitchDeg: camState.pitchDeg,
              targetYawDeg: primary.currentYawDeg,
              targetPitchDeg: primary.currentPitchDeg,
              onTarget,
            });
          }
        }

        // Check disappearing target lifetime (reflex drills)
        if (!isTrackingMode && !paused && locked && drill.flow.targetLifetimeMs !== null) {
          const expired = activeTargetsRef.current.find(
            (t) => activeElapsedMsRef.current - t.spawnedAtMs >= drill.flow.targetLifetimeMs!,
          );
          if (expired) {
            recordClickOutcome(null, true);
          }
        }

        // Check timed end condition for click/switching drills
        if (
          !isTrackingMode &&
          !paused &&
          locked &&
          (drill.flow.endCondition === "timed" || drill.flow.endCondition === "both") &&
          activeElapsedMsRef.current >= drill.flow.durationSec * 1000
        ) {
          finishBlock();
        }

        // Check tracking trial completion (dt-weighted threshold >= 50% time on target)
        if (
          isTrackingMode &&
          !paused &&
          locked &&
          scenarioForTelemetry &&
          trialElapsedMsRef.current >= drill.flow.durationSec * 1000
        ) {
          let onMs = 0;
          let totalMs = 0;
          for (let i = 1; i < samplesRef.current.length; i += 1) {
            const dt = samplesRef.current[i].tMs - samplesRef.current[i - 1].tMs;
            totalMs += dt;
            if (samplesRef.current[i - 1].onTarget) onMs += dt;
          }
          const fracOn = totalMs > 0 ? onMs / totalMs : 0;
          const passed = fracOn >= 0.5;
          if (passed) {
            hitsRef.current += 1;
            playHitSound(audioSettings);
          } else {
            missesRef.current += 1;
            playMissSound(audioSettings);
          }
          lastFeedbackRef.current = passed ? "hit" : "miss";
          feedbackIdRef.current += 1;

          const primary = activeTargetsRef.current[0];
          const telemetry = buildTrialTelemetryFromSamples({
            scenario: {
              ...scenarioForTelemetry,
              targetRangeM: primary?.rangeM ?? scenarioForTelemetry.targetRangeM,
              targetRadiusM: primary?.radiusM ?? scenarioForTelemetry.targetRadiusM,
            },
            samples: samplesRef.current,
            durationMs: trialElapsedMsRef.current,
            hitConfirmed: passed,
            startYawDeg: startYawRef.current,
            startPitchDeg: startPitchRef.current,
            targetYawDeg: primary?.currentYawDeg ?? 0,
            targetPitchDeg: primary?.currentPitchDeg ?? 0,
            amplitudeDeg: drill.movement.amplitudeYawDeg || 12,
          });
          onTrialComplete({ trialIndex: trialsRecordedRef.current, telemetry });
          trialsRecordedRef.current += 1;

          if (trialsRecordedRef.current >= totalTrials) {
            finishBlock();
          } else {
            activeTargetsRef.current = [];
            setRenderTargets([]);
            phaseRef.current = drill.flow.requireRecenter ? "recenter" : "active";
            if (!drill.flow.requireRecenter) {
              startActivePhase();
            }
          }
        }
      } else {
        if (recenterMeshRef.current) recenterMeshRef.current.visible = false;
      }
    }

    if (nowMs - hudThrottleRef.current > 60) {
      hudThrottleRef.current = nowMs;
      const timerRem =
        drill && isTrackingMode && phaseRef.current === "active"
          ? Math.max(0, drill.flow.durationSec - trialElapsedMsRef.current / 1000)
          : drill && (drill.flow.endCondition === "timed" || drill.flow.endCondition === "both")
            ? Math.max(0, drill.flow.durationSec - activeElapsedMsRef.current / 1000)
            : null;
      onHudUpdate({
        trialIndex: trialsRecordedRef.current,
        hits: hitsRef.current,
        misses: missesRef.current,
        elapsedSec: activeElapsedMsRef.current / 1000,
        timerRemainingSec: timerRem,
        phase: phaseRef.current,
        onTarget,
        lastFeedback: lastFeedbackRef.current,
        feedbackId: feedbackIdRef.current,
        yawDeg: wrapAngleDeg(camState.yawDeg),
        pitchDeg: camState.pitchDeg,
        rawCountsX: camState.rawCountsX,
        accumulatedYawDeg: camState.accumulatedYawDeg,
      });
    }
  });

  return (
    <>
      <TacticalRangeBay />
      <mesh ref={recenterMeshRef} visible={false}>
        <sphereGeometry args={[0.18, 24, 24]} />
        <meshStandardMaterial color="#e8c15a" emissive="#e8c15a" emissiveIntensity={0.68} />
      </mesh>
      {drill &&
        renderTargets.slice(0, MAX_RENDER_SLOTS).map((tgt, idx) => (
          <group
            key={tgt.uid}
            ref={(el) => {
              slotRefs.current[idx] = el;
            }}
          >
            <TargetShapeMesh
              shape={drill.scoring.targetShape}
              radiusM={tgt.radiusM}
              color={resolvedColor}
              emissiveIntensity={tgt.maxHp > 1 ? 0.3 + 0.25 * (tgt.hp / tgt.maxHp) : 0.48}
              uid={tgt.uid}
            />
            <mesh
              ref={(el) => {
                standRefs.current[idx] = el;
              }}
              visible={false}
            >
              <boxGeometry args={[0.16, 1, 0.16]} />
              <meshStandardMaterial color="#191d26" roughness={0.6} metalness={0.5} />
            </mesh>
          </group>
        ))}
    </>
  );
}

export default function AimLabViewport({
  mode,
  scenario,
  drill: customDrillProp,
  seed,
  valorantSensitivity,
  dpi,
  totalTrials,
  autoMaximize = false,
  onTrialComplete,
  onBlockComplete,
  onExit,
}: AimLabViewportProps) {
  const effectiveDrill = useMemo<DrillSpec | null>(() => {
    if (customDrillProp) return customDrillProp;
    if (scenario) return drillSpecFromScenario(scenario);
    return null;
  }, [customDrillProp, scenario]);

  const effectiveScenario = useMemo<LabScenarioSpec | null>(() => {
    if (scenario) return scenario;
    if (customDrillProp) return scenarioFromDrillSpec(customDrillProp);
    return null;
  }, [scenario, customDrillProp]);

  const containerRef = useRef<HTMLDivElement>(null);
  const cameraStateRef = useRef<LiveCameraRef>({
    yawDeg: 0,
    pitchDeg: 0,
    rawCountsX: 0,
    accumulatedYawDeg: 0,
  });

  const [locked, setLocked] = useState(false);
  const [paused, setPaused] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isMaximized, setIsMaximized] = useState(autoMaximize);
  const [showSettings, setShowSettings] = useState(false);
  const [resetSignal, setResetSignal] = useState(0);

  const [audio, setAudio] = useState<LabAudioSettings>(DEFAULT_LAB_AUDIO);
  const [targetStyleOverride, setTargetStyleOverride] = useState<"auto" | "pedestal" | "orb">("auto");
  const [targetColorOverride, setTargetColorOverride] = useState("");
  const [crosshairCode, setCrosshairCode] = useState(CROSSHAIR_PRESETS[0].code);
  const crosshairSpec = useMemo(() => parseValorantCrosshair(crosshairCode), [crosshairCode]);

  const [hud, setHud] = useState<HudSnapshot>({
    trialIndex: 0,
    hits: 0,
    misses: 0,
    elapsedSec: 0,
    timerRemainingSec: null,
    phase: mode === "scenario" ? (effectiveDrill?.flow.requireRecenter ? "recenter" : "active") : "idle",
    onTarget: false,
    lastFeedback: null,
    feedbackId: 0,
    yawDeg: 0,
    pitchDeg: 0,
    rawCountsX: 0,
    accumulatedYawDeg: 0,
  });

  useEffect(() => {
    if (!autoMaximize) return;
    const el = containerRef.current;
    if (el && document.fullscreenEnabled && !document.fullscreenElement) {
      void el.requestFullscreen?.().catch(() => undefined);
    }
  }, [autoMaximize]);

  const requestLock = useCallback(() => {
    setShowSettings(false);
    setPaused(false);
    containerRef.current?.requestPointerLock?.();
  }, []);

  const toggleFullscreen = useCallback(async () => {
    const el = containerRef.current;
    if (!el) return;
    try {
      if (document.fullscreenElement === el) {
        await document.exitFullscreen();
        setIsMaximized(false);
      } else {
        setIsMaximized(true);
        await el.requestFullscreen();
      }
    } catch {
      setIsMaximized((m) => !m);
    }
  }, []);

  const restartBlock = useCallback(() => {
    cameraStateRef.current = { yawDeg: 0, pitchDeg: 0, rawCountsX: 0, accumulatedYawDeg: 0 };
    setResetSignal((n) => n + 1);
    requestLock();
  }, [requestLock]);

  useEffect(() => {
    function onPointerLockChange() {
      const nowLocked = document.pointerLockElement === containerRef.current;
      setLocked(nowLocked);
      if (!nowLocked && mode === "scenario" && hud.phase !== "done") {
        setPaused(true);
      }
    }
    function onFullscreenChange() {
      const fs = document.fullscreenElement === containerRef.current;
      setIsFullscreen(fs);
      if (!fs && autoMaximize) setIsMaximized(false);
    }
    function onMouseMove(event: MouseEvent) {
      if (document.pointerLockElement !== containerRef.current || paused) return;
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
    function onKeyDown(event: KeyboardEvent) {
      const tag = (event.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      const key = event.key.toLowerCase();
      if (key === "p") {
        event.preventDefault();
        if (paused) requestLock();
        else {
          document.exitPointerLock?.();
          setPaused(true);
        }
      } else if (key === "f") {
        event.preventDefault();
        void toggleFullscreen();
      } else if (key === "m") {
        event.preventDefault();
        setAudio((a) => ({ ...a, muted: !a.muted }));
      } else if (key === "s") {
        event.preventDefault();
        document.exitPointerLock?.();
        setPaused(true);
        setShowSettings((s) => !s);
      } else if (key === "r") {
        event.preventDefault();
        restartBlock();
      }
    }
    document.addEventListener("pointerlockchange", onPointerLockChange);
    document.addEventListener("fullscreenchange", onFullscreenChange);
    document.addEventListener("mousemove", onMouseMove);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerlockchange", onPointerLockChange);
      document.removeEventListener("fullscreenchange", onFullscreenChange);
      document.removeEventListener("mousemove", onMouseMove);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [valorantSensitivity, mode, paused, hud.phase, autoMaximize, requestLock, toggleFullscreen, restartBlock]);

  const calibration = evaluateCalibrationSwipe({
    accumulatedYawDeg: hud.accumulatedYawDeg,
    rawCountsX: hud.rawCountsX,
    valorantSensitivity,
    dpi,
  });

  const showOverlay = (!locked || paused || showSettings) && hud.phase !== "done";
  const trialsDone = hud.hits + hud.misses;
  const trialsLeft = Math.max(0, totalTrials - trialsDone);
  const hitPct = trialsDone > 0 ? Math.round((hud.hits / trialsDone) * 100) : null;
  const isTimedOnly = effectiveDrill?.flow.endCondition === "timed";
  const formatTime = (sec: number) => {
    const whole = Math.max(0, Math.floor(sec));
    return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
  };

  return (
    <div className="space-y-3">
      <div
        ref={containerRef}
        className={`overflow-hidden bg-[#151921] select-none cursor-crosshair ${
          isFullscreen || isMaximized
            ? "fixed inset-0 z-50 h-screen w-screen rounded-none border-0"
            : "relative h-[520px] w-full rounded-2xl border border-[var(--line)]"
        }`}
        role="application"
        aria-label="Calibrated 3D Aim Laboratory range"
      >
        <Canvas dpr={[1, 2]} camera={{ position: [0, 0, 0], near: 0.05, far: 200 }}>
          <DynamicDrillScene
            labMode={mode}
            drill={effectiveDrill}
            scenarioForTelemetry={effectiveScenario}
            seed={seed}
            locked={locked}
            paused={paused}
            targetStyleOverride={targetStyleOverride}
            targetColorOverride={targetColorOverride}
            audioSettings={audio}
            cameraStateRef={cameraStateRef}
            totalTrials={totalTrials}
            onTrialComplete={onTrialComplete}
            onBlockComplete={onBlockComplete}
            onHudUpdate={setHud}
            resetSignal={resetSignal}
          />
        </Canvas>

        {/* Exact VALORANT Crosshair */}
        <div className="pointer-events-none absolute inset-0 grid place-items-center">
          <ValorantCrosshairOverlay spec={crosshairSpec} onTarget={hud.onTarget} />
        </div>

        {/* Instant Hit / Miss Flash */}
        {hud.feedbackId > 0 && hud.lastFeedback && (
          <div
            key={hud.feedbackId}
            aria-hidden="true"
            className={`pointer-events-none absolute inset-0 z-10 ${
              hud.lastFeedback === "miss" ? "lab-flash-miss" : "lab-flash-hit"
            }`}
          />
        )}

        {/* Top HUD */}
        <div className="pointer-events-none absolute left-4 top-4 z-20 flex flex-wrap items-center gap-2 text-xs">
          {mode === "scenario" && effectiveDrill ? (
            <>
              <span className="rounded-xl border border-white/12 bg-black/60 px-3 py-1.5 font-semibold tabular-nums backdrop-blur-md">
                {isTimedOnly ? (
                  `${trialsDone} shots`
                ) : (
                  <>
                    {Math.min(trialsDone + 1, totalTrials)} / {totalTrials}
                    <span className="ml-2 font-normal text-[var(--muted)]">{trialsLeft} left</span>
                  </>
                )}
              </span>
              <span className="rounded-xl border border-white/12 bg-black/60 px-3 py-1.5 tabular-nums backdrop-blur-md">
                <span className="font-semibold text-[var(--good)]">{hud.hits}</span>
                <span className="text-[var(--muted)]"> hit</span>
                <span className="mx-1.5 text-white/20">·</span>
                <span className="font-semibold text-[var(--bad)]">{hud.misses}</span>
                <span className="text-[var(--muted)]"> miss</span>
                {hitPct !== null && <span className="ml-1.5 text-[var(--muted)]">({hitPct}%)</span>}
              </span>
              <span className="rounded-xl border border-white/12 bg-black/60 px-3 py-1.5 font-semibold tabular-nums backdrop-blur-md">
                {hud.timerRemainingSec !== null
                  ? `${hud.timerRemainingSec.toFixed(1)}s`
                  : formatTime(hud.elapsedSec)}
              </span>
              {effectiveDrill.scoring.interaction === "track_hold_click" && (
                <span className="rounded-xl border border-[#2ee6c8]/50 bg-[#2ee6c8]/15 px-2.5 py-1.5 font-semibold text-[#2ee6c8] backdrop-blur-md">
                  HOLD LMB
                </span>
              )}
              {effectiveDrill.scoring.interaction === "track_hover" && (
                <span className="rounded-xl border border-[#2ee6c8]/40 bg-black/60 px-2.5 py-1.5 text-[#2ee6c8] backdrop-blur-md">
                  HOVER TRACK
                </span>
              )}
              {effectiveDrill.flow.simultaneousTargets > 1 && (
                <span className="rounded-xl border border-white/12 bg-black/60 px-2.5 py-1.5 text-[var(--muted)] backdrop-blur-md tabular-nums">
                  {effectiveDrill.flow.simultaneousTargets}× active
                </span>
              )}
              {hud.lastFeedback && (
                <span
                  key={`badge-${hud.feedbackId}`}
                  className={`rounded-xl px-2.5 py-1.5 font-bold uppercase backdrop-blur-md ${
                    hud.lastFeedback === "hit"
                      ? "bg-[var(--good)]/25 text-[var(--good)]"
                      : "bg-[var(--bad)]/35 text-white border border-[var(--bad)]/70"
                  }`}
                >
                  {hud.lastFeedback}
                </span>
              )}
            </>
          ) : (
            <span className="rounded-xl border border-white/12 bg-black/60 px-3 py-1.5 font-semibold tabular-nums backdrop-blur-md">
              Turn {calibration.measuredTurnDeg}° / 360° · {calibration.measuredCounts} / {calibration.expectedCountsFor360} cnt
            </span>
          )}
        </div>

        {/* Top-Right Toolbar */}
        <div
          className="absolute right-4 top-4 z-20 flex items-center gap-1 rounded-xl border border-white/12 bg-black/55 p-1 backdrop-blur-md"
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            aria-label={paused ? "Resume" : "Pause"}
            title="Pause / Resume (P)"
            onClick={() => {
              if (paused) requestLock();
              else {
                document.exitPointerLock?.();
                setPaused(true);
              }
            }}
            className="grid h-8 w-8 cursor-pointer place-items-center rounded-lg text-[var(--text)] hover:bg-white/12"
          >
            {paused ? "▶" : "❚❚"}
          </button>
          <button
            type="button"
            aria-label={audio.muted ? "Unmute sound" : "Mute sound"}
            title="Mute (M)"
            onClick={() => setAudio((a) => ({ ...a, muted: !a.muted }))}
            className={`grid h-8 w-8 cursor-pointer place-items-center rounded-lg hover:bg-white/12 ${
              audio.muted ? "text-[var(--bad)]" : "text-[var(--text)]"
            }`}
          >
            {audio.muted ? "🔇" : "🔊"}
          </button>
          <button
            type="button"
            aria-label="Lab settings"
            title="Settings (S)"
            onClick={() => {
              document.exitPointerLock?.();
              setPaused(true);
              setShowSettings((s) => !s);
            }}
            className={`grid h-8 w-8 cursor-pointer place-items-center rounded-lg hover:bg-white/12 ${
              showSettings ? "bg-white/15 text-[var(--accent)]" : "text-[var(--text)]"
            }`}
          >
            ⚙
          </button>
          <button
            type="button"
            aria-label={isFullscreen ? "Exit fullscreen" : "Enter fullscreen"}
            title="Fullscreen (F)"
            onClick={() => void toggleFullscreen()}
            className="grid h-8 w-8 cursor-pointer place-items-center rounded-lg text-[var(--text)] hover:bg-white/12"
          >
            {isFullscreen ? "⤡" : "⤢"}
          </button>
        </div>

        {/* Bottom Shortcuts */}
        <div className="pointer-events-none absolute bottom-3 left-1/2 z-20 -translate-x-1/2 hidden sm:flex items-center gap-3 rounded-full border border-white/10 bg-black/50 px-4 py-1 text-[11px] text-[var(--muted)] backdrop-blur-md">
          <span><kbd className="rounded bg-white/10 px-1.5 py-0.5 text-[var(--text)]">P</kbd> Pause</span>
          <span><kbd className="rounded bg-white/10 px-1.5 py-0.5 text-[var(--text)]">F</kbd> Fullscreen</span>
          <span><kbd className="rounded bg-white/10 px-1.5 py-0.5 text-[var(--text)]">M</kbd> Mute</span>
          <span><kbd className="rounded bg-white/10 px-1.5 py-0.5 text-[var(--text)]">R</kbd> Restart</span>
          <span><kbd className="rounded bg-white/10 px-1.5 py-0.5 text-[var(--text)]">S</kbd> Settings</span>
          <span><kbd className="rounded bg-white/10 px-1.5 py-0.5 text-[var(--text)]">ESC</kbd> Unlock</span>
        </div>

        {/* Settings Drawer with VALORANT Crosshair Share Code Import */}
        {showSettings && (
          <div
            onClick={(e) => e.stopPropagation()}
            className="absolute right-4 top-16 z-30 w-84 max-w-[calc(100%-2rem)] max-h-[calc(100%-5rem)] overflow-y-auto rounded-2xl border border-white/14 bg-[#0e121b]/95 p-5 shadow-2xl backdrop-blur-xl space-y-5 cursor-default"
          >
            <div className="flex items-center justify-between">
              <h4 className="display text-base font-semibold">Range Settings</h4>
              <CustomButton variant="ghost" className="px-2 py-1 text-xs" onClick={() => setShowSettings(false)}>
                Close
              </CustomButton>
            </div>

            <div className="space-y-3">
              <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[var(--accent)]">
                VALORANT Crosshair Code
              </p>
              <div className="grid h-16 place-items-center rounded-xl border border-[var(--line)] bg-[#262c38]">
                <ValorantCrosshairOverlay spec={crosshairSpec} onTarget={false} />
              </div>
              <CustomInput
                label="Paste share code"
                value={crosshairCode}
                onChange={setCrosshairCode}
                placeholder="0;P;h;0;f;0;0l;4;0v;4;0o;0;0a;1;0f;0;1b;0"
              />
              <div className="flex flex-wrap gap-1.5">
                {CROSSHAIR_PRESETS.map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => setCrosshairCode(preset.code)}
                    className={`cursor-pointer rounded-lg border px-2.5 py-1 text-[10px] font-medium transition ${
                      crosshairCode === preset.code
                        ? "border-[var(--accent)] bg-[var(--accent)]/15 text-[var(--text)]"
                        : "border-[var(--line)] bg-white/5 text-[var(--muted)] hover:text-[var(--text)]"
                    }`}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-3 border-t border-[var(--line)] pt-4">
              <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[var(--accent)]">
                Sound
              </p>
              <CustomSlider
                label="Master volume"
                value={Math.round(audio.volume * 100)}
                min={0}
                max={100}
                unit="%"
                onChange={(v) => setAudio((a) => ({ ...a, volume: v / 100, muted: false }))}
              />
              <CustomSwitch
                label="Hit confirm sound"
                checked={audio.hitSound}
                onChange={(hitSound) => setAudio((a) => ({ ...a, hitSound }))}
              />
              <CustomSwitch
                label="Miss buzzer sound"
                checked={audio.missSound}
                onChange={(missSound) => setAudio((a) => ({ ...a, missSound }))}
              />
              <div className="grid grid-cols-2 gap-2">
                <CustomButton variant="secondary" className="py-1.5 text-xs" onClick={() => playHitSound(audio)}>
                  Test hit
                </CustomButton>
                <CustomButton variant="secondary" className="py-1.5 text-xs" onClick={() => playMissSound(audio)}>
                  Test miss
                </CustomButton>
              </div>
            </div>

            <div className="space-y-3 border-t border-[var(--line)] pt-4">
              <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[var(--accent)]">
                Target Override
              </p>
              <CustomSegmented
                label="Stand style"
                value={targetStyleOverride}
                options={[
                  { value: "auto", label: "Auto" },
                  { value: "pedestal", label: "Pedestal" },
                  { value: "orb", label: "Orb" },
                ]}
                onChange={setTargetStyleOverride}
              />
              <div className="flex flex-wrap items-center gap-2">
                {TARGET_COLOR_OPTIONS.map((c) => (
                  <button
                    key={c.label}
                    type="button"
                    aria-label={c.label}
                    title={c.label}
                    onClick={() => setTargetColorOverride(c.value)}
                    className={`h-6 cursor-pointer rounded-full border-2 transition ${
                      c.value ? "w-6" : "px-2 text-[10px] text-[var(--muted)]"
                    } ${targetColorOverride === c.value ? "border-white scale-105" : "border-[var(--line)]"}`}
                    style={c.value ? { backgroundColor: c.value } : undefined}
                  >
                    {!c.value && "Auto"}
                  </button>
                ))}
              </div>
            </div>

            <CustomButton variant="primary" className="w-full" onClick={requestLock}>
              Resume aiming
            </CustomButton>
          </div>
        )}

        {/* Ready / Pause Overlay */}
        {showOverlay && !showSettings && (
          <div className="absolute inset-0 z-10 grid place-items-center bg-black/45 backdrop-blur-[3px] cursor-default">
            <div className="w-full max-w-sm rounded-2xl border border-white/14 bg-[#0e121b]/92 p-6 text-center shadow-2xl space-y-4">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-[var(--accent)]">
                  {paused ? "Paused" : mode === "calibration" ? "Calibration" : "Ready"}
                </p>
                <h4 className="display mt-1 text-2xl font-semibold">
                  {paused
                    ? "Session paused"
                    : mode === "calibration"
                      ? "360° range check"
                      : effectiveDrill?.label ?? "Aim Lab"}
                </h4>
                <p className="mt-1.5 text-xs text-[var(--muted)]">
                  {valorantSensitivity} sens · {dpi} DPI · 0.07 deg/count · 103° hFOV
                </p>
                {effectiveDrill && (
                  <p className="mt-1 text-[11px] text-[#2ee6c8]">
                    {effectiveDrill.scoring.interaction === "track_hold_click"
                      ? "Hold Left Mouse while tracking the moving target"
                      : effectiveDrill.scoring.interaction === "track_hover"
                        ? "Keep crosshair smoothly on the moving target (no need to click)"
                        : effectiveDrill.flow.requireRecenter
                          ? "Click the yellow center orb, then flick to the target"
                          : "Raycast-exact click targets — hit to spawn next instantly"}
                  </p>
                )}
              </div>
              <div className="flex flex-col gap-2">
                <CustomButton variant="primary" onClick={requestLock}>
                  {paused ? "Resume" : mode === "calibration" ? "Start 360° check" : "Lock pointer & start"}
                </CustomButton>
                <div className="grid grid-cols-2 gap-2">
                  <CustomButton variant="secondary" className="py-2 text-xs" onClick={restartBlock}>
                    Restart
                  </CustomButton>
                  <CustomButton variant="secondary" className="py-2 text-xs" onClick={() => setShowSettings(true)}>
                    Settings
                  </CustomButton>
                </div>
                {onExit && (
                  <CustomButton variant="ghost" className="text-xs" onClick={onExit}>
                    Exit lab
                  </CustomButton>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {mode === "calibration" && (
        <div className="glass rounded-2xl p-4 flex flex-wrap items-center justify-between gap-4 text-sm">
          <div className="space-y-0.5">
            <p className="font-semibold">
              Physical 360° turn:{" "}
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
                  ? "Swipe horizontally for one full 360° turn"
                  : calibration.withinTolerance
                    ? `Aligned (${calibration.errorDegFrom360 > 0 ? "+" : ""}${calibration.errorDegFrom360}°)`
                    : `Offset ${calibration.errorDegFrom360 > 0 ? "+" : ""}${calibration.errorDegFrom360}°`}
              </span>
            </p>
            <p className="text-xs text-[var(--muted)] tabular-nums">
              Expected {calibration.expectedCountsFor360} counts at {valorantSensitivity} sens ({dpi} DPI).
            </p>
          </div>
          <CustomButton
            variant="secondary"
            className="py-1.5 text-xs"
            onClick={() => {
              cameraStateRef.current = { yawDeg: 0, pitchDeg: 0, rawCountsX: 0, accumulatedYawDeg: 0 };
              setResetSignal((n) => n + 1);
            }}
          >
            Reset counter
          </CustomButton>
        </div>
      )}
    </div>
  );
}
