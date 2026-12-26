"use client";

import { useCallback, useEffect, useState } from "react";
import { NON_CAUSAL_VALIDATION_DISCLAIMER } from "@/lib/sensitivity/validation-context";
import {
  createValidationPeriod,
  fetchValidationPeriods,
  updateValidationPeriod,
} from "@/lib/sensitivity/studio-client";
import type {
  RiotRegionCode,
  SensitivityConfig,
  ValidationPeriod,
} from "@/lib/sensitivity/types";

export default function ValidationPanel({
  profileId,
  activeSensitivityConfigId,
  sensitivityHistory,
}: {
  profileId: string;
  activeSensitivityConfigId: string | null;
  sensitivityHistory: SensitivityConfig[];
}) {
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [warnings, setWarnings] = useState<string[]>([]);
  const [linkedRiotId, setLinkedRiotId] = useState<string | null>(null);
  const [linkedRegion, setLinkedRegion] = useState<RiotRegionCode | null>(null);
  const [periods, setPeriods] = useState<ValidationPeriod[]>([]);
  const [noteDraft, setNoteDraft] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    const res = await fetchValidationPeriods(profileId);
    if (!res.ok) {
      setError(res.error);
    } else {
      setLinkedRiotId(res.data.linkedRiotId);
      setLinkedRegion(res.data.linkedRegion);
      setPeriods(res.data.periods);
    }
    setLoading(false);
  }, [profileId]);

  useEffect(() => {
    // Fetch validation periods on mount/profile switch.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  async function handleStart() {
    if (!activeSensitivityConfigId) {
      setError("Add an active sensitivity configuration first.");
      return;
    }
    setBusy(true);
    setError("");
    setWarnings([]);
    const res = await createValidationPeriod({
      profileId,
      sensitivityConfigId: activeSensitivityConfigId,
      postMatchNotes: noteDraft.trim() || null,
    });
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setNoteDraft("");
    setPeriods((prev) => [res.data.period, ...prev]);
  }

  async function handleAction(
    periodId: string,
    action: "sync_matches" | "complete" | "cancel",
    includePriorRecent = false,
  ) {
    setBusy(true);
    setError("");
    setWarnings([]);
    const res = await updateValidationPeriod({
      profileId,
      periodId,
      action,
      includePriorRecent,
    });
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    if (res.data.warnings?.length) setWarnings(res.data.warnings);
    setPeriods((prev) => prev.map((p) => (p.id === periodId ? res.data.period : p)));
  }

  const labelForConfig = (configId: string) => {
    const cfg = sensitivityHistory.find((c) => c.id === configId);
    return cfg ? `${cfg.valorantSensitivity} sens (${cfg.derived.edpi} eDPI)` : configId;
  };

  return (
    <div className="space-y-6">
      <section className="glass rounded-2xl p-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-xs font-medium uppercase tracking-[0.18em] text-[var(--accent)]">
              Real-game contextual validation
            </p>
            <h3 className="display mt-1 text-xl font-semibold">
              Track HenrikDev match context after an intervention
            </h3>
            <p className="mt-1 max-w-2xl text-sm text-[var(--muted)]">
              {NON_CAUSAL_VALIDATION_DISCLAIMER}
            </p>
          </div>
          <span className="rounded-full border border-[var(--line)] bg-black/25 px-3 py-1 text-xs">
            {linkedRiotId && linkedRegion
              ? `Linked: ${linkedRiotId} (${linkedRegion.toUpperCase()})`
              : "No Riot ID linked (optional)"}
          </span>
        </div>

        <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
          <label className="block space-y-1.5">
            <span className="text-xs uppercase tracking-[0.14em] text-[var(--muted)]">
              Initial post-match feedback / intent note (optional)
            </span>
            <input
              type="text"
              value={noteDraft}
              onChange={(e) => setNoteDraft(e.target.value)}
              placeholder="e.g., Validating 0.35 sens across 5 ranked matches..."
              className="w-full rounded-xl border border-[var(--line)] bg-black/25 px-3.5 py-2.5 text-sm outline-none focus:border-[var(--accent)]"
            />
          </label>
          <button
            type="button"
            disabled={busy || !activeSensitivityConfigId}
            onClick={() => void handleStart()}
            className="btn-primary rounded-xl px-5 py-2.5 text-sm"
          >
            Start validation window
          </button>
        </div>

        {error && (
          <p role="alert" className="rounded-xl border border-[var(--bad)]/40 bg-[var(--bad)]/10 px-4 py-2 text-sm text-[var(--bad)]">
            {error}
          </p>
        )}
        {warnings.length > 0 && (
          <ul className="rounded-xl border border-[var(--warn)]/40 bg-black/20 px-4 py-2.5 text-xs text-[var(--warn)] list-disc pl-7 space-y-1">
            {warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        )}
      </section>

      {loading ? (
        <section className="glass rounded-2xl p-6 text-sm text-[var(--muted)]">
          Loading validation windows...
        </section>
      ) : !periods.length ? (
        <section className="glass rounded-2xl p-6 text-sm text-[var(--muted)]">
          No validation windows recorded yet. Start one above after committing to a sensitivity configuration or technique drill.
        </section>
      ) : (
        <div className="space-y-4">
          {periods.map((period) => (
            <section key={period.id} className="glass rounded-2xl p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-xs uppercase tracking-[0.14em] text-[var(--muted)]">
                    {labelForConfig(period.sensitivityConfigId)} · Started{" "}
                    {new Date(period.startedAt).toLocaleDateString()}
                  </p>
                  <h4 className="display mt-1 text-lg font-semibold capitalize">
                    {period.status} validation window
                  </h4>
                </div>
                <div className="flex flex-wrap gap-2">
                  {period.status === "active" && (
                    <>
                      <button
                        type="button"
                        disabled={busy || !linkedRiotId}
                        onClick={() => void handleAction(period.id, "sync_matches", false)}
                        className="nav-pill text-xs"
                      >
                        Sync new matches
                      </button>
                      <button
                        type="button"
                        disabled={busy || !linkedRiotId}
                        onClick={() => void handleAction(period.id, "sync_matches", true)}
                        className="nav-pill text-xs"
                      >
                        Sync recent context
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleAction(period.id, "complete")}
                        className="nav-pill text-xs"
                      >
                        Complete
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleAction(period.id, "cancel")}
                        className="nav-pill text-xs"
                      >
                        Cancel
                      </button>
                    </>
                  )}
                </div>
              </div>

              <dl className="grid grid-cols-2 gap-3 sm:grid-cols-6 text-xs">
                <div className="rounded-xl border border-[var(--line)] bg-black/20 p-3">
                  <dt className="uppercase tracking-[0.12em] text-[var(--muted)]">Matches</dt>
                  <dd className="mt-1 text-base font-semibold tabular-nums">
                    {period.contextSummary.matchesSampled}
                  </dd>
                </div>
                <div className="rounded-xl border border-[var(--line)] bg-black/20 p-3">
                  <dt className="uppercase tracking-[0.12em] text-[var(--muted)]">Avg HS%</dt>
                  <dd className="mt-1 text-base font-semibold tabular-nums">
                    {period.contextSummary.headshotPercentMean !== null
                      ? `${period.contextSummary.headshotPercentMean}%`
                      : "—"}
                  </dd>
                </div>
                <div className="rounded-xl border border-[var(--line)] bg-black/20 p-3">
                  <dt className="uppercase tracking-[0.12em] text-[var(--muted)]">Avg ADR</dt>
                  <dd className="mt-1 text-base font-semibold tabular-nums">
                    {period.contextSummary.adrMean ?? "—"}
                  </dd>
                </div>
                <div className="rounded-xl border border-[var(--line)] bg-black/20 p-3">
                  <dt className="uppercase tracking-[0.12em] text-[var(--muted)]">Avg K/D</dt>
                  <dd className="mt-1 text-base font-semibold tabular-nums">
                    {period.contextSummary.kdMean ?? "—"}
                  </dd>
                </div>
                <div className="rounded-xl border border-[var(--line)] bg-black/20 p-3">
                  <dt className="uppercase tracking-[0.12em] text-[var(--muted)]">Avg ACS</dt>
                  <dd className="mt-1 text-base font-semibold tabular-nums">
                    {period.contextSummary.acsMean ?? "—"}
                  </dd>
                </div>
                <div className="rounded-xl border border-[var(--line)] bg-black/20 p-3">
                  <dt className="uppercase tracking-[0.12em] text-[var(--muted)]">Net RR</dt>
                  <dd className="mt-1 text-base font-semibold tabular-nums">
                    {period.contextSummary.netRr !== null
                      ? `${period.contextSummary.netRr > 0 ? "+" : ""}${period.contextSummary.netRr}`
                      : "—"}
                  </dd>
                </div>
              </dl>

              {period.postMatchNotes && (
                <p className="text-sm text-[var(--muted)]">Notes: {period.postMatchNotes}</p>
              )}

              <p className="text-[11px] text-[var(--muted)] border-t border-[var(--line)] pt-3">
                Non-causal context (`causalClaimAllowed: false`): {period.contextSummary.disclaimer}
              </p>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
