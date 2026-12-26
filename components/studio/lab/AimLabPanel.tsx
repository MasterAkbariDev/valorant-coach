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
  ExperimentProtocol,
  ExperimentSession,
  PlannedBlock,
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
  sensitivityHistory,
  onSessionDataChanged,
}: {
  profileId: string;
  activeConfig: SensitivityConfig | null;
  sensitivityHistory: SensitivityConfig[];
  onSessionDataChanged: () => void;
}) {
  const [selectedScenarioId, setSelectedScenarioId] = useState(LAB_SCENARIOS[2].id);
  const [protocol, setProtocol] = useState<ExperimentProtocol>("baseline");
  const [candidateConfigId, setCandidateConfigId] = useState<string>("");
  const [includeWarmup, setIncludeWarmup] = useState(false);

  const [labMode, setLabMode] = useState<
    "idle" | "calibration" | "running" | "between_blocks" | "post_block"
  >("idle");
  const [activeSession, setActiveSession] = useState<ExperimentSession | null>(null);
  const [blockCursor, setBlockCursor] = useState(0);
  const [seed, setSeed] = useState("");
  const [savedCount, setSavedCount] = useState(0);
  const [failedCount, setFailedCount] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  // Separate post-block subjective check-in ratings
  const [subRatings, setSubRatings] = useState<
    Record<"comfort" | "confidence" | "fatigue" | "familiarity", number | null>
  >({
    comfort: null,
    confidence: null,
    fatigue: null,
    familiarity: null,
  });
  const [subNote, setSubNote] = useState("");

  const sessionRef = useRef<ExperimentSession | null>(null);
  const blockCursorRef = useRef(0);

  const selectedScenario: LabScenarioSpec =
    LAB_SCENARIOS.find((s) => s.id === selectedScenarioId) ?? LAB_SCENARIOS[0];

  const candidateOptions = sensitivityHistory.filter(
    (c) => activeConfig && c.id !== activeConfig.id,
  );
  const currentPlannedBlock: PlannedBlock | null =
    activeSession?.blockOrder[blockCursor] ?? null;
  const activeBlockConfig: SensitivityConfig | null =
    (currentPlannedBlock
      ? sensitivityHistory.find((c) => c.id === currentPlannedBlock.sensitivityConfigId)
      : activeConfig) ?? activeConfig;

  const handleStartSession = useCallback(async () => {
    if (!activeConfig) return;
    if (protocol === "controlled_comparison") {
      if (!candidateConfigId || candidateConfigId === activeConfig.id) {
        setError("Select a different candidate sensitivity configuration for controlled comparison.");
        return;
      }
    }

    setBusy(true);
    setError("");
    setNotice("");
    setSavedCount(0);
    setFailedCount(0);

    const runSeed = `${Date.now()}-${selectedScenario.id}`;
    const configIds =
      protocol === "controlled_comparison" && candidateConfigId
        ? [activeConfig.id, candidateConfigId]
        : [activeConfig.id];

    const res = await createStudioSession({
      profileId,
      protocol,
      sensitivityConfigIds: configIds,
      scenarioIds: [selectedScenario.id],
      seed: runSeed,
      includeWarmup,
      metadata: {
        warmupCompleted: protocol !== "baseline" || includeWarmup,
        environmentNotes:
          protocol === "controlled_comparison"
            ? "3D Aim Lab counterbalanced ABBA comparison (0.07 deg/count, 103° hFOV)"
            : "3D Aim Lab session (0.07 deg/count, 103° hFOV)",
      },
    });
    setBusy(false);

    if (!res.ok) {
      setError(res.error);
      return;
    }

    sessionRef.current = res.data.session;
    blockCursorRef.current = 0;
    setActiveSession(res.data.session);
    setBlockCursor(0);
    setSeed(runSeed);
    setLabMode("running");
  }, [activeConfig, candidateConfigId, includeWarmup, profileId, protocol, selectedScenario.id]);

  const handleTrialComplete = useCallback(
    async (trial: CompletedLabTrial) => {
      const session = sessionRef.current;
      const block = session?.blockOrder[blockCursorRef.current];
      if (!session || !block) return;

      const res = await recordStudioTrial({
        profileId,
        sessionId: session.id,
        sensitivityConfigId: block.sensitivityConfigId,
        scenarioId: selectedScenario.id,
        mode: selectedScenario.mode,
        engagementType: selectedScenario.engagementType,
        distanceBand: selectedScenario.distanceBand,
        blockRole: block.blockRole,
        blockIndex: block.blockIndex,
        trialIndex: trial.trialIndex,
        isCarryoverWindow: trial.trialIndex < block.carryoverTrialCount,
        telemetry: trial.telemetry,
      });
      if (res.ok) {
        setSavedCount((c) => c + 1);
      } else {
        setFailedCount((c) => c + 1);
        setError(`Trial ${trial.trialIndex + 1} failed to save: ${res.error}`);
      }
    },
    [profileId, selectedScenario],
  );

  const handleBlockComplete = useCallback(async () => {
    const session = sessionRef.current;
    if (document.pointerLockElement) {
      document.exitPointerLock?.();
    }
    if (!session) return;

    const nextCursor = blockCursorRef.current + 1;
    if (nextCursor < session.blockOrder.length) {
      blockCursorRef.current = nextCursor;
      setBlockCursor(nextCursor);
      setLabMode("between_blocks");
      onSessionDataChanged();
      return;
    }

    await completeStudioSession({ profileId, sessionId: session.id });
    setLabMode("post_block");
    onSessionDataChanged();
  }, [profileId, onSessionDataChanged]);

  async function handlePostBlockSubjective(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    const res = await submitSubjectiveReport({
      profileId,
      sessionId: activeSession?.id ?? null,
      sensitivityConfigId:
        activeSession?.protocol === "controlled_comparison"
          ? null
          : activeConfig?.id ?? null,
      phase: "post_session",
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
    setNotice("Session telemetry and separate post-session self-report saved.");
    setLabMode("idle");
    setActiveSession(null);
    sessionRef.current = null;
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
              Calibrated 3D Aim Laboratory
            </p>
            <h3 className="display mt-1 text-xl font-semibold">{selectedScenario.label}</h3>
            <p className="mt-1 max-w-2xl text-sm text-[var(--muted)]">
              {selectedScenario.description}
            </p>
          </div>
          <button
            type="button"
            className={`nav-pill ${labMode === "calibration" ? "nav-pill-active" : ""}`}
            onClick={() => setLabMode((m) => (m === "calibration" ? "idle" : "calibration"))}
            disabled={labMode === "running"}
          >
            {labMode === "calibration" ? "Exit calibration" : "360° Calibration check"}
          </button>
        </div>

        <div className="grid gap-4 md:grid-cols-[1fr_auto_auto] md:items-end">
          <label className="block space-y-1.5">
            <span className="text-xs uppercase tracking-[0.14em] text-[var(--muted)]">Scenario</span>
            <select
              value={selectedScenarioId}
              onChange={(e) => setSelectedScenarioId(e.target.value)}
              disabled={labMode === "running" || labMode === "between_blocks"}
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
              disabled={labMode === "running" || labMode === "between_blocks"}
              className="rounded-xl border border-[var(--line)] bg-[#0f131b] px-3.5 py-2.5 text-sm outline-none focus:border-[var(--accent)]"
            >
              <option value="baseline">Baseline</option>
              <option value="controlled_comparison">Controlled comparison (ABBA)</option>
              <option value="adaptation_tracking">Adaptation tracking</option>
              <option value="retention_check">Retention check</option>
              <option value="validation">Validation</option>
            </select>
          </label>

          <button
            type="button"
            disabled={busy || labMode === "running" || labMode === "between_blocks"}
            onClick={() => void handleStartSession()}
            className="btn-primary rounded-xl px-5 py-2.5 text-sm"
          >
            {busy ? "Starting..." : protocol === "controlled_comparison" ? "Start ABBA session" : "Start block"}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-4">
          {protocol === "controlled_comparison" && (
            <label className="block space-y-1">
              <span className="text-xs uppercase tracking-[0.14em] text-[var(--muted)]">
                Candidate sensitivity (vs active {activeConfig.valorantSensitivity})
              </span>
              <select
                value={candidateConfigId}
                onChange={(e) => setCandidateConfigId(e.target.value)}
                disabled={labMode === "running" || labMode === "between_blocks"}
                className="rounded-xl border border-[var(--line)] bg-[#0f131b] px-3.5 py-2 text-sm outline-none focus:border-[var(--accent)]"
              >
                <option value="">Select candidate from history...</option>
                {candidateOptions.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.valorantSensitivity} sens ({c.derived.edpi} eDPI · {c.derived.cmPer360} cm/360°)
                  </option>
                ))}
              </select>
              {!candidateOptions.length && (
                <span className="stat-hint block">
                  Add a second entry under Sensitivity history first to run a controlled comparison.
                </span>
              )}
            </label>
          )}

          <label className="flex items-center gap-2 text-xs text-[var(--muted)] cursor-pointer pt-4">
            <input
              type="checkbox"
              checked={includeWarmup}
              onChange={(e) => setIncludeWarmup(e.target.checked)}
              disabled={labMode === "running" || labMode === "between_blocks"}
              className="accent-[var(--accent)]"
            />
            Include excluded warmup block first
          </label>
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
            <dt className="uppercase tracking-[0.12em] text-[var(--muted)]">Active block sens</dt>
            <dd className="mt-1 font-semibold tabular-nums">
              {activeBlockConfig?.valorantSensitivity} ({activeBlockConfig?.derived.cmPer360} cm/360°)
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

      {labMode === "between_blocks" && activeSession && currentPlannedBlock && activeBlockConfig && (
        <section className="glass hero-card rounded-2xl p-6 space-y-4">
          <p className="text-xs font-medium uppercase tracking-[0.18em] text-[var(--accent)]">
            Block {blockCursor + 1} of {activeSession.blockOrder.length} ready
          </p>
          <h4 className="display text-xl font-semibold">
            Next block: {currentPlannedBlock.blockRole} — {activeBlockConfig.valorantSensitivity} sens ({activeBlockConfig.derived.cmPer360} cm/360°)
          </h4>
          <p className="text-sm text-[var(--muted)]">
            Take a short rest break if needed. The 3D viewport automatically applies the exact block sensitivity via 0.07 deg/count raw deltas.
            {currentPlannedBlock.carryoverTrialCount > 0
              ? ` First ${currentPlannedBlock.carryoverTrialCount} trials are automatically flagged as carryover-exposed and excluded from steady-state comparisons.`
              : ""}
          </p>
          <button
            type="button"
            className="btn-primary rounded-xl px-5 py-2.5 text-sm"
            onClick={() => setLabMode("running")}
          >
            Start block {blockCursor + 1}
          </button>
        </section>
      )}

      {(labMode === "calibration" || labMode === "running") && activeBlockConfig && (
        <div className="space-y-2">
          {labMode === "running" && activeSession && currentPlannedBlock && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--muted)] px-1">
              <span>
                Block {blockCursor + 1}/{activeSession.blockOrder.length} ·{" "}
                <strong className="text-[var(--text)] capitalize">{currentPlannedBlock.blockRole}</strong> ·{" "}
                {activeBlockConfig.valorantSensitivity} sens
                {currentPlannedBlock.carryoverTrialCount > 0
                  ? ` · ${currentPlannedBlock.carryoverTrialCount} carryover trial(s) flagged`
                  : ""}
              </span>
              <span className="tabular-nums">
                Saved trials: {savedCount}
                {failedCount > 0 ? ` (${failedCount} failed)` : ""}
              </span>
            </div>
          )}

          <AimLabViewport
            key={`${activeSession?.id ?? "cal"}-${blockCursor}`}
            mode={labMode === "calibration" ? "calibration" : "scenario"}
            scenario={labMode === "running" ? selectedScenario : null}
            seed={seed ? `${seed}-b${blockCursor}` : "calibration"}
            valorantSensitivity={activeBlockConfig.valorantSensitivity}
            dpi={activeBlockConfig.dpi}
            totalTrials={selectedScenario.trialsPerBlock}
            onTrialComplete={handleTrialComplete}
            onBlockComplete={handleBlockComplete}
          />

          {labMode === "running" && (
            <div className="flex justify-end">
              <button
                type="button"
                className="nav-pill text-xs"
                onClick={() => void handleBlockComplete()}
              >
                Finish current block
              </button>
            </div>
          )}
        </div>
      )}

      {labMode === "post_block" && (
        <form onSubmit={handlePostBlockSubjective} className="glass hero-card rounded-2xl p-6 space-y-5">
          <div>
            <p className="text-xs font-medium uppercase tracking-[0.18em] text-[var(--good)]">
              Session finished — {savedCount} trial{savedCount === 1 ? "" : "s"} recorded
            </p>
            <h4 className="display mt-1 text-xl font-semibold">
              Optional post-session subjective check-in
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
                setActiveSession(null);
                sessionRef.current = null;
                setNotice("Objective session saved without subjective check-in.");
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
