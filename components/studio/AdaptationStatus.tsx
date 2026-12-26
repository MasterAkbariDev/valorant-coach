"use client";

import type { LearningCurvePoint } from "@/lib/sensitivity/experiments";
import type {
  CandidateComparisonInput,
  EvidenceGateResult,
} from "@/lib/sensitivity/recommendations";
import type {
  AdaptationState,
  SensitivityConfig,
  SubjectiveObjectiveTension,
} from "@/lib/sensitivity/types";

const GATE_LABELS: Array<{ key: keyof EvidenceGateResult["gateChecks"]; label: string }> = [
  { key: "sufficientTrials", label: "Minimum trials per scenario cell" },
  { key: "fatigueClear", label: "No high self-reported fatigue confound" },
  { key: "trackingQualityClear", label: "Tracking sampling-interval integrity" },
  { key: "adaptationStabilized", label: "Adaptation stabilized & retention checked" },
  { key: "hasMatchedComparison", label: "Matched candidate comparison on both configs" },
  { key: "orderControlled", label: "Order-controlled (counterbalanced) comparison" },
  { key: "uncertaintyAcceptable", label: "Consistent direction & bounded dispersion" },
  { key: "meaningfulEffectDetected", label: "Meaningful effect size detected" },
];

export default function AdaptationStatus({
  adaptation,
  evidenceGates,
  tensions,
  comparison,
  retentionDue,
  learningCurve,
  sensitivityHistory,
}: {
  adaptation: AdaptationState | null;
  evidenceGates: EvidenceGateResult | null;
  tensions: SubjectiveObjectiveTension[];
  comparison?: CandidateComparisonInput | null;
  retentionDue?: {
    due: boolean;
    hoursSinceLastExposure: number | null;
    reason: string;
  } | null;
  learningCurve?: LearningCurvePoint[];
  sensitivityHistory?: SensitivityConfig[];
}) {
  if (!adaptation || !evidenceGates) {
    return (
      <section className="glass rounded-2xl p-6 space-y-2">
        <p className="text-xs font-medium uppercase tracking-[0.18em] text-[var(--accent)]">
          Adaptation & evidence gates
        </p>
        <h3 className="display text-xl font-semibold">No active sensitivity selected</h3>
        <p className="text-sm text-[var(--muted)]">
          Record a baseline sensitivity configuration to initialize adaptation tracking and evidence gates.
        </p>
      </section>
    );
  }

  const candidateLabel = comparison
    ? (() => {
        const cfg = sensitivityHistory?.find((c) => c.id === comparison.candidateConfigId);
        return cfg ? `${cfg.valorantSensitivity} sens (${cfg.derived.edpi} eDPI)` : comparison.candidateConfigId;
      })()
    : null;

  return (
    <div className="space-y-6">
      <div className="grid gap-6 lg:grid-cols-2">
        <section className="glass rounded-2xl p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-xs font-medium uppercase tracking-[0.18em] text-[var(--accent)]">
                Adaptation state
              </p>
              <h3 className="display mt-1 text-xl font-semibold capitalize">
                {adaptation.status.replaceAll("_", " ")}
              </h3>
            </div>
            <span className="rounded-full border border-[var(--line)] bg-black/25 px-3 py-1 text-xs font-medium tabular-nums">
              {adaptation.exposureCount} exposure{adaptation.exposureCount === 1 ? "" : "s"}
            </span>
          </div>

          <dl className="grid grid-cols-2 gap-3 text-sm">
            <div className="rounded-xl border border-[var(--line)] bg-black/20 p-3">
              <dt className="text-[11px] uppercase tracking-[0.12em] text-[var(--muted)]">
                Familiarity (latest)
              </dt>
              <dd className="mt-1 font-semibold tabular-nums">
                {adaptation.latestFamiliarity !== null ? `${adaptation.latestFamiliarity} / 7` : "—"}
              </dd>
            </div>
            <div className="rounded-xl border border-[var(--line)] bg-black/20 p-3">
              <dt className="text-[11px] uppercase tracking-[0.12em] text-[var(--muted)]">
                Retention check
              </dt>
              <dd className="mt-1 font-semibold">
                {adaptation.retentionChecked
                  ? `Verified (${adaptation.retentionGapHours ?? "?"}h gap)`
                  : "Not verified yet"}
              </dd>
            </div>
          </dl>

          {retentionDue && (
            <p
              className={`rounded-xl border px-3.5 py-2.5 text-xs ${
                retentionDue.due
                  ? "border-[var(--accent)]/45 bg-[var(--accent)]/10 text-[var(--text)]"
                  : "border-[var(--line)] bg-black/20 text-[var(--muted)]"
              }`}
            >
              {retentionDue.due ? "Retention check due: " : "Retention status: "}
              {retentionDue.reason}
            </p>
          )}

          {adaptation.cellCoverage.isUnequal && (
            <p className="rounded-xl border border-[color-mix(in_srgb,var(--warn)_40%,var(--line))] bg-black/20 px-3.5 py-2.5 text-xs text-[var(--warn)]">
              Unequal exposure cell sets: {adaptation.cellCoverage.matchedKeys.length} matched,{" "}
              {adaptation.cellCoverage.missingInLatestKeys.length} missing in latest,{" "}
              {adaptation.cellCoverage.missingInEarliestKeys.length} missing in earliest. Deltas use matched cells only.
            </p>
          )}

          {adaptation.perCellDeltas.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[var(--muted)]">
                Matched per-cell deltas (earliest → latest)
              </p>
              <ul className="space-y-1.5 text-xs">
                {adaptation.perCellDeltas.map((d) => (
                  <li
                    key={d.cellKey}
                    className="rounded-lg border border-[var(--line)] bg-black/20 px-3 py-2 flex flex-wrap justify-between gap-2"
                  >
                    <span className="font-medium">
                      {d.scenarioId} ({d.engagementType}/{d.movementAmplitudeBand})
                    </span>
                    <span className="tabular-nums text-[var(--muted)]">
                      Hit {d.hitRateDelta >= 0 ? "+" : ""}
                      {Math.round(d.hitRateDelta * 100)}pp
                      {d.flickDurationDeltaMs !== null
                        ? ` · Flick ${d.flickDurationDeltaMs > 0 ? "+" : ""}${d.flickDurationDeltaMs.toFixed(0)} ms`
                        : ""}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {adaptation.notes.length > 0 && (
            <ul className="list-disc pl-5 text-xs text-[var(--muted)] space-y-1">
              {adaptation.notes.map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
          )}
        </section>

        <section className="glass rounded-2xl p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-xs font-medium uppercase tracking-[0.18em] text-[var(--accent)]">
                Evidence gates (experimental)
              </p>
              <h3 className="display mt-1 text-xl font-semibold">
                Confidence ceiling: <span className="capitalize">{evidenceGates.confidenceCeiling}</span>
              </h3>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            {(["HOLD", "TRAIN", "ADAPT", "TUNE"] as const).map((outcome) => {
              const allowed = evidenceGates.allowedOutcomes.includes(outcome);
              return (
                <span
                  key={outcome}
                  className={`rounded-full border px-3 py-1 text-xs font-semibold ${
                    allowed
                      ? "border-[var(--good)]/40 bg-[var(--good)]/10 text-[var(--good)]"
                      : "border-[var(--line)] bg-black/25 text-[var(--muted)] line-through opacity-75"
                  }`}
                >
                  {outcome}
                </span>
              );
            })}
          </div>

          {comparison ? (
            <p className="text-xs text-[var(--muted)]">
              Evaluating matched comparison vs <strong className="text-[var(--text)]">{candidateLabel}</strong> (
              {comparison.matchedPairs.length} matched cell{comparison.matchedPairs.length === 1 ? "" : "s"},{" "}
              {comparison.orderControlled ? "order-controlled" : "not order-controlled"}).
            </p>
          ) : (
            <p className="text-xs text-[var(--muted)]">
              No controlled candidate comparison sessions exist yet. Run an <strong className="text-[var(--text)]">ABBA</strong> comparison in the Aim Lab tab before <strong className="text-[var(--text)]">TUNE</strong> can unlock.
            </p>
          )}

          <ul className="space-y-1.5 text-xs">
            {GATE_LABELS.map(({ key, label }) => {
              const passed = evidenceGates.gateChecks[key];
              return (
                <li
                  key={key}
                  className="flex items-center justify-between gap-2 rounded-lg border border-[var(--line)] bg-black/20 px-3 py-1.5"
                >
                  <span>{label}</span>
                  <span className={passed ? "font-semibold text-[var(--good)]" : "text-[var(--muted)]"}>
                    {passed ? "Pass" : "Pending"}
                  </span>
                </li>
              );
            })}
          </ul>

          {evidenceGates.tradeOffNotes.length > 0 && (
            <div className="rounded-xl border border-[color-mix(in_srgb,var(--warn)_40%,var(--line))] bg-black/20 p-3 space-y-1 text-xs">
              <p className="font-semibold uppercase tracking-[0.12em] text-[var(--warn)]">
                Observed trade-offs
              </p>
              <ul className="list-disc pl-4 space-y-1 text-[var(--muted)]">
                {evidenceGates.tradeOffNotes.map((note) => (
                  <li key={note}>{note}</li>
                ))}
              </ul>
            </div>
          )}

          {tensions.length > 0 && (
            <div className="rounded-xl border border-[color-mix(in_srgb,var(--warn)_40%,var(--line))] bg-black/20 p-3.5 space-y-2">
              <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[var(--warn)]">
                Subjective / objective tensions
              </p>
              <ul className="space-y-1.5 text-xs">
                {tensions.map((t) => (
                  <li key={`${t.dimension}-${t.description}`}>
                    <span className="font-medium text-[var(--text)]">{t.description}</span>{" "}
                    <span className="text-[var(--muted)]">{t.implication}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      </div>

      {learningCurve && learningCurve.length > 0 && (
        <section className="glass rounded-2xl p-6 space-y-4">
          <div>
            <p className="text-xs font-medium uppercase tracking-[0.18em] text-[var(--accent)]">
              Learning curve
            </p>
            <h3 className="display mt-1 text-xl font-semibold">
              Exposure progression across dated sessions
            </h3>
            <p className="mt-1 text-xs text-[var(--muted)]">
              Each exposure keeps individual scenario cells and dimensions visible — never collapsed into one scalar score.
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[44rem] text-left text-xs">
              <thead>
                <tr className="border-b border-[var(--line)] uppercase tracking-[0.12em] text-[var(--muted)]">
                  <th className="py-2 pr-3">Date</th>
                  <th className="py-2 pr-3">Type</th>
                  <th className="py-2 pr-3">Familiarity</th>
                  <th className="py-2 pr-3">Scenario cell</th>
                  <th className="py-2 pr-3">Trials</th>
                  <th className="py-2 pr-3">Hit</th>
                  <th className="py-2 pr-3">Overshoot</th>
                  <th className="py-2 pr-3">Flick ms</th>
                  <th className="py-2">Track on-target</th>
                </tr>
              </thead>
              <tbody>
                {learningCurve.flatMap((point, idx) =>
                  point.cells.map((cell) => (
                    <tr
                      key={`${point.sessionId}-${cell.cellKey}`}
                      className="border-b border-[var(--line)]/50"
                    >
                      <td className="py-2 pr-3 whitespace-nowrap text-[var(--muted)]">
                        #{idx + 1} · {new Date(point.recordedAt).toLocaleDateString()}
                      </td>
                      <td className="py-2 pr-3">
                        {point.isRetentionCheck ? (
                          <span className="rounded-full bg-[var(--accent)]/15 px-2 py-0.5 text-[var(--accent)] font-medium">
                            Retention
                          </span>
                        ) : (
                          "Exposure"
                        )}
                      </td>
                      <td className="py-2 pr-3 tabular-nums">
                        {point.familiarity !== null ? `${point.familiarity}/7` : "—"}
                      </td>
                      <td className="py-2 pr-3 font-medium">
                        {cell.scenarioId} ({cell.engagementType}/{cell.movementAmplitudeBand})
                      </td>
                      <td className="py-2 pr-3 tabular-nums">{cell.trialCount}</td>
                      <td className="py-2 pr-3 tabular-nums">{Math.round(cell.hitRate * 100)}%</td>
                      <td className="py-2 pr-3 tabular-nums">
                        {cell.overshootRate !== null ? `${Math.round(cell.overshootRate * 100)}%` : "—"}
                      </td>
                      <td className="py-2 pr-3 tabular-nums">
                        {cell.medianFlickDurationMs !== null
                          ? `${cell.medianFlickDurationMs.toFixed(0)} ms`
                          : "—"}
                      </td>
                      <td className="py-2 tabular-nums">
                        {cell.meanTrackingTimeOnTarget !== null
                          ? `${Math.round(cell.meanTrackingTimeOnTarget * 100)}%`
                          : "—"}
                      </td>
                    </tr>
                  )),
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
