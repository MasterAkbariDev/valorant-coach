"use client";

import { useState } from "react";
import { addSensitivityConfig } from "@/lib/sensitivity/studio-client";
import { validateSensitivityInput } from "@/lib/sensitivity/validation";
import type { SensitivityConfig, SensitivitySource } from "@/lib/sensitivity/types";
import {
  CustomButton,
  CustomInput,
  CustomSelect,
  CustomSwitch,
} from "@/components/studio/ui";

const SOURCE_OPTIONS: Array<{ value: SensitivitySource; label: string }> = [
  { value: "manual", label: "Manual" },
  { value: "imported", label: "Imported" },
  { value: "experiment_variant", label: "Experiment variant" },
  { value: "recommendation_applied", label: "Recommendation applied" },
];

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
      `Saved ${result.data.config.valorantSensitivity} sens (${result.data.config.derived.edpi} eDPI · ${result.data.config.derived.cmPer360} cm/360°). Previous records preserved.`,
    );
    onAdded();
  }

  return (
    <div className="space-y-6">
      <form onSubmit={onSubmit} className="glass rounded-2xl p-6 space-y-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[var(--accent)]">
            Immutable history
          </p>
          <h3 className="display mt-1 text-xl font-semibold">Add sensitivity</h3>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <CustomInput
            label="VALORANT sens"
            type="number"
            unit="sens"
            step="any"
            value={sens}
            onChange={setSens}
            placeholder="0.35"
            required
          />
          <CustomInput label="DPI" type="number" unit="DPI" value={dpi} onChange={setDpi} required />
          <CustomInput label="Scoped" type="number" unit="x" step="any" value={scopedMult} onChange={setScopedMult} />
          <CustomSelect label="Source" value={source} options={SOURCE_OPTIONS} onChange={setSource} />
        </div>

        <div className="grid gap-4 sm:grid-cols-[1fr_auto] sm:items-center">
          <CustomInput label="Note (optional)" value={note} onChange={setNote} placeholder="Why are you adding this config?" />
          <CustomSwitch checked={setActive} onChange={setSetActive} label="Set active" />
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

        <CustomButton type="submit" variant="primary" disabled={busy}>
          {busy ? "Saving..." : "Record sensitivity"}
        </CustomButton>
      </form>

      {physicalConstraints.length > 0 && (
        <div className="glass rounded-2xl p-5 border border-[var(--warn)]/35 space-y-2">
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[var(--warn)]">
            Physical constraint notes
          </p>
          <ul className="list-disc pl-5 text-sm space-y-1">
            {physicalConstraints.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </div>
      )}

      <section className="glass rounded-2xl p-6 space-y-4">
        <h3 className="display text-xl font-semibold">Saved configurations</h3>
        {!history.length ? (
          <p className="text-sm text-[var(--muted)]">No configurations yet.</p>
        ) : (
          <div className="space-y-2.5">
            {history.map((cfg) => {
              const isActive = cfg.id === activeSensitivityConfigId;
              return (
                <div
                  key={cfg.id}
                  className={`flex flex-wrap items-center justify-between gap-4 rounded-xl border p-4 ${
                    isActive
                      ? "border-[var(--accent)]/45 bg-[var(--accent)]/8"
                      : "border-[var(--line)] bg-black/20"
                  }`}
                >
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="display text-xl font-semibold tabular-nums">
                      {cfg.valorantSensitivity}
                      <span className="ml-1 text-xs font-normal text-[var(--muted)]">sens</span>
                    </span>
                    {isActive && (
                      <span className="rounded-full bg-[var(--accent)]/20 px-2.5 py-0.5 text-[11px] font-semibold text-[var(--accent)]">
                        Active
                      </span>
                    )}
                    <span className="text-xs text-[var(--muted)] tabular-nums">
                      {cfg.dpi} DPI · {cfg.derived.edpi} eDPI · {cfg.derived.cmPer360} cm/360°
                    </span>
                  </div>
                  <div className="text-right text-xs text-[var(--muted)]">
                    <p>{cfg.note || cfg.source.replaceAll("_", " ")}</p>
                    <p>{new Date(cfg.createdAt).toLocaleDateString()}</p>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
