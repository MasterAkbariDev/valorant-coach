"use client";

import { describeSpeedAccuracyProfile } from "@/lib/sensitivity/subjective-estimator";
import type { ScenarioCellSummary } from "@/lib/sensitivity/types";

function pct(value: number | null): string {
  if (value === null) return "—";
  return `${Math.round(value * 100)}%`;
}

function num(value: number | null, suffix = ""): string {
  if (value === null) return "—";
  return `${value.toFixed(1)}${suffix}`;
}

export default function ScenarioSummary({
  summaries,
}: {
  summaries: ScenarioCellSummary[];
}) {
  if (!summaries.length) {
    return (
      <section className="glass rounded-2xl p-6 space-y-2">
        <p className="text-xs font-medium uppercase tracking-[0.18em] text-[var(--accent)]">
          Multi-dimensional telemetry
        </p>
        <h3 className="display text-xl font-semibold">Scenario cell breakdown</h3>
        <p className="text-sm text-[var(--muted)]">
          No objective trials have been recorded yet for this sensitivity configuration.
          Open the <strong className="text-[var(--text)]">3D Aim Lab</strong> tab to run a calibrated flick, micro-adjust, or tracking block.
        </p>
      </section>
    );
  }

  const flickCells = summaries.filter((s) => s.mode !== "tracking");
  const trackingCells = summaries.filter((s) => s.mode === "tracking");

  return (
    <section className="glass rounded-2xl p-6 space-y-5">
      <div>
        <p className="text-xs font-medium uppercase tracking-[0.18em] text-[var(--accent)]">
          Multi-dimensional telemetry
        </p>
        <h3 className="display mt-1 text-xl font-semibold">Scenario cell breakdown</h3>
        <p className="mt-1 text-sm text-[var(--muted)]">
          Individual dimensions are preserved separately by target range, movement amplitude, engagement type, and mode — no single composite score hides trade-offs.
        </p>
      </div>

      {flickCells.length > 0 && (
        <div className="space-y-2">
          <h4 className="text-xs font-semibold uppercase tracking-[0.16em] text-[var(--muted)]">
            Flick / Micro-adjust / Switching cells
          </h4>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[54rem] text-left text-sm">
              <thead>
                <tr className="border-b border-[var(--line)] text-xs uppercase tracking-[0.12em] text-[var(--muted)]">
                  <th className="py-2 pr-3">Scenario</th>
                  <th className="py-2 pr-3">Engagement</th>
                  <th className="py-2 pr-3">Range</th>
                  <th className="py-2 pr-3">Amplitude</th>
                  <th className="py-2 pr-3">Trials</th>
                  <th className="py-2 pr-3">Hit</th>
                  <th className="py-2 pr-3">Overshoot</th>
                  <th className="py-2 pr-3">Undershoot</th>
                  <th className="py-2 pr-3">Flick ms</th>
                  <th className="py-2 pr-3">Path eff.</th>
                  <th className="py-2 pr-3">Style / profile</th>
                  <th className="py-2">Perf. drift</th>
                </tr>
              </thead>
              <tbody>
                {flickCells.map((cell) => {
                  const profileTag = describeSpeedAccuracyProfile(cell);
                  const toneClass =
                    profileTag.tone === "good"
                      ? "bg-[var(--good)]/15 text-[var(--good)]"
                      : profileTag.tone === "warn"
                        ? "bg-[var(--warn)]/15 text-[var(--warn)]"
                        : profileTag.tone === "accent"
                          ? "bg-[var(--accent)]/15 text-[var(--accent)]"
                          : "bg-white/10 text-[var(--muted)]";
                  return (
                  <tr
                    key={`${cell.scenarioId}-${cell.engagementType}-${cell.distanceBand}-${cell.movementAmplitudeBand}`}
                    className="border-b border-[var(--line)]/60"
                  >
                    <td className="py-2.5 pr-3 font-medium">{cell.scenarioId}</td>
                    <td className="py-2.5 pr-3 text-[var(--muted)]">{cell.engagementType}</td>
                    <td className="py-2.5 pr-3">
                      {cell.distanceBand}
                      {cell.targetRangeM !== null ? ` (${cell.targetRangeM.toFixed(0)}m)` : ""}
                    </td>
                    <td className="py-2.5 pr-3">{cell.movementAmplitudeBand}</td>
                    <td className="py-2.5 pr-3 tabular-nums">{cell.trialCount}</td>
                    <td className="py-2.5 pr-3 tabular-nums">{pct(cell.hitRate)}</td>
                    <td className="py-2.5 pr-3 tabular-nums">{pct(cell.overshootRate)}</td>
                    <td className="py-2.5 pr-3 tabular-nums">{pct(cell.undershootRate)}</td>
                    <td className="py-2.5 pr-3 tabular-nums">{num(cell.medianFlickDurationMs, " ms")}</td>
                    <td className="py-2.5 pr-3 tabular-nums">{pct(cell.medianPathEfficiency)}</td>
                    <td className="py-2.5 pr-3">
                      <span
                        title={profileTag.detail}
                        className={`whitespace-nowrap rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${toneClass}`}
                      >
                        {profileTag.label}
                      </span>
                    </td>
                    <td className="py-2.5 text-xs">
                      <span className="text-[var(--text)] tabular-nums">
                        {cell.performanceDrift.flickDurationDeltaMs !== null
                          ? `${cell.performanceDrift.flickDurationDeltaMs > 0 ? "+" : ""}${cell.performanceDrift.flickDurationDeltaMs.toFixed(0)} ms`
                          : "—"}
                      </span>
                      <span className="block text-[var(--muted)]">
                        {cell.performanceDrift.interpretationStatus === "fatigue_corroborated"
                          ? "Fatigue corroborated"
                          : "Descriptive only"}
                      </span>
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {trackingCells.length > 0 && (
        <div className="space-y-2">
          <h4 className="text-xs font-semibold uppercase tracking-[0.16em] text-[var(--muted)]">
            Tracking cells (time-weighted)
          </h4>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[46rem] text-left text-sm">
              <thead>
                <tr className="border-b border-[var(--line)] text-xs uppercase tracking-[0.12em] text-[var(--muted)]">
                  <th className="py-2 pr-3">Scenario</th>
                  <th className="py-2 pr-3">Engagement</th>
                  <th className="py-2 pr-3">Range</th>
                  <th className="py-2 pr-3">Trials</th>
                  <th className="py-2 pr-3">Time on target</th>
                  <th className="py-2 pr-3">Mean error</th>
                  <th className="py-2 pr-3">Capture quality</th>
                  <th className="py-2">Perf. drift</th>
                </tr>
              </thead>
              <tbody>
                {trackingCells.map((cell) => (
                  <tr
                    key={`${cell.scenarioId}-${cell.engagementType}-${cell.distanceBand}-${cell.movementAmplitudeBand}`}
                    className="border-b border-[var(--line)]/60"
                  >
                    <td className="py-2.5 pr-3 font-medium">{cell.scenarioId}</td>
                    <td className="py-2.5 pr-3 text-[var(--muted)]">{cell.engagementType}</td>
                    <td className="py-2.5 pr-3">{cell.distanceBand}</td>
                    <td className="py-2.5 pr-3 tabular-nums">{cell.trialCount}</td>
                    <td className="py-2.5 pr-3 tabular-nums">{pct(cell.meanTrackingTimeOnTarget)}</td>
                    <td className="py-2.5 pr-3 tabular-nums">{num(cell.meanTrackingErrorDeg, "°")}</td>
                    <td className="py-2.5 pr-3">
                      {cell.trackingQualityWarning ? (
                        <span className="text-xs text-[var(--warn)]">Irregular interval / gap</span>
                      ) : (
                        <span className="text-xs text-[var(--good)]">Valid</span>
                      )}
                    </td>
                    <td className="py-2.5 text-xs text-[var(--muted)]">
                      {cell.performanceDrift.interpretationStatus === "fatigue_corroborated"
                        ? "Fatigue corroborated"
                        : "Descriptive only"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}
