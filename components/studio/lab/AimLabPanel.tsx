"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useRef, useState } from "react";
import CustomDrillBuilder from "@/components/studio/lab/CustomDrillBuilder";
import SensFinderCard from "@/components/studio/lab/SensFinderCard";
import {
  scenarioFromDrillSpec,
  type DrillSpec,
} from "@/lib/sensitivity/drill-engine";
import { getLabScenario, LAB_SCENARIOS, type LabScenarioSpec } from "@/lib/sensitivity/lab";
import {
  CURATED_PLAYLISTS,
  type AimPlaylist,
  type PlaylistStage,
} from "@/lib/sensitivity/playlists";
import {
  estimateBehavioralHints,
  type BehavioralProxyHints,
} from "@/lib/sensitivity/subjective-estimator";
import {
  completeStudioSession,
  createStudioSession,
  recordStudioTrial,
  submitSubjectiveReport,
} from "@/lib/sensitivity/studio-client";
import type {
  ExperimentSession,
  PlannedBlock,
  SensitivityConfig,
} from "@/lib/sensitivity/types";
import type { CompletedLabTrial } from "@/components/studio/lab/AimLabViewport";
import {
  CustomButton,
  CustomInput,
  CustomScale,
  CustomSegmented,
} from "@/components/studio/ui";

const AimLabViewport = dynamic(
  () => import("@/components/studio/lab/AimLabViewport"),
  {
    ssr: false,
    loading: () => (
      <div className="grid h-[520px] place-items-center rounded-2xl border border-[var(--line)] bg-[#151921] text-sm text-[var(--muted)]">
        Loading calibrated tactical range...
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
  adaptivePlaylist,
  launchRequest,
  onLaunchConsumed,
  onSessionDataChanged,
  onOpenCoach,
}: {
  profileId: string;
  activeConfig: SensitivityConfig | null;
  sensitivityHistory: SensitivityConfig[];
  adaptivePlaylist?: AimPlaylist | null;
  launchRequest?: AimPlaylist | null;
  onLaunchConsumed?: () => void;
  onSessionDataChanged: () => void;
  onOpenCoach?: () => void;
}) {
  const [labView, setLabView] = useState<"playlists" | "sens_finder" | "builder">("playlists");
  const [labMode, setLabMode] = useState<
    "idle" | "calibration" | "running" | "between_blocks" | "post_block"
  >("idle");
  const [activeSession, setActiveSession] = useState<ExperimentSession | null>(null);
  const [activePlaylist, setActivePlaylist] = useState<AimPlaylist | null>(null);
  const [overrideConfig, setOverrideConfig] = useState<SensitivityConfig | null>(null);
  const [playlistStageIdx, setPlaylistStageIdx] = useState(0);
  const [blockCursor, setBlockCursor] = useState(0);
  const [seed, setSeed] = useState("");
  const [savedCount, setSavedCount] = useState(0);
  const [failedCount, setFailedCount] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const [subRatings, setSubRatings] = useState<
    Record<"comfort" | "confidence" | "fatigue" | "familiarity", number | null>
  >({
    comfort: null,
    confidence: null,
    fatigue: null,
    familiarity: null,
  });
  const [aiHints, setAiHints] = useState<BehavioralProxyHints | null>(null);
  const [subNote, setSubNote] = useState("");

  const sessionRef = useRef<ExperimentSession | null>(null);
  const blockCursorRef = useRef(0);
  const playlistRef = useRef<AimPlaylist | null>(null);
  const playlistStageIdxRef = useRef(0);
  const overrideConfigRef = useRef<SensitivityConfig | null>(null);
  const collectedTrialsRef = useRef<
    Array<{ mode: "flick" | "tracking" | "switching" | "micro_adjust"; telemetry: CompletedLabTrial["telemetry"] }>
  >([]);

  const currentStage: PlaylistStage | null =
    activePlaylist?.stages[playlistStageIdx] ?? null;

  const activeCustomDrill: DrillSpec | null = currentStage?.customDrill ?? null;
  const selectedScenario: LabScenarioSpec =
    (activeCustomDrill ? scenarioFromDrillSpec(activeCustomDrill) : null) ??
    (currentStage ? getLabScenario(currentStage.scenarioId) : null) ??
    LAB_SCENARIOS[0];

  const activeTrialCount =
    currentStage?.trials ?? activeCustomDrill?.flow.trialCount ?? selectedScenario.trialsPerBlock;

  const currentPlannedBlock: PlannedBlock | null =
    activeSession?.blockOrder[blockCursor] ?? null;
  const activeBlockConfig: SensitivityConfig | null =
    overrideConfig ??
    (currentPlannedBlock
      ? sensitivityHistory.find((c) => c.id === currentPlannedBlock.sensitivityConfigId)
      : activeConfig) ??
    activeConfig;

  const startPlaylist = useCallback(
    async (playlist: AimPlaylist, configOverride?: SensitivityConfig) => {
      const runConfig = configOverride ?? activeConfig;
      if (!runConfig || !playlist.stages.length) return;
      setBusy(true);
      setError("");
      setNotice("");
      setSavedCount(0);
      setFailedCount(0);

      const uniqueScenarioIds = [...new Set(playlist.stages.map((s) => s.scenarioId))];
      const runSeed = `${Date.now()}-${playlist.id}`;
      const res = await createStudioSession({
        profileId,
        protocol: configOverride ? "adaptation_tracking" : "baseline",
        sensitivityConfigIds: [runConfig.id],
        scenarioIds: uniqueScenarioIds,
        seed: runSeed,
        includeWarmup: false,
        metadata: {
          warmupCompleted: true,
          environmentNotes: `${playlist.source === "ai_coach" ? "AI" : "Guided"} playlist: ${playlist.title} (${playlist.stages.length} stages) @ ${runConfig.valorantSensitivity} sens`,
        },
      });
      setBusy(false);

      if (!res.ok) {
        setError(res.error);
        return;
      }

      sessionRef.current = res.data.session;
      blockCursorRef.current = 0;
      playlistRef.current = playlist;
      playlistStageIdxRef.current = 0;
      overrideConfigRef.current = configOverride ?? null;
      collectedTrialsRef.current = [];
      setAiHints(null);

      setOverrideConfig(configOverride ?? null);
      setActiveSession(res.data.session);
      setActivePlaylist(playlist);
      setPlaylistStageIdx(0);
      setBlockCursor(0);
      setSeed(runSeed);
      setLabMode("running");
    },
    [activeConfig, profileId],
  );

  const launchCustomDrill = useCallback(
    async (drill: DrillSpec) => {
      const playlist: AimPlaylist = {
        id: drill.id,
        title: drill.label,
        subtitle: drill.description,
        source: "curated",
        estimatedMinutes: 1,
        rationale: drill.description,
        stages: [
          {
            scenarioId: drill.id,
            trials: drill.flow.trialCount,
            focusCue: drill.description,
            customDrill: drill,
          },
        ],
      };
      await startPlaylist(playlist);
    },
    [startPlaylist],
  );

  // Auto-launch requested playlist when triggered from Studio Home or AI Coach
  useEffect(() => {
    if (launchRequest && activeConfig && labMode === "idle") {
      onLaunchConsumed?.();
      // eslint-disable-next-line react-hooks/set-state-in-effect
      void startPlaylist(launchRequest);
    }
  }, [launchRequest, activeConfig, labMode, onLaunchConsumed, startPlaylist]);

  const handleTrialComplete = useCallback(
    async (trial: CompletedLabTrial) => {
      const session = sessionRef.current;
      const block = session?.blockOrder[blockCursorRef.current];
      const pl = playlistRef.current;
      const st = pl?.stages[playlistStageIdxRef.current];
      const scen =
        (st?.customDrill ? scenarioFromDrillSpec(st.customDrill) : null) ??
        (st ? getLabScenario(st.scenarioId) : null) ??
        selectedScenario;
      if (!session || !block) return;

      const res = await recordStudioTrial({
        profileId,
        sessionId: session.id,
        sensitivityConfigId: overrideConfigRef.current?.id ?? block.sensitivityConfigId,
        scenarioId: st?.scenarioId ?? scen.id,
        mode: scen.mode,
        engagementType: scen.engagementType,
        distanceBand: scen.distanceBand,
        blockRole: block.blockRole,
        blockIndex: pl ? playlistStageIdxRef.current : block.blockIndex,
        trialIndex: trial.trialIndex,
        isCarryoverWindow: trial.trialIndex < block.carryoverTrialCount,
        telemetry: trial.telemetry,
      });
      if (res.ok) {
        collectedTrialsRef.current.push({ mode: scen.mode, telemetry: trial.telemetry });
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
    document.exitPointerLock?.();
    if (!session) return;

    const pl = playlistRef.current;
    if (pl) {
      const nextStage = playlistStageIdxRef.current + 1;
      if (nextStage < pl.stages.length) {
        playlistStageIdxRef.current = nextStage;
        setPlaylistStageIdx(nextStage);
        setLabMode("between_blocks");
        onSessionDataChanged();
        return;
      }
    }

    await completeStudioSession({ profileId, sessionId: session.id });
    setAiHints(estimateBehavioralHints({ trials: collectedTrialsRef.current }));
    setLabMode("post_block");
    onSessionDataChanged();
  }, [profileId, onSessionDataChanged]);

  async function handlePostBlockSubjective(event: React.FormEvent<HTMLFormElement>, openCoachAfter: boolean) {
    event.preventDefault();
    setBusy(true);
    setError("");
    const unconfirmed: string[] = [];
    const pick = (key: "comfort" | "confidence" | "fatigue" | "familiarity") => {
      if (subRatings[key] !== null) return subRatings[key];
      if (aiHints) {
        unconfirmed.push(`${key}=${aiHints[key]}`);
        return aiHints[key];
      }
      return null;
    };
    const finalNote = [
      subNote.trim(),
      unconfirmed.length
        ? `[AI behavioral proxy used for unconfirmed: ${unconfirmed.join(", ")}]`
        : "",
    ]
      .filter(Boolean)
      .join(" ");

    const res = await submitSubjectiveReport({
      profileId,
      sessionId: activeSession?.id ?? null,
      sensitivityConfigId: overrideConfig?.id ?? activeConfig?.id ?? null,
      phase: "post_session",
      comfort: pick("comfort"),
      confidence: pick("confidence"),
      fatigue: pick("fatigue"),
      familiarity: pick("familiarity"),
      notes: finalNote || null,
    });
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setSubRatings({ comfort: null, confidence: null, fatigue: null, familiarity: null });
    setAiHints(null);
    setSubNote("");
    setNotice("Session telemetry and separate self-report saved.");
    setLabMode("idle");
    setActiveSession(null);
    setActivePlaylist(null);
    setOverrideConfig(null);
    overrideConfigRef.current = null;
    sessionRef.current = null;
    playlistRef.current = null;
    onSessionDataChanged();
    if (openCoachAfter) {
      onOpenCoach?.();
    }
  }

  if (!activeConfig) {
    return (
      <section className="glass rounded-2xl p-8 text-center space-y-2">
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[var(--accent)]">
          3D Aim Lab
        </p>
        <h3 className="display text-2xl font-semibold">Add your current sensitivity first</h3>
        <p className="mx-auto max-w-md text-sm text-[var(--muted)]">
          The range calibrates mouse movement to VALORANT&apos;s exact 0.07 deg/count rotation.
        </p>
      </section>
    );
  }

  const allPlaylists: AimPlaylist[] = adaptivePlaylist
    ? [adaptivePlaylist, ...CURATED_PLAYLISTS]
    : CURATED_PLAYLISTS;

  return (
    <div className="space-y-5">
      {labMode === "idle" && (
        <section className="glass rounded-2xl p-6 space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="w-full max-w-md">
              <CustomSegmented
                value={labView}
                options={[
                  { value: "playlists", label: "Playlists" },
                  { value: "sens_finder", label: "AI Sens Finder" },
                  { value: "builder", label: "Custom Builder" },
                ]}
                onChange={setLabView}
              />
            </div>
            <CustomButton variant="secondary" className="py-2 text-xs" onClick={() => setLabMode("calibration")}>
              360° Calibration check
            </CustomButton>
          </div>

          {labView === "playlists" && (
            <div className="space-y-4">
              <div>
                <h3 className="display text-2xl font-semibold">Guided playlists & dynamic drills</h3>
                <p className="mt-1 text-sm text-[var(--muted)]">
                  One click walks you through calibrated drills, saves every raycast-verified trial, and feeds straight into the AI Coach.
                </p>
              </div>
              <div className="grid gap-4 md:grid-cols-2">
                {allPlaylists.map((pl) => {
                  const isHighlighted =
                    pl.id === "diagnostic_full_v1" ||
                    pl.id === "custom_engine_showcase_v1" ||
                    pl.source === "ai_coach" ||
                    pl.source === "deterministic";
                  return (
                    <article
                      key={pl.id}
                      className={`glass-hover flex flex-col justify-between gap-4 rounded-2xl border p-5 ${
                        isHighlighted
                          ? "border-[var(--accent)]/40 bg-[color-mix(in_srgb,var(--accent)_6%,rgba(0,0,0,0.2))]"
                          : "border-[var(--line)] bg-black/20"
                      }`}
                    >
                      <div className="space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-[10px] font-semibold uppercase tracking-[0.16em] text-[var(--accent)]">
                            {pl.source === "ai_coach"
                              ? "AI Generated"
                              : pl.source === "deterministic"
                                ? "Tailored to your data"
                                : pl.id === "diagnostic_full_v1"
                                  ? "Recommended baseline"
                                  : pl.id === "custom_engine_showcase_v1"
                                    ? "New Engine Showcase"
                                    : "Curated playlist"}
                          </span>
                          <span className="rounded-md border border-[var(--line)] bg-black/30 px-2 py-0.5 text-[10px] text-[var(--muted)] tabular-nums">
                            {pl.stages.length} stages · ~{pl.estimatedMinutes} min
                          </span>
                        </div>
                        <h4 className="display text-lg font-semibold">{pl.title}</h4>
                        <p className="text-xs text-[var(--muted)]">{pl.rationale}</p>
                        <div className="flex flex-wrap gap-1.5 pt-1">
                          {pl.stages.map((st, idx) => {
                            const spec = st.customDrill ?? getLabScenario(st.scenarioId);
                            return (
                              <span
                                key={`${pl.id}-${idx}-${st.scenarioId}`}
                                className="rounded-md border border-[var(--line)] bg-white/5 px-2 py-0.5 text-[10px] text-[var(--text)]"
                              >
                                {spec?.label.split(" (")[0] ?? st.scenarioId} ({st.trials})
                              </span>
                            );
                          })}
                        </div>
                      </div>
                      <CustomButton
                        variant={isHighlighted ? "primary" : "secondary"}
                        disabled={busy}
                        onClick={() => void startPlaylist(pl)}
                        className="w-full"
                      >
                        {pl.id === "diagnostic_full_v1" ? "Start Guided Diagnostic →" : "Play playlist →"}
                      </CustomButton>
                    </article>
                  );
                })}
              </div>
            </div>
          )}

          {labView === "sens_finder" && (
            <SensFinderCard
              profileId={profileId}
              activeConfig={activeConfig}
              onLaunchSensRound={(pl, cfg) => void startPlaylist(pl, cfg)}
              onConfigChanged={onSessionDataChanged}
            />
          )}

          {labView === "builder" && (
            <CustomDrillBuilder onLaunchDrill={(d) => void launchCustomDrill(d)} />
          )}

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
      )}

      {labMode === "between_blocks" && activeSession && activeBlockConfig && (
        <section className="glass hero-card rounded-2xl p-6 space-y-4">
          {activePlaylist && currentStage ? (
            <>
              <div className="flex items-center justify-between gap-3">
                <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[var(--accent)]">
                  {activePlaylist.title} · Stage {playlistStageIdx + 1} of {activePlaylist.stages.length}
                </p>
                <span className="text-xs text-[var(--muted)] tabular-nums">
                  {savedCount} trials saved · {activeBlockConfig.valorantSensitivity} sens
                </span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                <div
                  className="h-full rounded-full bg-[linear-gradient(90deg,var(--accent),var(--accent-2))]"
                  style={{ width: `${(playlistStageIdx / activePlaylist.stages.length) * 100}%` }}
                />
              </div>
              <h4 className="display text-2xl font-semibold">
                Next: {activeCustomDrill?.label ?? selectedScenario.label}
              </h4>
              <p className="text-sm text-[var(--muted)]">Focus cue: {currentStage.focusCue}</p>
              <CustomButton variant="primary" onClick={() => setLabMode("running")}>
                Start stage {playlistStageIdx + 1} →
              </CustomButton>
            </>
          ) : null}
        </section>
      )}

      {(labMode === "calibration" || labMode === "running") && activeBlockConfig && (
        <div className="space-y-2">
          {labMode === "running" && activePlaylist && currentStage && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--line)] bg-black/25 px-4 py-2 text-xs">
              <span>
                <strong className="text-[var(--accent)]">
                  Stage {playlistStageIdx + 1}/{activePlaylist.stages.length}
                </strong>{" "}
                · {activeCustomDrill?.label ?? selectedScenario.label} @ {activeBlockConfig.valorantSensitivity} sens
              </span>
              <span className="tabular-nums text-[var(--muted)]">
                {savedCount} saved{failedCount > 0 ? ` (${failedCount} failed)` : ""}
              </span>
            </div>
          )}

          <AimLabViewport
            key={`${activeSession?.id ?? "cal"}-${activePlaylist ? playlistStageIdx : blockCursor}`}
            mode={labMode === "calibration" ? "calibration" : "scenario"}
            scenario={labMode === "running" ? selectedScenario : null}
            drill={labMode === "running" ? activeCustomDrill : null}
            seed={seed ? `${seed}-s${activePlaylist ? playlistStageIdx : blockCursor}` : "calibration"}
            valorantSensitivity={activeBlockConfig.valorantSensitivity}
            dpi={activeBlockConfig.dpi}
            totalTrials={activeTrialCount}
            autoMaximize
            onTrialComplete={handleTrialComplete}
            onBlockComplete={handleBlockComplete}
            onExit={() => {
              document.exitPointerLock?.();
              if (document.fullscreenElement) {
                void document.exitFullscreen?.().catch(() => undefined);
              }
              if (labMode === "running") void handleBlockComplete();
              else setLabMode("idle");
            }}
          />
        </div>
      )}

      {labMode === "post_block" && (
        <form
          onSubmit={(e) => void handlePostBlockSubjective(e, false)}
          className="glass hero-card rounded-2xl p-6 space-y-5"
        >
          <div className="space-y-1">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[var(--good)]">
              Complete — {savedCount} trial{savedCount === 1 ? "" : "s"} saved ({activeBlockConfig?.valorantSensitivity} sens)
            </p>
            <h4 className="display mt-1 text-2xl font-semibold">Confirm how that felt</h4>
            <p className="mt-1 text-sm text-[var(--muted)]">
              <span className="font-semibold text-[#2ee6c8]">Cyan bars</span> are AI behavioral starting hints estimated from your mouse telemetry. Click any bar to set your own rating in <span className="font-semibold text-[var(--accent)]">crimson</span>.
            </p>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {SCALE_KEYS.map((dim) => (
              <CustomScale
                key={dim.key}
                label={dim.label}
                value={subRatings[dim.key]}
                aiHint={aiHints?.[dim.key] ?? null}
                aiReason={aiHints?.reasons[dim.key]}
                compact
                onChange={(v) => setSubRatings((prev) => ({ ...prev, [dim.key]: v }))}
              />
            ))}
          </div>

          <CustomInput
            label="Shooting experience / tension / flinch note (optional)"
            value={subNote}
            onChange={setSubNote}
            placeholder="e.g., tensed on reversals, felt smooth on head-level peeks..."
          />

          <div className="flex flex-wrap gap-3">
            <CustomButton
              variant="primary"
              disabled={busy}
              onClick={() => {
                const fakeEvent = { preventDefault() {} } as React.FormEvent<HTMLFormElement>;
                void handlePostBlockSubjective(fakeEvent, true);
              }}
            >
              {busy ? "Saving..." : "Save & Get AI Diagnosis →"}
            </CustomButton>
            <CustomButton type="submit" variant="secondary" disabled={busy}>
              Save only
            </CustomButton>
            <CustomButton
              variant="ghost"
              onClick={() => {
                setLabMode("idle");
                setActiveSession(null);
                setActivePlaylist(null);
                setOverrideConfig(null);
                overrideConfigRef.current = null;
                sessionRef.current = null;
                playlistRef.current = null;
                setNotice("Objective session saved.");
              }}
            >
              Skip
            </CustomButton>
          </div>
        </form>
      )}
    </div>
  );
}
