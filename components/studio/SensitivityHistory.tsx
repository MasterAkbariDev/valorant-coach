"use client";

import { useState } from "react";
import { addSensitivityConfig } from "@/lib/sensitivity/studio-client";
import { validateSensitivityInput } from "@/lib/sensitivity/validation";
import type { SensitivityConfig, SensitivitySource } from "@/lib/sensitivity/types";

const SOURCE_LABELS: Record<SensitivitySource, string> = {
  manual: "Manual",
  imported: "Imported",
  experiment_variant: "Experiment variant",
  recommendation_applied: "Recommendation applied",
};

export default function SensitivityHistory({
  profileId,
  defaultDpi,
  activeSensitivityConfigId,
  history,
  physicalConstraints,
  onAdded,
}: {
  profileId: string;
  defaultDpi: number;
  activeSensitivityConfigId: string | null;
  history: SensitivityConfig[];
  physicalConstraints: string[];
  onAdded: () => void;
}) {
  const [sens, setSens] = useState("");
  const [scopedMult, setScopedMult] = useState("1");
  const [dpi, setDpi] = useState(String(defaultDpi));
  const [source, setSource] = useState<SensitivitySource>("manual");
  const [note, setNote] = useState("");
  const [setActive, setSetActive] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setNotice("");

    const check = validateSensitivityInput({
      valorantSensitivity: Number(sens),
      scopedMultiplier: scopedMult.trim() ? Number(scopedMult) : 1,
      dpi: Number(dpi),
      source,
    });
    if (!check.ok) {
      setError(check.errors.join(" "));
      return;
    }

    setBusy(true);
    const result = await addSensitivityConfig({
      profileId,
      valorantSensitivity: check.value.valorantSensitivity,
      scopedMultiplier: check.value.scopedMultiplier,
      dpi: check.value.dpi,
      source: check.value.source,
      note: note.trim() || null,
      setActive,
    });
    setBusy(false);

    if (!result.ok) {
      setError(result.error);
      return;
    }

    setSens("");
    setNote("");
    setNotice(
      `Recorded ${result.data.config.valorantSensitivity} (${result.data.config.derived.edpi} eDPI, ${result.data.config.derived.cmPer360} cm/360°). Previous entries were preserved.`,
    );
    onAdded();
  }

  return (
    <div className="space-y-6">
      <form onSubmit={onSubmit} className="glass rounded-2xl p-6 space-y-4">
        <div>
          <p className="text-xs font-medium uppercase tracking-[0.18em] text-[var(--accent)]">
            Immutable history
          </p>
          <h3 className="display mt-1 text-xl font-semibold">Record sensitivity configuration</h3>
          <p className="mt-1 text-sm text-[var(--muted)]">
            Every entry is saved as a historical record so past trials always stay linked to the exact configuration used.
          </p>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <label className="block space-y-1.5">
            <span className="text-sm font-medium">VALORANT sens *</span>
            <input
              type="number"
              min={0.01}
              max={10}
              step="0.001"
              value={sens}
              onChange={(e) => setSens(e.target.value)}
              placeholder="0.35"
              className="w-full rounded-xl border border-[var(--line)] bg-black/25 px-3.5 py-2 text-sm outline-none focus:border-[var(--accent)]"
              required
            />
          </label>
          <label className="block space-y-1.5">
            <span className="text-sm font-medium">DPI</span>
            <input
              type="number"
              min={50}
              max={64000}
              step={1}
              value={dpi}
              onChange={(e) => setDpi(e.target.value)}
              className="w-full rounded-xl border border-[var(--line)] bg-black/25 px-3.5 py-2 text-sm outline-none focus:border-[var(--accent)]"
              required
            />
          </label>
          <label className="block space-y-1.5">
            <span className="text-sm font-medium">Scoped mult</span>
            <input
              type="number"
              min={0.01}
              max={5}
              step="0.01"
              value={scopedMult}
              onChange={(e) => setScopedMult(e.target.value)}
              className="w-full rounded-xl border border-[var(--line)] bg-black/25 px-3.5 py-2 text-sm outline-none focus:border-[var(--accent)]"
            />
          </label>
          <label className="block space-y-1.5">
            <span className="text-sm font-medium">Source</span>
            <select
              value={source}
              onChange={(e) => setSource(e.target.value as SensitivitySource)}
              className="w-full rounded-xl border border-[var(--line)] bg-[#0f131b] px-3.5 py-2 text-sm outline-none focus:border-[var(--accent)]"
            >
              {Object.entries(SOURCE_LABELS).map(([val, label]) => (
                <option key={val} value={val}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="grid gap-4 sm:grid-cols-[1fr_auto] sm:items-end">
          <label className="block space-y-1.5">
            <span className="text-sm font-medium">Reason / context note (optional)</span>
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="e.g., Candidate config for controlled close-range comparison"
              className="w-full rounded-xl border border-[var(--line)] bg-black/25 px-3.5 py-2 text-sm outline-none focus:border-[var(--accent)]"
            />
          </label>
          <label className="flex items-center gap-2 text-sm text-[var(--muted)] pb-2 cursor-pointer">
            <input
              type="checkbox"
              checked={setActive}
              onChange={(e) => setSetActive(e.target.checked)}
              className="accent-[var(--accent)]"
            />
            Set as active
          </label>
        </div>

        {error && (
          <p role="alert" className="rounded-xl border border-[var(--bad)]/40 bg-[var(--bad)]/10 px-4 py-2 text-sm text-[var(--bad)]">
            {error}
          </p>
        )}
        {notice && (
          <p className="rounded-xl border border-[var(--good)]/40 bg-[var(--good)]/10 px-4 py-2 text-sm text-[var(--good)]">
            {notice}
          </p>
        )}

        <button type="submit" disabled={busy} className="btn-primary rounded-xl px-5 py-2.5 text-sm">
          {busy ? "Recording..." : "Add Sensitivity Entry"}
        </button>
      </form>

      {physicalConstraints.length > 0 && (
        <div className="glass rounded-2xl p-5 border border-[color-mix(in_srgb,var(--warn)_35%,var(--line))] space-y-2">
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[var(--warn)]">
            Active configuration — physical constraint notes
          </p>
          <ul className="list-disc pl-5 text-sm space-y-1">
            {physicalConstraints.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
          <p className="text-xs text-[var(--muted)]">
            Informational context only — physical sweep ratios never automatically classify a sensitivity as good or bad.
          </p>
        </div>
      )}

      <section className="glass rounded-2xl p-6 space-y-4">
        <h3 className="display text-xl font-semibold">Configuration history</h3>
        {!history.length ? (
          <p className="text-sm text-[var(--muted)]">
            No sensitivity configurations recorded yet. Add your current baseline above.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[40rem] text-left text-sm">
              <thead>
                <tr className="border-b border-[var(--line)] text-xs uppercase tracking-[0.14em] text-[var(--muted)]">
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 pr-3">Sens</th>
                  <th className="py-2 pr-3">DPI</th>
                  <th className="py-2 pr-3">eDPI</th>
                  <th className="py-2 pr-3">cm / 360°</th>
                  <th className="py-2 pr-3">Scoped</th>
                  <th className="py-2 pr-3">Source</th>
                  <th className="py-2 pr-3">Recorded</th>
                  <th className="py-2">Note</th>
                </tr>
              </thead>
              <tbody>
                {history.map((cfg) => {
                  const isActive = cfg.id === activeSensitivityConfigId;
                  return (
                    <tr key={cfg.id} className="border-b border-[var(--line)]/60">
                      <td className="py-3 pr-3">
                        {isActive ? (
                          <span className="rounded-full bg-[var(--accent)]/15 px-2.5 py-0.5 text-xs font-medium text-[var(--accent)]">
                            Active
                          </span>
                        ) : (
                          <span className="text-xs text-[var(--muted)]">Archived</span>
                        )}
                      </td>
                      <td className="py-3 pr-3 font-semibold tabular-nums">{cfg.valorantSensitivity}</td>
                      <td className="py-3 pr-3 tabular-nums">{cfg.dpi}</td>
                      <td className="py-3 pr-3 tabular-nums">{cfg.derived.edpi}</td>
                      <td className="py-3 pr-3 tabular-nums">{cfg.derived.cmPer360} cm</td>
                      <td className="py-3 pr-3 tabular-nums">{cfg.scopedMultiplier}x</td>
                      <td className="py-3 pr-3 text-[var(--muted)]">{SOURCE_LABELS[cfg.source]}</td>
                      <td className="py-3 pr-3 text-[var(--muted)] whitespace-nowrap">
                        {new Date(cfg.createdAt).toLocaleDateString()}
                      </td>
                      <td className="py-3 text-[var(--muted)]">{cfg.note || "—"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
