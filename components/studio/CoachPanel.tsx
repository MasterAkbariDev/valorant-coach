"use client";

import { useCallback, useEffect, useState } from "react";
import type { CoachActionItem } from "@/lib/sensitivity/coach-guardrails";
import {
  fetchStudioCoachHistory,
  requestStudioCoachAnalysis,
} from "@/lib/sensitivity/studio-client";
import type {
  AiObservation,
  Recommendation,
  RecommendationOutcome,
} from "@/lib/sensitivity/types";

const OUTCOME_STYLE: Record<RecommendationOutcome, string> = {
  TRAIN: "border-[var(--accent)]/45 bg-[var(--accent)]/12 text-[var(--accent)]",
  TUNE: "border-[var(--good)]/45 bg-[var(--good)]/12 text-[var(--good)]",
  ADAPT: "border-[var(--warn)]/45 bg-[var(--warn)]/12 text-[var(--warn)]",
  HOLD: "border-[var(--line)] bg-white/5 text-[var(--text)]",
};

export default function CoachPanel({
  profileId,
  activeSensitivityConfigId,
  candidateConfigId,
}: {
  profileId: string;
  activeSensitivityConfigId: string | null;
  candidateConfigId: string | null;
}) {
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [aiAvailable, setAiAvailable] = useState(true);
  const [error, setError] = useState("");
  const [observations, setObservations] = useState<AiObservation[]>([]);
  const [recommendations, setRecommendations] = useState<Recommendation[]>([]);
  const [latestActionItems, setLatestActionItems] = useState<CoachActionItem[]>([]);
  const [latestGuardrailNotes, setLatestGuardrailNotes] = useState<string[]>([]);

  const loadHistory = useCallback(async () => {
    setLoading(true);
    const res = await fetchStudioCoachHistory(profileId);
    if (!res.ok) {
      setError(res.error);
    } else {
      setAiAvailable(res.data.aiEnabled);
      setObservations(res.data.observations);
      setRecommendations(res.data.recommendations);
    }
    setLoading(false);
  }, [profileId]);

  useEffect(() => {
    // Load persisted coach history on mount or profile change.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadHistory();
  }, [loadHistory]);

  async function handleAnalyze() {
    setBusy(true);
    setError("");
    const res = await requestStudioCoachAnalysis({
      profileId,
      sensitivityConfigId: activeSensitivityConfigId,
      candidateConfigId,
    });
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setObservations((prev) => [res.data.observation, ...prev]);
    setRecommendations((prev) => [res.data.recommendation, ...prev]);
    setLatestActionItems(res.data.actionItems);
    setLatestGuardrailNotes(res.data.guardrailNotes);
  }

  const latestRec = recommendations[0] ?? null;
  const latestObs = latestRec
    ? observations.find((o) => o.id === latestRec.observationId) ?? observations[0] ?? null
    : null;

  return (
    <div className="space-y-6">
      <section className="glass rounded-2xl p-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-xs font-medium uppercase tracking-[0.18em] text-[var(--accent)]">
              Evidence-gated AI Coach
            </p>
            <h3 className="display mt-1 text-xl font-semibold">
              Interpret measurements & plan the next experiment
            </h3>
            <p className="mt-1 max-w-2xl text-sm text-[var(--muted)]">
              Uses your existing multi-provider coach router (Gemini / Groq / Cerebras / OpenRouter / Mistral) on top of deterministic evidence gates. The AI cannot override failed gates or invent unverified references.
            </p>
          </div>
          <button
            type="button"
            disabled={busy || !aiAvailable}
            onClick={() => void handleAnalyze()}
            className="btn-primary rounded-xl px-5 py-2.5 text-sm"
          >
            {busy ? "Analyzing evidence..." : "Run AI Coach analysis"}
          </button>
        </div>

        {!aiAvailable && (
          <p className="rounded-xl border border-[var(--warn)]/40 bg-black/20 px-4 py-2.5 text-xs text-[var(--warn)]">
            Coach AI is disabled (`AI_ENABLED=false` in `.env.local`).
          </p>
        )}

        {error && (
          <p role="alert" className="rounded-xl border border-[var(--bad)]/40 bg-[var(--bad)]/10 px-4 py-2.5 text-sm text-[var(--bad)]">
            {error}
          </p>
        )}
      </section>

      {loading ? (
        <section className="glass rounded-2xl p-6 text-sm text-[var(--muted)]">
          Loading saved AI coach history...
        </section>
      ) : !latestRec ? (
        <section className="glass rounded-2xl p-6 text-sm text-[var(--muted)]">
          No AI coach observations recorded yet for this profile. Collect baseline trials or a subjective check-in, then run an analysis above.
        </section>
      ) : (
        <section className="glass hero-card rounded-2xl p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <span
                className={`rounded-full border px-4 py-1 text-sm font-bold tracking-wide ${OUTCOME_STYLE[latestRec.outcome]}`}
              >
                {latestRec.outcome}
              </span>
              <span className="text-xs uppercase tracking-[0.14em] text-[var(--muted)]">
                Confidence: <strong className="text-[var(--text)]">{latestRec.confidence}</strong>
              </span>
            </div>
            <span className="text-xs text-[var(--muted)]">
              {new Date(latestRec.createdAt).toLocaleString()}
              {latestObs ? ` · ${latestObs.model}` : ""}
            </span>
          </div>

          <div className="space-y-2">
            <p className="text-base font-medium leading-relaxed">{latestRec.summary}</p>
            <p className="text-sm text-[var(--muted)] leading-relaxed">{latestRec.rationale}</p>
          </div>

          {latestGuardrailNotes.length > 0 && (
            <div className="rounded-xl border border-[var(--warn)]/40 bg-black/25 p-3.5 text-xs space-y-1">
              <p className="font-semibold uppercase tracking-[0.12em] text-[var(--warn)]">
                Server guardrail adjustments
              </p>
              <ul className="list-disc pl-4 space-y-1 text-[var(--muted)]">
                {latestGuardrailNotes.map((note) => (
                  <li key={note}>{note}</li>
                ))}
              </ul>
            </div>
          )}

          {latestRec.nextExperiment && (
            <div className="rounded-xl border border-[var(--line)] bg-black/20 p-4 space-y-1.5">
              <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[var(--accent)]">
                Next most informative experiment ({latestRec.nextExperiment.protocol})
              </p>
              <p className="text-sm">{latestRec.nextExperiment.focus}</p>
              <p className="text-xs text-[var(--muted)]">
                Information gain: {latestRec.nextExperiment.expectedInformationGain}
              </p>
            </div>
          )}

          <div className="grid gap-4 md:grid-cols-2">
            {latestRec.rejectedAlternatives.length > 0 && (
              <div className="rounded-xl border border-[var(--line)] bg-black/20 p-4 space-y-2">
                <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[var(--muted)]">
                  Rejected alternatives
                </p>
                <ul className="space-y-1.5 text-xs">
                  {latestRec.rejectedAlternatives.map((alt) => (
                    <li key={`${alt.outcome}-${alt.reason}`}>
                      <strong className="text-[var(--text)]">{alt.outcome}:</strong>{" "}
                      <span className="text-[var(--muted)]">{alt.reason}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div className="rounded-xl border border-[var(--line)] bg-black/20 p-4 space-y-2">
              <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[var(--muted)]">
                Uncertainty factors
              </p>
              <ul className="list-disc pl-4 space-y-1 text-xs text-[var(--muted)]">
                {latestRec.uncertaintyFactors.map((u) => (
                  <li key={u}>{u}</li>
                ))}
              </ul>
            </div>
          </div>

          {latestObs && latestObs.targetedQuestions.length > 0 && (
            <div className="rounded-xl border border-[var(--line)] bg-black/20 p-4 space-y-2">
              <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[var(--muted)]">
                Clarifying questions to consider
              </p>
              <ul className="list-disc pl-4 space-y-1 text-xs text-[var(--text)]">
                {latestObs.targetedQuestions.map((q) => (
                  <li key={q}>{q}</li>
                ))}
              </ul>
            </div>
          )}

          {latestActionItems.length > 0 && (
            <div className="rounded-xl border border-[var(--line)] bg-black/20 p-4 space-y-2">
              <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[var(--muted)]">
                Suggested actions
              </p>
              <ul className="space-y-1.5 text-xs">
                {latestActionItems.map((item) => (
                  <li key={`${item.type}-${item.instruction}`}>
                    <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] uppercase tracking-wider mr-2">
                      {item.type.replaceAll("_", " ")}
                    </span>
                    {item.instruction}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
