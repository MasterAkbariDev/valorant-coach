import type { ValidationContextSummary } from "./types";

export const NON_CAUSAL_VALIDATION_DISCLAIMER =
  "Contextual match statistics only — shifts in HS%, ADR, K/D, ACS, or RR reflect many confounding factors and do NOT prove that a sensitivity change caused them.";

export interface ContextualMatchInput {
  matchId: string;
  headshotPercent: number;
  adr?: number;
  kills: number;
  deaths: number;
  acs: number;
  rrChange?: number;
}

function mean(values: number[]): number | null {
  if (!values.length) return null;
  return Number((values.reduce((acc, v) => acc + v, 0) / values.length).toFixed(2));
}

/**
 * Aggregates contextual HenrikDev match metrics into a strictly non-causal
 * `ValidationContextSummary`. Never claims causation from match results.
 */
export function summarizeMatchContext(
  matches: ContextualMatchInput[],
): ValidationContextSummary {
  if (!matches.length) {
    return {
      matchesSampled: 0,
      headshotPercentMean: null,
      adrMean: null,
      kdMean: null,
      acsMean: null,
      netRr: null,
      causalClaimAllowed: false,
      disclaimer: NON_CAUSAL_VALIDATION_DISCLAIMER,
    };
  }

  const adrVals = matches
    .map((m) => m.adr)
    .filter((v): v is number => typeof v === "number" && Number.isFinite(v));
  const kdVals = matches.map((m) => (m.deaths > 0 ? m.kills / m.deaths : m.kills));
  const rrVals = matches
    .map((m) => m.rrChange)
    .filter((v): v is number => typeof v === "number" && Number.isFinite(v));

  return {
    matchesSampled: matches.length,
    headshotPercentMean: mean(matches.map((m) => m.headshotPercent)),
    adrMean: mean(adrVals),
    kdMean: mean(kdVals),
    acsMean: mean(matches.map((m) => m.acs)),
    netRr: rrVals.length ? rrVals.reduce((acc, v) => acc + v, 0) : null,
    causalClaimAllowed: false,
    disclaimer: NON_CAUSAL_VALIDATION_DISCLAIMER,
  };
}
