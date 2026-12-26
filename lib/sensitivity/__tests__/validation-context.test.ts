import assert from "node:assert/strict";
import test from "node:test";
import { summarizeMatchContext } from "../validation-context";

test("match context summary computes contextual means and forbids causal claims", () => {
  const empty = summarizeMatchContext([]);
  assert.equal(empty.matchesSampled, 0);
  assert.equal(empty.headshotPercentMean, null);
  assert.equal(empty.causalClaimAllowed, false);

  const summary = summarizeMatchContext([
    { matchId: "m-1", headshotPercent: 20, adr: 140, kills: 15, deaths: 10, acs: 210, rrChange: 18 },
    { matchId: "m-2", headshotPercent: 26, adr: 160, kills: 18, deaths: 12, acs: 230, rrChange: -12 },
  ]);
  assert.equal(summary.matchesSampled, 2);
  assert.equal(summary.headshotPercentMean, 23);
  assert.equal(summary.adrMean, 150);
  assert.equal(summary.kdMean, 1.5);
  assert.equal(summary.acsMean, 220);
  assert.equal(summary.netRr, 6);
  assert.equal(summary.causalClaimAllowed, false);
  assert.ok(summary.disclaimer.toLowerCase().includes("not prove"));
});
