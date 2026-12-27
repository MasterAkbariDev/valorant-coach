"use client";

import { useState } from "react";
import {
  CUSTOM_DRILL_TEMPLATES,
  drillSpecFromScenario,
  sanitizeDrillSpec,
  type DrillInteraction,
  type DrillSpec,
  type EndCondition,
  type MovementType,
  type SpawnPattern,
  type TargetShape,
} from "@/lib/sensitivity/drill-engine";
import { LAB_SCENARIOS } from "@/lib/sensitivity/lab";
import type { AimMode } from "@/lib/sensitivity/types";
import {
  CustomButton,
  CustomInput,
  CustomSegmented,
  CustomSelect,
  CustomSlider,
  CustomSwitch,
} from "@/components/studio/ui";

const PATTERN_OPTIONS: Array<{ value: SpawnPattern; label: string }> = [
  { value: "random_arc", label: "Random Arc" },
  { value: "horizontal_line", label: "Head-Level Line" },
  { value: "vertical_line", label: "Vertical Line" },
  { value: "grid", label: "Custom Grid (N×M)" },
  { value: "ring", label: "Clock-Face Ring" },
  { value: "peek_lane", label: "Peek Lane" },
  { value: "cluster", label: "Tight Cluster" },
];

const MOVEMENT_OPTIONS: Array<{ value: MovementType; label: string }> = [
  { value: "static", label: "Static" },
  { value: "linear_bounce", label: "Smooth Bounce" },
  { value: "sinusoidal", label: "Sinusoidal Wave" },
  { value: "strafe_reversal", label: "Strafe Reversals" },
  { value: "peek_retreat", label: "Peek & Retreat" },
  { value: "vertical_bounce", label: "Vertical Jump" },
  { value: "circular", label: "Circular Orbit" },
  { value: "figure8", label: "Figure-8 Air Strafe" },
  { value: "jitter", label: "Rapid Jitter" },
];

const SHAPE_OPTIONS: Array<{ value: TargetShape; label: string }> = [
  { value: "sphere", label: "Sphere" },
  { value: "head_torso", label: "Bot (Head+Torso)" },
  { value: "capsule", label: "Capsule" },
  { value: "cylinder", label: "Cylinder" },
  { value: "box", label: "Cube" },
];

const ALL_TEMPLATES: DrillSpec[] = [
  ...CUSTOM_DRILL_TEMPLATES,
  ...LAB_SCENARIOS.map((s) => drillSpecFromScenario(s)),
];

export default function CustomDrillBuilder({
  onLaunchDrill,
}: {
  onLaunchDrill: (drill: DrillSpec) => void;
}) {
  const [drill, setDrill] = useState<DrillSpec>(CUSTOM_DRILL_TEMPLATES[0]);
  const [selectedTemplateId, setSelectedTemplateId] = useState(CUSTOM_DRILL_TEMPLATES[0].id);

  function loadTemplate(id: string) {
    setSelectedTemplateId(id);
    const found = ALL_TEMPLATES.find((t) => t.id === id);
    if (found) setDrill(structuredClone(found));
  }

  function launch() {
    const clean = sanitizeDrillSpec({
      ...drill,
      id: `custom_${drill.spawn.pattern}_${drill.movement.type}_${Date.now().toString(36)}`,
    });
    onLaunchDrill(clean);
  }

  return (
    <div className="space-y-5">
      <div className="grid gap-4 md:grid-cols-[1.2fr_1fr] md:items-end">
        <CustomSelect
          label="Load starting template (or customize freely below)"
          value={selectedTemplateId}
          options={ALL_TEMPLATES.map((t) => ({
            value: t.id,
            label: t.label,
            description: `${t.spawn.pattern} · ${t.movement.type} · ${t.scoring.targetShape}`,
          }))}
          onChange={loadTemplate}
        />
        <CustomInput
          label="Drill name"
          value={drill.label}
          onChange={(label) => setDrill((d) => ({ ...d, label }))}
        />
      </div>

      <div className="grid gap-4 md:grid-cols-3">
        <CustomSelect<AimMode>
          label="Aim mode"
          value={drill.mode}
          options={[
            { value: "flick", label: "Flick" },
            { value: "micro_adjust", label: "Micro-Adjust" },
            { value: "switching", label: "Switching" },
            { value: "tracking", label: "Tracking" },
          ]}
          onChange={(mode) => setDrill((d) => ({ ...d, mode }))}
        />
        <CustomSelect<SpawnPattern>
          label="Spawn pattern"
          value={drill.spawn.pattern}
          options={PATTERN_OPTIONS}
          onChange={(pattern) => setDrill((d) => ({ ...d, spawn: { ...d.spawn, pattern } }))}
        />
        <CustomSelect<MovementType>
          label="Movement physics"
          value={drill.movement.type}
          options={MOVEMENT_OPTIONS}
          onChange={(type) =>
            setDrill((d) => ({
              ...d,
              movement: {
                ...d.movement,
                type,
                speedDegPerSec: type === "static" ? 0 : Math.max(8, d.movement.speedDegPerSec),
                amplitudeYawDeg: type === "static" ? 0 : Math.max(8, d.movement.amplitudeYawDeg),
              },
            }))
          }
        />
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <CustomSelect<TargetShape>
          label="Target shape"
          value={drill.scoring.targetShape}
          options={SHAPE_OPTIONS}
          onChange={(targetShape) => setDrill((d) => ({ ...d, scoring: { ...d.scoring, targetShape } }))}
        />
        <CustomSelect<DrillInteraction>
          label="Interaction"
          value={drill.scoring.interaction}
          options={[
            { value: "click", label: "Click to shoot" },
            { value: "track_hover", label: "Tracking (Hover)" },
            { value: "track_hold_click", label: "Tracking (Hold LMB)" },
          ]}
          onChange={(interaction) =>
            setDrill((d) => ({ ...d, scoring: { ...d.scoring, interaction } }))
          }
        />
        <CustomSegmented<EndCondition>
          label="End rule"
          value={drill.flow.endCondition}
          options={[
            { value: "trial_count", label: "Trials" },
            { value: "timed", label: "Timer" },
            { value: "both", label: "Both" },
          ]}
          onChange={(endCondition) => setDrill((d) => ({ ...d, flow: { ...d.flow, endCondition } }))}
        />
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 rounded-2xl border border-[var(--line)] bg-black/20 p-4">
        <CustomSlider
          label="Active targets"
          value={drill.flow.simultaneousTargets}
          min={1}
          max={10}
          onChange={(simultaneousTargets) =>
            setDrill((d) => ({ ...d, flow: { ...d.flow, simultaneousTargets } }))
          }
        />
        <CustomSlider
          label="Target size (radius)"
          value={Math.round(drill.scoring.targetRadiusM * 100)}
          min={12}
          max={80}
          unit="cm"
          onChange={(cm) =>
            setDrill((d) => ({ ...d, scoring: { ...d.scoring, targetRadiusM: cm / 100 } }))
          }
        />
        <CustomSlider
          label="Shots to kill (HP)"
          value={drill.scoring.targetHealth}
          min={1}
          max={5}
          onChange={(targetHealth) =>
            setDrill((d) => ({ ...d, scoring: { ...d.scoring, targetHealth } }))
          }
        />
        <CustomSlider
          label="Min distance"
          value={Math.round(drill.spawn.rangeMinM)}
          min={5}
          max={45}
          unit="m"
          onChange={(rangeMinM) =>
            setDrill((d) => ({
              ...d,
              spawn: { ...d.spawn, rangeMinM, rangeMaxM: Math.max(rangeMinM, d.spawn.rangeMaxM) },
            }))
          }
        />
        <CustomSlider
          label="Max distance"
          value={Math.round(drill.spawn.rangeMaxM)}
          min={5}
          max={45}
          unit="m"
          onChange={(rangeMaxM) =>
            setDrill((d) => ({
              ...d,
              spawn: { ...d.spawn, rangeMaxM, rangeMinM: Math.min(d.spawn.rangeMinM, rangeMaxM) },
            }))
          }
        />
        <CustomSlider
          label="Pitch ceiling"
          value={Math.round(drill.spawn.pitchMaxDeg)}
          min={0}
          max={25}
          unit="°"
          onChange={(pitchMaxDeg) =>
            setDrill((d) => ({ ...d, spawn: { ...d.spawn, pitchMaxDeg } }))
          }
        />
        <CustomSlider
          label={drill.flow.endCondition === "timed" ? "Timer" : "Trial count"}
          value={drill.flow.endCondition === "timed" ? drill.flow.durationSec : drill.flow.trialCount}
          min={drill.flow.endCondition === "timed" ? 10 : 6}
          max={drill.flow.endCondition === "timed" ? 120 : 80}
          unit={drill.flow.endCondition === "timed" ? "s" : ""}
          onChange={(val) =>
            setDrill((d) => ({
              ...d,
              flow:
                d.flow.endCondition === "timed"
                  ? { ...d.flow, durationSec: val }
                  : { ...d.flow, trialCount: val },
            }))
          }
        />
        {drill.movement.type !== "static" && (
          <CustomSlider
            label="Move speed"
            value={Math.round(drill.movement.speedDegPerSec)}
            min={4}
            max={40}
            unit="°/s"
            onChange={(speedDegPerSec) =>
              setDrill((d) => ({ ...d, movement: { ...d.movement, speedDegPerSec } }))
            }
          />
        )}
        {drill.spawn.pattern === "grid" && (
          <>
            <CustomSlider
              label="Grid columns"
              value={drill.spawn.gridCols}
              min={2}
              max={6}
              onChange={(gridCols) =>
                setDrill((d) => ({ ...d, spawn: { ...d.spawn, gridCols } }))
              }
            />
            <CustomSlider
              label="Grid rows"
              value={drill.spawn.gridRows}
              min={1}
              max={5}
              onChange={(gridRows) =>
                setDrill((d) => ({ ...d, spawn: { ...d.spawn, gridRows } }))
              }
            />
          </>
        )}
        <CustomSlider
          label="Expire timer (0 = off)"
          value={drill.flow.targetLifetimeMs ?? 0}
          min={0}
          max={4000}
          step={100}
          unit="ms"
          onChange={(ms) =>
            setDrill((d) => ({
              ...d,
              flow: { ...d.flow, targetLifetimeMs: ms > 0 ? ms : null },
            }))
          }
        />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-4 border-t border-[var(--line)] pt-4">
        <div className="flex flex-wrap gap-6">
          <CustomSwitch
            checked={drill.flow.requireRecenter}
            onChange={(requireRecenter) =>
              setDrill((d) => ({ ...d, flow: { ...d.flow, requireRecenter } }))
            }
            label="Recenter orb"
            description="Off = continuous flow"
          />
          <CustomSwitch
            checked={drill.scoring.shrinkOnHit}
            onChange={(shrinkOnHit) =>
              setDrill((d) => ({ ...d, scoring: { ...d.scoring, shrinkOnHit } }))
            }
            label="Shrink on hit"
            description="For multi-HP targets"
          />
        </div>
        <CustomButton variant="primary" className="px-6 py-2.5" onClick={launch}>
          Launch custom drill →
        </CustomButton>
      </div>
    </div>
  );
}
