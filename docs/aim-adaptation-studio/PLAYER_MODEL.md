# Player Model

## 1. Epistemic Boundary

The player model strictly separates **three distinct layers**:

1. **Physical & Configuration Facts** — hardware specs, mousepad usable space, sensitivity settings, and derived physical constants (`cm/360°`, `deg/count`, `eDPI`).
2. **Objective Behavioral Telemetry** — timestamped angular movement samples and trial events measured inside calibrated scenarios, transformed deterministically into multi-dimensional metrics.
3. **Subjective Self-Reports** — player-entered ratings and notes representing internal perception.

> **Hard rule:** Subjective traits (comfort, confidence, fatigue, familiarity) are **never** inferred as facts from mouse movement. Telemetry can reveal *behavioral correlates* (e.g., increased reaction lag or late-block speed drop), which may be compared against self-report to detect mismatches — never equated to psychology.

## 2. Physical & Hardware Configuration

| Field | Type | Notes |
| --- | --- | --- |
| `mouseModel` | `string \| null` | Optional label (e.g., "G Pro X Superlight"). |
| `mouseDpi` | `number` | Validated positive integer (typically 100–32,000). |
| `pollingRateHz` | `number \| null` | e.g., 125, 250, 500, 1000, 2000, 4000, 8000. |
| `mousepadWidthCm` | `number \| null` | Total physical pad width. |
| `mousepadHeightCm` | `number \| null` | Total physical pad height. |
| `usableWidthCm` | `number \| null` | Effective swipe width (defaults to `mousepadWidthCm` when computing estimates; clearly flagged). |
| `gripStyle` | `claw \| palm \| fingertip \| hybrid \| unknown` | Player-declared grip. |
| `aimingStyle` | `wrist \| arm \| hybrid \| unknown` | Primary pivot preference. |

### VALORANT Rotation Calibration

VALORANT horizontal/vertical yaw per raw mouse count (base hipfire, sensitivity 1.0):

- `VALORANT_YAW_DEG_PER_COUNT = 0.07`
- `degPerCount = sens * 0.07`
- `eDPI = dpi * sens`
- `cmPer360 = (360 / (dpi * sens * 0.07)) * 2.54`
- `inPer360 = cmPer360 / 2.54`
- `swipesPer360 = usableWidthCm > 0 ? cmPer360 / usableWidthCm : null`

Physical feasibility flags (informational, NOT prescriptive):
- If `cmPer360 / usableWidthCm > 2.0`, a single 180° turn exceeds one full usable pad swipe — worth surfacing for close-range context, especially for wrist-dominant players.

## 3. Sensitivity History

Every sensitivity change creates an immutable `SensitivityConfig` record with:
- `id` (UUID), `profileId`, `createdAt`
- `valorantSensitivity`, `scopedMultiplier` (optional, default `1.0`)
- `dpi`, `derived` (`edpi`, `degPerCount`, `cmPer360`, `inPer360`)
- `source`: `manual` | `imported` | `experiment_variant` | `recommendation_applied`
- `note`: optional reason for change

Never overwrite prior configs — historical trials reference the exact `sensitivityConfigId` active during the trial.

## 4. Subjective Feedback Model (Separate Storage)

Each subjective check-in is stored in `aim_subjective_reports` (never merged into trial telemetry):

| Dimension | Scale | Operational definition |
| --- | --- | --- |
| `comfort` | 1–7 | Physical ease and absence of strain/awkwardness during aiming. |
| `confidence` | 1–7 | Perceived trust in taking fights and committing to shots. |
| `fatigue` | 1–7 | Perceived physical or mental tiredness (`1` = fresh, `7` = heavily fatigued). |
| `familiarity` | 1–7 | How natural/automatic the current sensitivity feels (`1` = foreign, `7` = second nature). |

Why separate them?
- High **familiarity** with low **comfort** often signals ingrained habit with poor ergonomics.
- High **comfort** with low **confidence** may point to hesitation or technique instability, not physical mismatch.
- High **fatigue** confounds performance comparisons even when comfort and familiarity are high.
- Low **familiarity** immediately after a change explains temporary accuracy dips without condemning the sensitivity.

## 5. Multi-Dimensional Skill Profile

Performance is aggregated per canonical cell `(scenarioId, mode, engagementType, distanceBand, movementAmplitudeBand)` so geometry and trade-offs remain distinct:

- **Target range (`distanceBand`, meters):** `close` (≤ 10m), `medium` (≤ 25m), `long` (> 25m) — never inferred from mouse movement amplitude. *(Experimental thresholds.)*
- **Angular movement amplitude (`movementAmplitudeBand`, degrees):** `small` (< 8°), `medium` (8°–25°), `large` (≥ 25°). *(Experimental thresholds.)*
- **Target angular size (`targetAngularSizeDeg`):** stored separately from world distance and movement amplitude.
- **Engagement type (`engagementType`):** explicitly declared by the scenario (`close_range`, `medium_range`, `long_range`, `tactical_peek`, `unspecified`).
- **Mode split:** `flick` vs `tracking` vs `switching` vs `micro_adjust`.
- **Dimensions preserved:** overshoot/undershoot rates & magnitudes, initial error, micro-correction count/efficiency, smoothness/path efficiency, stopping precision, flick duration, **dt-weighted** tracking time-on-target & mean error (plus sampling-interval integrity flags), dispersion (IQR / CV), exposure trend (matched cells only), and descriptive early-to-late `performanceDrift` (`descriptive_only` unless independent fatigue evidence corroborates it).

## 6. Long-Term Learning & Retention Profile

Derived across multiple dated sessions per `sensitivityConfigId`:
- `exposureCount`: total matched sessions completed.
- `firstExposureAt` / `lastExposureAt`: elapsed adaptation window.
- `earlyToLatestDelta`: change across each metric dimension (never flattened to one scalar).
- `retentionDelta`: performance change after a gap window (`>= 24h`, experimental default) vs peak prior session.
- `learningStatus`: `baseline_needed` | `collecting` | `adapting` | `stabilized` | `inconclusive`.
