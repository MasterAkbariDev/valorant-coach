"use client";

import dynamic from "next/dynamic";
import { useCallback, useRef, useState } from "react";
import { LAB_SCENARIOS, type LabScenarioSpec } from "@/lib/sensitivity/lab";
import {
  completeStudioSession,
  createStudioSession,
  recordStudioTrial,
  submitSubjectiveReport,
} from "@/lib/sensitivity/studio-client";
import type {
  BlockRole,
  ExperimentProtocol,
  SensitivityConfig,
} from "@/lib/sensitivity/types";
import type { CompletedLabTrial } from "@/components/studio/lab/AimLabViewport";

const AimLabViewport = dynamic(
  () => import("@/components/studio/lab/AimLabViewport"),
  {
    ssr: false,
    loading: () => (
      <div className="grid h-[460px] place-items-center rounded-2xl border border-[var(--line)] bg-black/30 text-sm text-[var(--muted)]">
        Loading calibrated 3D viewport...
      </div>
    ),
  },
);

const SCALE_KEYS = [
  { key: "comfort" as const, label: "Comfort" },
  { key: "confidence" as const, label: "Confidence" },
  { key: "fatigue" as const, label: "Fatigue" },
  { key: "familiarity" as const, label: "Familiarity" },
];

export default function AimLabPanel({
  profileId,
  activeConfig,
  onSessionDataChanged,
}: {
  profileId: string;
  activeConfig: SensitivityConfig | null;
  onSessionDataChanged: () => void;
}) {
  const [selectedScenarioId, setSelectedScenarioId] = useState(LAB_SCENARIOS[2].id);
  const [protocol, setProtocol] = useState<ExperimentProtocol>("baseline");
  const [labMode, setLabMode] = useState<"idle" | "calibration" | "running" | "post_block">("idle");
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [seed, setSeed] = useState("");
  const [savedCount, setSavedCount] = useState(0);
  const [failedCount, setFailedCount] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  // Separate post-block subjective check-in ratings
  const [subRatings, setSubRatings] = useState<Record<"comfort" | "confidence" | "fatigue" | "familiarity", number | null>>({
    comfort: null,
    confidence: null,
    fatigue: null,
    familiarity: null,
  });
  const [subNote, setSubNote] = useState("");

  const sessionIdRef = useRef<string | null>(null);
  const selectedScenario: LabScenarioSpec =
    LAB_SCENARIOS.find((s) => s.id === selectedScenarioId) ?? LAB_SCENARIOS[0];

  const handleStartBlock = useCallback(async () => {
    if (!activeConfig) return;
    setBusy(true);
    setError("");
    setNotice("");
    setSavedCount(0);
    setFailedCount(0);

    const runSeed = `${Date.now()}-${selectedScenario.id}`;
    const res = await createStudioSession({
      profileId,
      protocol,
      sensitivityConfigIds: [activeConfig.id],
      scenarioIds: [selectedScenario.id],
      seed: runSeed,
      includeWarmup: false,
      metadata: {
        warmupCompleted: protocol !== "baseline",
        environmentNotes: "3D Aim Lab MVP (VALORANT 0.07 deg/count, 103° hFOV)",
      },
    });
    setBusy(false);

    if (!res.ok) {
      setError(res.error);
      return;
    }

    sessionIdRef.current = res.data.session.id;
    setActiveSessionId(res.data.session.id);
    setSeed(runSeed);
    setLabMode("running");
  }, [activeConfig, profileId, protocol, selectedScenario.id]);

  const handleTrialComplete = useCallback(
    async (trial: CompletedLabTrial) => {
      const sessionId = sessionIdRef.current;
      if (!sessionId || !activeConfig) return;
      const blockRole: BlockRole =
        protocol === "retention_check"
          ? "retention"
          : protocol === "validation"
            ? "validation"
            : "primary";

      const res = await recordStudioTrial({
        profileId,
        sessionId,
        sensitivityConfigId: activeConfig.id,
        scenarioId: selectedScenario.id,
        mode: selectedScenario.mode,
        engagementType: selectedScenario.engagementType,
        distanceBand: selectedScenario.distanceBand,
        blockRole,
        blockIndex: 0,
        trialIndex: trial.trialIndex,
        isCarryoverWindow: false,
        telemetry: trial.telemetry,
      });
      if (res.ok) {
        setSavedCount((c) => c + 1);
      } else {
        setFailedCount((c) => c + 1);
        setError(`Trial ${trial.trialIndex + 1} failed to save: ${res.error}`);
      }
    },
    [activeConfig, profileId, protocol, selectedScenario],
  );

  const handleBlockComplete = useCallback(async () => {
    const sessionId = sessionIdRef.current;
    if (document.pointerLockElement) {
      document.exitPointerLock?.();
    }
    if (sessionId) {
      await completeStudioSession({ profileId, sessionId });
    }
    setLabMode("post_block");
    onSessionDataChanged();
  }, [profileId, onSessionDataChanged]);

  async function handlePostBlockSubjective(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    const res = await submitSubjectiveReport({
      profileId,
      sessionId: activeSessionId,
      sensitivityConfigId: activeConfig?.id ?? null,
      phase: "post_block",
      comfort: subRatings.comfort,
      confidence: subRatings.confidence,
      fatigue: subRatings.fatigue,
      familiarity: subRatings.familiarity,
      notes: subNote.trim() || null,
    });
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setSubRatings({ comfort: null, confidence: null, fatigue: null, familiarity: null });
    setSubNote("");
    setNotice("Block telemetry and separate post-block self-report saved.");
    setLabMode("idle");
    onSessionDataChanged();
  }

  if (!activeConfig) {
    return (
      <section className="glass rounded-2xl p-6 space-y-2">
        <p className="text-xs font-medium uppercase tracking-[0.18em] text-[var(--accent)]">
          3D Aim Laboratory
        </p>
        <h3 className="display text-xl font-semibold">Add a sensitivity configuration first</h3>
        <p className="text-sm text-[var(--muted)]">
          Calibration requires an active VALORANT sensitivity configuration so camera rotation matches 0.07 deg/count accurately.
        </p>
      </section>
    );
  }

  return (
    <div className="space-y-6">
      <section className="glass rounded-2xl p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-xs font-medium uppercase tracking-[0.18em] text-[var(--accent)]">
              Calibrated 3D Aim Laboratory (MVP)
            </p>
            <h3 className="display mt-1 text-xl font-semibold">
              {selectedScenario.label}
            </h3>
            <p className="mt-1 max-w-2xl text-sm text-[var(--muted)]">
              {selectedScenario.description}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className={`nav-pill ${labMode === "calibration" ? "nav-pill-active" : ""}`}
              onClick={() => setLabMode((m) => (m === "calibration" ? "idle" : "calibration"))}
              disabled={labMode === "running"}
            >
              {labMode === "calibration" ? "Exit calibration" : "360° Calibration check"}
            </button>
          </div>
        </div>

        <div className="grid gap-4 md:grid-cols-[1fr_auto_auto] md:items-end">
          <label className="block space-y-1.5">
            <span className="text-xs uppercase tracking-[0.14em] text-[var(--muted)]">Scenario</span>
            <select
              value={selectedScenarioId}
              onChange={(e) => setSelectedScenarioId(e.target.value)}
              disabled={labMode === "running"}
              className="w-full rounded-xl border border-[var(--line)] bg-[#0f131b] px-3.5 py-2.5 text-sm outline-none focus:border-[var(--accent)]"
            >
              {LAB_SCENARIOS.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label} — {s.targetRangeM}m · {s.trialsPerBlock} trials
                </option>
              ))}
            </select>
          </label>

          <label className="block space-y-1.5">
            <span className="text-xs uppercase tracking-[0.14em] text-[var(--muted)]">Protocol</span>
            <select
              value={protocol}
              onChange={(e) => setProtocol(e.target.value as ExperimentProtocol)}
              disabled={labMode === "running"}
              className="rounded-xl border border-[var(--line)] bg-[#0f131b] px-3.5 py-2.5 text-sm outline-none focus:border-[var(--accent)]"
            >
              <option value="baseline">Baseline</option>
              <option value="adaptation_tracking">Adaptation tracking</option>
              <option value="retention_check">Retention check</option>
              <option value="validation">Validation</option>
            </select>
          </label>

          <button
            type="button"
            disabled={busy || labMode === "running"}
            onClick={() => void handleStartBlock()}
            className="btn-primary rounded-xl px-5 py-2.5 text-sm"
          >
            {busy ? "Starting..." : "Start block"}
          </button>
        </div>

        <dl className="grid gap-3 sm:grid-cols-4 text-xs">
          <div className="rounded-xl border border-[var(--line)] bg-black/20 p-3">
            <dt className="uppercase tracking-[0.12em] text-[var(--muted)]">Target range</dt>
            <dd className="mt-1 font-semibold">
              {selectedScenario.targetRangeM}m ({selectedScenario.distanceBand})
            </dd>
          </div>
          <div className="rounded-xl border border-[var(--line)] bg-black/20 p-3">
            <dt className="uppercase tracking-[0.12em] text-[var(--muted)]">Angular size</dt>
            <dd className="mt-1 font-semibold tabular-nums">
              {selectedScenario.targetAngularSizeDeg}° diameter
            </dd>
          </div>
          <div className="rounded-xl border border-[var(--line)] bg-black/20 p-3">
            <dt className="uppercase tracking-[0.12em] text-[var(--muted)]">Move amplitude</dt>
            <dd className="mt-1 font-semibold tabular-nums">
              {selectedScenario.minAmplitudeDeg}°–{selectedScenario.maxAmplitudeDeg}°
            </dd>
          </div>
          <div className="rounded-xl border border-[var(--line)] bg-black/20 p-3">
            <dt className="uppercase tracking-[0.12em] text-[var(--muted)]">Active sens</dt>
            <dd className="mt-1 font-semibold tabular-nums">
              {activeConfig.valorantSensitivity} ({activeConfig.derived.cmPer360} cm/360°)
            </dd>
          </div>
        </dl>

        {error && (
          <p role="alert" className="rounded-xl border border-[var(--bad)]/40 bg-[var(--bad)]/10 px-4 py-2.5 text-sm text-[var(--bad)]">
            {error}
          </p>
        )}
        {notice && (
          <p className="rounded-xl border border-[var(--good)]/40 bg-[var(--good)]/10 px-4 py-2.5 text-sm text-[var(--good)]">
            {notice}
          </p>
        )}
      </section>

      {(labMode === "calibration" || labMode === "running") && (
        <div className="space-y-2">
          <AimLabViewport
            mode={labMode === "calibration" ? "calibration" : "scenario"}
            scenario={labMode === "running" ? selectedScenario : null}
            seed={seed || "calibration"}
            valorantSensitivity={activeConfig.valorantSensitivity}
            dpi={activeConfig.dpi}
            totalTrials={selectedScenario.trialsPerBlock}
            onTrialComplete={handleTrialComplete}
            onBlockComplete={handleBlockComplete}
          />
          {labMode === "running" && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--muted)]">
              <span className="tabular-nums">
                Saved trials: {savedCount} / {selectedScenario.trialsPerBlock}
                {failedCount > 0 ? ` (${failedCount} failed)` : ""}
              </span>
              <button
                type="button"
                className="nav-pill text-xs"
                onClick={() => void handleBlockComplete()}
              >
                End block early
              </button>
            </div>
          )}
        </div>
      )}

      {labMode === "post_block" && (
        <form onSubmit={handlePostBlockSubjective} className="glass hero-card rounded-2xl p-6 space-y-5">
          <div>
            <p className="text-xs font-medium uppercase tracking-[0.18em] text-[var(--good)]">
              Block finished — {savedCount} trial{savedCount === 1 ? "" : "s"} recorded
            </p>
            <h4 className="display mt-1 text-xl font-semibold">
              Optional post-block subjective check-in
            </h4>
            <p className="mt-1 text-sm text-[var(--muted)]">
              Stored separately from your objective telemetry so perception never contaminates raw measurements.
            </p>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {SCALE_KEYS.map((dim) => (
              <fieldset key={dim.key} className="rounded-xl border border-[var(--line)] bg-black/20 p-3 space-y-2">
                <legend className="px-1 text-xs font-semibold">{dim.label}</legend>
                <div className="flex flex-wrap gap-1">
                  {[1, 2, 3, 4, 5, 6, 7].map((v) => (
                    <button
                      key={v}
                      type="button"
                      aria-pressed={subRatings[dim.key] === v}
                      onClick={() =>
                        setSubRatings((prev) => ({
                          ...prev,
                          [dim.key]: prev[dim.key] === v ? null : v,
                        }))
                      }
                      className={`h-8 w-8 rounded-lg border text-xs font-semibold tabular-nums ${
                        subRatings[dim.key] === v
                          ? "border-[var(--accent)] bg-[var(--accent)]/20 text-[var(--text)]"
                          : "border-[var(--line)] bg-black/25 text-[var(--muted)]"
                      }`}
                    >
                      {v}
                    </button>
                  ))}
                </div>
              </fieldset>
            ))}
          </div>

          <input
            type="text"
            value={subNote}
            onChange={(e) => setSubNote(e.target.value)}
            placeholder="Optional context note (e.g., grip slip, distracted, cold hands)..."
            className="w-full rounded-xl border border-[var(--line)] bg-black/25 px-3.5 py-2 text-sm outline-none focus:border-[var(--accent)]"
          />

          <div className="flex flex-wrap gap-3">
            <button type="submit" disabled={busy} className="btn-primary rounded-xl px-5 py-2.5 text-sm">
              {busy ? "Saving..." : "Save check-in & finish"}
            </button>
            <button
              type="button"
              className="nav-pill"
              onClick={() => {
                setLabMode("idle");
                setNotice("Objective block saved without subjective check-in.");
              }}
            >
              Skip check-in
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
