"use client";

import { useEffect, useState } from "react";
import type { SensFinderCandidateSummary, SensFinderPlan } from "@/lib/sensitivity/ai-sens-finder";
import type { AimPlaylist } from "@/lib/sensitivity/playlists";
import {
  addSensitivityConfig,
  requestAiSensFinderRound,
} from "@/lib/sensitivity/studio-client";
import type { SensitivityConfig } from "@/lib/sensitivity/types";
import { CustomButton, CustomInput } from "@/components/studio/ui";

export default function SensFinderCard({
  profileId,
  activeConfig,
  onLaunchSensRound,
  onConfigChanged,
}: {
  profileId: string;
  activeConfig: SensitivityConfig;
  onLaunchSensRound: (playlist: AimPlaylist, config: SensitivityConfig) => void;
  onConfigChanged: () => void;
}) {
  const [goalNote, setGoalNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [busySec, setBusySec] = useState(0);
  const [applying, setApplying] = useState(false);

  useEffect(() => {
    if (!busy) return;
    const started = Date.now();
    const timer = setInterval(() => {
      setBusySec((Date.now() - started) / 1000);
    }, 200);
    return () => clearInterval(timer);
  }, [busy]);
  const [error, setError] = useState("");
  const [plan, setPlan] = useState<SensFinderPlan | null>(null);
  const [targetConfig, setTargetConfig] = useState<SensitivityConfig | null>(null);
  const [candidates, setCandidates] = useState<SensFinderCandidateSummary[]>([]);
  const [notice, setNotice] = useState("");

  async function handlePlanNext() {
    setBusy(true);
    setBusySec(0);
    setError("");
    setNotice("");
    const res = await requestAiSensFinderRound({
      profileId,
      goalNote: goalNote.trim() || null,
    });
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setPlan(res.data.plan);
    setTargetConfig(res.data.targetConfig);
    setCandidates(res.data.candidates);
  }

  async function handleApplyBest() {
    if (!plan) return;
    setApplying(true);
    setError("");
    const res = await addSensitivityConfig({
      profileId,
      valorantSensitivity: plan.bestSensitivitySoFar,
      dpi: activeConfig.dpi,
      scopedMultiplier: activeConfig.scopedMultiplier,
      source: "recommendation_applied",
      note: `Applied from AI Sens Finder (${plan.status}, confidence: ${plan.bestConfidence})`,
      setActive: true,
    });
    setApplying(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setNotice(`Active sensitivity updated to ${plan.bestSensitivitySoFar} sens.`);
    onConfigChanged();
  }

  const bracketSpan = plan ? Math.max(0.01, plan.bracketHigh - plan.bracketLow) : 1;
  const pct = (val: number) =>
    plan ? Math.max(0, Math.min(100, ((val - plan.bracketLow) / bracketSpan) * 100)) : 50;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1">
          <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-[var(--accent)]">
            AI Adaptive Search
          </p>
          <h3 className="display text-2xl font-semibold">AI Sensitivity Finder</h3>
          <p className="max-w-2xl text-xs text-[var(--muted)]">
            Not a hardcoded A/B test. The AI reads your live accuracy, overshoot, undershoot, tracking, fatigue, and mousepad space — decides how many rounds remain, picks the next sensitivity to probe, and designs custom 3D drills to expose the trade-off.
          </p>
        </div>
        <CustomButton variant="primary" disabled={busy} onClick={() => void handlePlanNext()}>
          {busy
            ? `Planning round... ${busySec.toFixed(1)}s`
            : plan
              ? "Plan next AI round"
              : "Ask AI to find my sens →"}
        </CustomButton>
      </div>

      <CustomInput
        label="Optional goal / feel note for the AI"
        value={goalNote}
        onChange={setGoalNote}
        placeholder="e.g., I feel shaky on long-range heads but love fast close-range 180s..."
      />

      {error && (
        <p role="alert" className="rounded-xl border border-[var(--bad)]/40 bg-[var(--bad)]/10 px-4 py-2.5 text-xs text-[var(--bad)]">
          {error}
        </p>
      )}
      {notice && (
        <p className="rounded-xl border border-[var(--good)]/40 bg-[var(--good)]/10 px-4 py-2.5 text-xs text-[var(--good)]">
          {notice}
        </p>
      )}

      {plan && targetConfig && (
        <div className="rounded-2xl border border-[var(--accent)]/40 bg-[color-mix(in_srgb,var(--accent)_6%,rgba(0,0,0,0.28))] p-5 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-full border border-[var(--accent)]/50 bg-[var(--accent)]/15 px-3 py-0.5 text-xs font-semibold uppercase tracking-wider text-[var(--accent)]">
                {plan.status}
              </span>
              <span className="rounded-full border border-[var(--line)] bg-black/30 px-3 py-0.5 text-xs text-[var(--muted)] tabular-nums">
                {plan.estimatedRoundsRemaining === 0
                  ? "Search converged"
                  : `~${plan.estimatedRoundsRemaining} round${plan.estimatedRoundsRemaining === 1 ? "" : "s"} left`}
              </span>
              <span className="text-[11px] text-[var(--muted)]">
                Best confidence: <strong className="text-[var(--text)] capitalize">{plan.bestConfidence}</strong> · {plan.model}
              </span>
            </div>
          </div>

          {/* Search Bracket Bar */}
          <div className="space-y-2">
            <div className="flex justify-between text-xs tabular-nums text-[var(--muted)]">
              <span>{plan.bracketLow} sens (low)</span>
              <span className="text-[var(--text)] font-semibold">
                Best so far: {plan.bestSensitivitySoFar} sens
              </span>
              <span>{plan.bracketHigh} sens (high)</span>
            </div>
            <div className="relative h-3 rounded-full bg-white/10">
              <div
                className="absolute top-1/2 h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-[var(--good)] shadow"
                style={{ left: `${pct(plan.bestSensitivitySoFar)}%` }}
                title={`Best so far: ${plan.bestSensitivitySoFar}`}
              />
              <div
                className="absolute top-1/2 h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-[#2ee6c8] shadow"
                style={{ left: `${pct(plan.nextSensitivity)}%` }}
                title={`Next test: ${plan.nextSensitivity}`}
              />
            </div>
            <div className="flex flex-wrap gap-4 text-[11px] text-[var(--muted)]">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-full bg-[var(--good)]" /> Best so far ({plan.bestSensitivitySoFar})
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-full bg-[#2ee6c8]" /> Next probe ({plan.nextSensitivity})
              </span>
            </div>
          </div>

          <p className="text-sm leading-relaxed">{plan.reasoning}</p>

          {plan.tradeoffs.length > 0 && (
            <ul className="list-disc pl-5 text-xs text-[var(--muted)] space-y-1">
              {plan.tradeoffs.map((t) => (
                <li key={t}>{t}</li>
              ))}
            </ul>
          )}

          {/* Custom Drills AI designed for this round */}
          <div className="space-y-2 border-t border-[var(--line)] pt-4">
            <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#2ee6c8]">
              AI-Designed Drills for {plan.nextSensitivity} sens ({targetConfig.derived.cmPer360} cm/360°)
            </p>
            <div className="flex flex-wrap gap-1.5">
              {plan.playlist.stages.map((st, idx) => (
                <span
                  key={`${st.scenarioId}-${idx}`}
                  className="rounded-lg border border-[var(--line)] bg-black/30 px-2.5 py-1 text-[11px] text-[var(--text)]"
                >
                  {st.customDrill?.label ?? st.scenarioId}{" "}
                  <span className="text-[var(--muted)]">
                    ({st.customDrill?.flow.endCondition === "timed" ? `${st.customDrill.flow.durationSec}s` : `${st.trials}t`})
                  </span>
                </span>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap gap-3">
            <CustomButton
              variant="primary"
              onClick={() => onLaunchSensRound(plan.playlist, targetConfig)}
            >
              Run Round on {plan.nextSensitivity} sens →
            </CustomButton>
            <CustomButton
              variant="secondary"
              disabled={applying}
              onClick={() => void handleApplyBest()}
            >
              {applying ? "Applying..." : `Set ${plan.bestSensitivitySoFar} sens active`}
            </CustomButton>
          </div>
        </div>
      )}

      {candidates.length > 0 && (
        <div className="rounded-2xl border border-[var(--line)] bg-black/20 p-4 space-y-2">
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[var(--muted)]">
            Tested sensitivities compared by AI ({candidates.length})
          </p>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {candidates.map((c) => (
              <div
                key={c.configId}
                className="rounded-xl border border-[var(--line)] bg-black/30 px-3 py-2 text-xs tabular-nums"
              >
                <p className="font-semibold text-[var(--text)]">{c.valorantSensitivity} sens</p>
                <p className="text-[var(--muted)]">
                  {c.edpi} eDPI · {c.cmPer360} cm/360° · {c.totalTrials} trials
                </p>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
