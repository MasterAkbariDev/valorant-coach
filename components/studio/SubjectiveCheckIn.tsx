"use client";

import { useState } from "react";
import { submitSubjectiveReport } from "@/lib/sensitivity/studio-client";
import type { SubjectivePhase, SubjectiveReport } from "@/lib/sensitivity/types";

const PHASE_LABELS: Record<SubjectivePhase, string> = {
  pre_session: "Pre-session",
  post_block: "Post-block",
  post_session: "Post-session",
  post_match: "Post-match",
};

const DIMENSIONS = [
  {
    key: "comfort" as const,
    label: "Comfort",
    low: "1 — Awkward / strained",
    high: "7 — Physically effortless",
    hint: "Physical ease during mouse movement and grip.",
  },
  {
    key: "confidence" as const,
    label: "Confidence",
    low: "1 — Hesitant to commit",
    high: "7 — Full trust in shots",
    hint: "Perceived trust when taking duels and committing to flicks.",
  },
  {
    key: "fatigue" as const,
    label: "Fatigue",
    low: "1 — Fresh & rested",
    high: "7 — Heavily fatigued",
    hint: "Self-reported physical or mental tiredness (independent of drift metrics).",
  },
  {
    key: "familiarity" as const,
    label: "Familiarity",
    low: "1 — Feels foreign",
    high: "7 — Second nature",
    hint: "How automatic the current sensitivity feels — distinct from comfort.",
  },
];

type ScaleKey = "comfort" | "confidence" | "fatigue" | "familiarity";

export default function SubjectiveCheckIn({
  profileId,
  activeSensitivityConfigId,
  recentReports,
  onSubmitted,
}: {
  profileId: string;
  activeSensitivityConfigId: string | null;
  recentReports: SubjectiveReport[];
  onSubmitted: () => void;
}) {
  const [phase, setPhase] = useState<SubjectivePhase>("pre_session");
  const [ratings, setRatings] = useState<Record<ScaleKey, number | null>>({
    comfort: null,
    confidence: null,
    fatigue: null,
    familiarity: null,
  });
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setNotice("");

    const hasAny =
      ratings.comfort !== null ||
      ratings.confidence !== null ||
      ratings.fatigue !== null ||
      ratings.familiarity !== null ||
      Boolean(notes.trim());

    if (!hasAny) {
      setError("Rate at least one dimension (1–7) or add a brief context note.");
      return;
    }

    setBusy(true);
    const result = await submitSubjectiveReport({
      profileId,
      sensitivityConfigId: activeSensitivityConfigId,
      phase,
      comfort: ratings.comfort,
      confidence: ratings.confidence,
      fatigue: ratings.fatigue,
      familiarity: ratings.familiarity,
      notes: notes.trim() || null,
    });
    setBusy(false);

    if (!result.ok) {
      setError(result.error);
      return;
    }

    setRatings({ comfort: null, confidence: null, fatigue: null, familiarity: null });
    setNotes("");
    setNotice("Check-in saved separately from objective trial telemetry.");
    onSubmitted();
  }

  return (
    <div className="space-y-6">
      <form onSubmit={onSubmit} className="glass rounded-2xl p-6 space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-xs font-medium uppercase tracking-[0.18em] text-[var(--accent)]">
              Player-reported state
            </p>
            <h3 className="display mt-1 text-xl font-semibold">Subjective check-in</h3>
            <p className="mt-1 max-w-2xl text-sm text-[var(--muted)]">
              These four ratings are strictly self-reported — never inferred from mouse movement and never collapsed into a single score.
            </p>
          </div>
          <label className="block space-y-1">
            <span className="text-xs uppercase tracking-[0.14em] text-[var(--muted)]">Phase</span>
            <select
              value={phase}
              onChange={(e) => setPhase(e.target.value as SubjectivePhase)}
              className="rounded-xl border border-[var(--line)] bg-[#0f131b] px-3 py-2 text-sm outline-none focus:border-[var(--accent)]"
            >
              {Object.entries(PHASE_LABELS).map(([val, label]) => (
                <option key={val} value={val}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          {DIMENSIONS.map((dim) => {
            const selected = ratings[dim.key];
            return (
              <fieldset
                key={dim.key}
                className="rounded-xl border border-[var(--line)] bg-black/20 p-4 space-y-3"
              >
                <legend className="px-1 text-sm font-semibold">{dim.label}</legend>
                <p className="text-xs text-[var(--muted)]">{dim.hint}</p>
                <div className="flex flex-wrap gap-1.5" role="group" aria-label={`${dim.label} scale 1 to 7`}>
                  {[1, 2, 3, 4, 5, 6, 7].map((value) => {
                    const active = selected === value;
                    return (
                      <button
                        key={value}
                        type="button"
                        aria-pressed={active}
                        onClick={() =>
                          setRatings((prev) => ({
                            ...prev,
                            [dim.key]: prev[dim.key] === value ? null : value,
                          }))
                        }
                        className={`h-9 w-9 rounded-lg border text-sm font-semibold tabular-nums transition ${
                          active
                            ? "border-[var(--accent)] bg-[var(--accent)]/20 text-[var(--text)]"
                            : "border-[var(--line)] bg-black/25 text-[var(--muted)] hover:border-[var(--accent)]/50 hover:text-[var(--text)]"
                        }`}
                      >
                        {value}
                      </button>
                    );
                  })}
                </div>
                <div className="flex justify-between text-[11px] text-[var(--muted)]">
                  <span>{dim.low}</span>
                  <span>{dim.high}</span>
                </div>
              </fieldset>
            );
          })}
        </div>

        <label className="block space-y-1.5">
          <span className="text-sm font-medium">Context note (optional)</span>
          <textarea
            rows={2}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="e.g., Changed chair height, slight wrist stiffness, low sleep last night..."
            className="w-full rounded-xl border border-[var(--line)] bg-black/25 px-3.5 py-2.5 text-sm outline-none focus:border-[var(--accent)]"
          />
        </label>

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
          {busy ? "Saving check-in..." : "Record Subjective Check-in"}
        </button>
      </form>

      <section className="glass rounded-2xl p-6 space-y-4">
        <h3 className="display text-xl font-semibold">Recent self-reports</h3>
        {!recentReports.length ? (
          <p className="text-sm text-[var(--muted)]">
            No subjective check-ins recorded yet for this profile.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[38rem] text-left text-sm">
              <thead>
                <tr className="border-b border-[var(--line)] text-xs uppercase tracking-[0.14em] text-[var(--muted)]">
                  <th className="py-2 pr-3">Phase</th>
                  <th className="py-2 pr-3">Comfort</th>
                  <th className="py-2 pr-3">Confidence</th>
                  <th className="py-2 pr-3">Fatigue</th>
                  <th className="py-2 pr-3">Familiarity</th>
                  <th className="py-2 pr-3">Recorded</th>
                  <th className="py-2">Notes</th>
                </tr>
              </thead>
              <tbody>
                {recentReports.slice(0, 12).map((r) => (
                  <tr key={r.id} className="border-b border-[var(--line)]/60">
                    <td className="py-2.5 pr-3 font-medium">{PHASE_LABELS[r.phase]}</td>
                    <td className="py-2.5 pr-3 tabular-nums">{r.comfort ?? "—"}</td>
                    <td className="py-2.5 pr-3 tabular-nums">{r.confidence ?? "—"}</td>
                    <td className="py-2.5 pr-3 tabular-nums">{r.fatigue ?? "—"}</td>
                    <td className="py-2.5 pr-3 tabular-nums">{r.familiarity ?? "—"}</td>
                    <td className="py-2.5 pr-3 text-[var(--muted)] whitespace-nowrap">
                      {new Date(r.recordedAt).toLocaleString()}
                    </td>
                    <td className="py-2.5 text-[var(--muted)]">{r.notes || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
