# Experiment & Adaptation Engine

## 1. Goal

Determine whether an observed performance difference is driven by:
1. Sensitivity scale effects,
2. Technique/execution factors (braking, hesitation, pathing),
3. Familiarity/adaptation effects,
4. Fatigue, warmup, or testing-order confounds, or
5. Noise / insufficient evidence.

## 2. Protocol Types

| Protocol | Purpose | Key Controls |
| --- | --- | --- |
| `baseline` | Establish current-config reference across core scenario cells. | Familiar config only; warm-up block tagged separately; minimum trials per cell. |
| `controlled_comparison` | Compare 2+ sensitivity configs on matched scenarios. | Seeded counterbalanced ordering (e.g., `ABBA` / Latin square); rest breaks; washout notes. |
| `adaptation_tracking` | Repeated exposures on a candidate config over days. | Identical scenario suite & distance bands; logs exposure index and elapsed hours. |
| `retention_check` | Re-test after delay window (`>= 24h` experimental default) to verify learning stuck. | No pre-test tuning; compares against initial baseline and last adaptation session. |
| `validation` | Independent scenario(s) not used during selection/tuning. | Prevents overfitting to one drill pattern; optional pairing with real-game validation period. |

## 3. Confound Controls

### 3.1 Testing Order & Carryover
- Comparison sessions generate a deterministic, repeatable block order using a seeded PRNG or counterbalanced sequence (`A -> B -> B -> A` for 2 configs; balanced cyclic rotation for ≥ 3).
- `randomizationSeed`, `blockIndex`, and `trialIndexInBlock` are persisted on every session/trial.
- First trials after a sensitivity switch are flagged as transition/carryover-exposed (`isCarryoverWindow`) so immediate shock can be analyzed separately from steady-state block performance.

### 3.2 Warmup & Performance Drift
- Warmup blocks (`blockRole: "warmup"`) are excluded from primary comparison statistics while still preserved in SQLite.
- Within each session, early vs late block segments compute descriptive **`performanceDrift`** (tagged `descriptive_only` by default). It is upgraded to `fatigue_corroborated` **only** when independent fatigue evidence is present (e.g., self-reported fatigue `>= 5/7`).
- Sessions with high self-reported fatigue (`>= 5/7`, experimental) are flagged as `fatigueConfounded` so recommendations downgrade confidence or block `TUNE`.

### 3.3 Matched & Repeatable Scenarios
- Comparisons are only valid within identical `(scenarioId, mode, engagementType, distanceBand, movementAmplitudeBand)` cells.
- Adaptation deltas compare **only the intersection of equivalent matched cells** across exposures; missing or unequal cells are explicitly reported via `cellCoverage` and disjoint cell sets yield `inconclusive` with `null` deltas.
- `TUNE` requires a matched, order-controlled candidate comparison with `>= minTrialsPerCell` on both configs, `>= minSessionsForTune` replicated sessions, acceptable uncertainty (consistent direction + bounded flick-duration CV), clean tracking sampling intervals, and a meaningful effect size exceeding experimental thresholds.

## 4. Minimum Evidence Gates (Experimental Defaults)

All thresholds are centralized in `lib/sensitivity/recommendations.ts` and explicitly tagged `EXPERIMENTAL`:

| Gate | Default | Purpose |
| --- | --- | --- |
| `MIN_TRIALS_PER_CELL` | `10` | Minimum non-warmup trials per `(scenario, distanceBand)` cell for basic summary stability. |
| `MIN_SESSIONS_FOR_TUNE` | `2` | Require replication across at least 2 sessions before recommending `TUNE`. |
| `MIN_EXPOSURES_FOR_ADAPT_DECISION` | `3` | Do not reject or finalize a new sensitivity after 1–2 exposures. |
| `RETENTION_GAP_HOURS` | `24` | Minimum gap between adaptation block and retention check. |
| `HIGH_FATIGUE_RATING` | `5` (of 7) | Self-reported threshold flagging potential fatigue confound. |
| `MAX_NOVELTY_FAMILIARITY` | `3` (of 7) | Low familiarity signals active adaptation window rather than steady state. |
| `MIN_MEANINGFUL_OVERSHOOT_DELTA` | `0.08` (8pp) | Guard against reacting to tiny random fluctuation in overshoot/undershoot rate. |

These constants are starting hypotheses to be calibrated once real player telemetry exists — never presented as universal truths.

## 5. Adaptation State Machine

```mermaid
stateDiagram-v2
    [*] --> baseline_needed
    baseline_needed --> collecting: Baseline session started
    collecting --> adapting: New config with low familiarity or <3 exposures
    collecting --> inconclusive: High variance / confounds / mixed trade-offs
    adapting --> adapting: Trajectory still shifting across exposures
    adapting --> stabilized: >=3 exposures, variance narrowed, retention checked
    adapting --> inconclusive: Plateaued with conflicting dimensions or high fatigue
    stabilized --> collecting: New experiment or config change started
    inconclusive --> collecting: More matched data collected
```

## 6. Interpreting Overshoot / Undershoot Carefully

- **High overshoot rate** triggers checking:
  - Braking smoothness / stopping precision (poor deceleration = `TRAIN` candidate, not automatic sensitivity drop).
  - Familiarity rating (novel higher sens often spikes overshoot transiently = `ADAPT` candidate).
  - Consistency across distance bands (only close-range overshoot vs universal overshoot).
- **High undershoot rate** triggers checking:
  - Initial ballistic error vs micro-correction count (hesitation / stopping early = `TRAIN`).
  - Mousepad usable width saturation (running out of room on wide sweeps = possible `TUNE` context).
  - Fatigue drift (late-block undershoot rise = rest / `HOLD`).
