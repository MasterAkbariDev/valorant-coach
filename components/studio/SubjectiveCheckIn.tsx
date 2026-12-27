"use client";

import { useState } from "react";
import { submitSubjectiveReport } from "@/lib/sensitivity/studio-client";
import type { SubjectivePhase, SubjectiveReport } from "@/lib/sensitivity/types";
import {
  CustomButton,
  CustomScale,
  CustomSelect,
  CustomTextarea,
} from "@/components/studio/ui";

const PHASE_OPTIONS: Array<{ value: SubjectivePhase; label: string }> = [
  { value: "pre_session", label: "Pre-session" },
  { value: "post_block", label: "Post-block" },
  { value: "post_session", label: "Post-session" },
  { value: "post_match", label: "Post-match" },
];

const DIMENSIONS = [
  {
    key: "comfort" as const,
    label: "Comfort",
    low: "Strained / awkward",
    high: "Effortless",
    hint: "Physical ease during movement and grip.",
  },
  {
    key: "confidence" as const,
    label: "Confidence",
    low: "Hesitant",
    high: "Full trust",
    hint: "Perceived trust when taking shots.",
  },
  {
    key: "fatigue" as const,
    label: "Fatigue",
    low: "Fresh",
    high: "Tired",
    hint: "Self-reported physical or mental tiredness.",
  },
  {
    key: "familiarity" as const,
    label: "Familiarity",
    low: "Foreign",
    high: "Second nature",
    hint: "How automatic the current sensitivity feels.",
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
      setError("Rate at least one feeling (1–7) or add a quick note.");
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
    setNotice("Check-in saved separately from objective trial data.");
    onSubmitted();
  }

  return (
    <div className="space-y-6">
      <form onSubmit={onSubmit} className="glass rounded-2xl p-6 space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[var(--accent)]">
              Self-reported feel
            </p>
            <h3 className="display mt-1 text-xl font-semibold">Subjective check-in</h3>
            <p className="mt-1 text-sm text-[var(--muted)]">
              Four separate ratings — never inferred from mouse movement and never averaged together.
            </p>
          </div>
          <div className="w-44">
            <CustomSelect label="Phase" value={phase} options={PHASE_OPTIONS} onChange={setPhase} />
          </div>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          {DIMENSIONS.map((dim) => (
            <CustomScale
              key={dim.key}
              label={dim.label}
              hint={dim.hint}
              lowLabel={dim.low}
              highLabel={dim.high}
              value={ratings[dim.key]}
              onChange={(next) => setRatings((prev) => ({ ...prev, [dim.key]: next }))}
            />
          ))}
        </div>

        <CustomTextarea
          label="Context note (optional)"
          value={notes}
          onChange={setNotes}
          placeholder="e.g., Changed chair height, slight wrist stiffness, low sleep..."
        />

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
          {busy ? "Saving..." : "Save check-in"}
        </CustomButton>
      </form>

      {recentReports.length > 0 && (
        <section className="glass rounded-2xl p-6 space-y-3">
          <h3 className="display text-lg font-semibold">Recent check-ins</h3>
          <div className="space-y-2">
            {recentReports.slice(0, 8).map((r) => (
              <div
                key={r.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--line)] bg-black/20 px-4 py-3 text-xs"
              >
                <div className="flex flex-wrap items-center gap-3">
                  <span className="font-semibold capitalize">{r.phase.replaceAll("_", " ")}</span>
                  <span className="text-[var(--muted)] tabular-nums">
                    Comfort {r.comfort ?? "—"} · Confidence {r.confidence ?? "—"} · Fatigue {r.fatigue ?? "—"} · Familiarity {r.familiarity ?? "—"}
                  </span>
                </div>
                <span className="text-[var(--muted)]">
                  {new Date(r.recordedAt).toLocaleString()}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
