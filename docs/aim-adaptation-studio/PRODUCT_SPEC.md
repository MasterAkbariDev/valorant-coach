# Product Specification — Aim Adaptation Studio

## 1. Purpose

Provide VALORANT players with an evidence-driven studio to diagnose aiming bottlenecks, distinguish sensitivity effects from technique and adaptation effects, and validate decisions safely over time.

## 2. Target Scenarios

The studio must support a player encountering situations such as:

- Strong long-range flicks paired with weak close-range target acquisition or turns.
- Higher click accuracy on lower sensitivity paired with degraded tracking agility and low self-reported confidence.
- Frequent overshoot caused by late deceleration/braking rather than excessive sensitivity.
- Frequent undershoot caused by hesitation, tension, or inconsistent initial flicks.
- Immediate dip when switching away from a deeply familiar sensitivity followed by rapid recovery.
- High subjective comfort masking measurable stopping or micro-correction weaknesses.
- Chasing sensitivity tweaks repeatedly ("sens hopping") instead of practicing targeted skills.

## 3. Core Subsystems

### 3.1 Player Intelligence Profile
- Local, private profile identified by an opaque UUID (`profileId`) and optional owner token hash — never keyed solely by Riot ID.
- Hardware setup: mouse model, DPI, polling rate, mousepad width/height/usable width, grip style, aiming style (`wrist`, `arm`, `hybrid`).
- Current sensitivity config and immutable sensitivity change history (in-game sens, DPI, derived eDPI, cm/360°, in/360°, deg/count).
- Subjective check-ins linked per session or pre/post block: comfort, confidence, fatigue, familiarity (1–7 ordinal scales with optional context note).
- Optional link to a Riot ID (`name#tag:region`) solely for contextual real-game validation lookup via HenrikDev.

### 3.2 3D Aim Laboratory (Future Phase)
- Built with Three.js + React Three Fiber + Drei, dynamically imported on the client (`ssr: false`).
- Uses Pointer Lock raw delta movement calibrated with VALORANT's horizontal yaw constant (`0.07 deg/count`) so camera rotation matches VALORANT 1:1 (accounting for FOV/aspect ratio parity).
- Priority order: input timing accuracy & calibration > consistent measurement > visual polish.
- Planned scenario families:
  1. Precision & micro-adjustment (small angular displacement, tight stop tolerance).
  2. Short-, medium-, and long-range flicking (tagged explicitly by angular distance band).
  3. Overshoot/undershoot diagnostic flicks (records full trajectory for braking analysis).
  4. Moving-target smooth tracking (constant velocity, separated by speed band).
  5. Tracking direction changes / reversals (reaction lag & re-acquisition error).
  6. Close-range engagements (large angular sweeps, mousepad constraint visibility).
  7. Long-range engagements (small target angular size, micro-precision).
  8. Multi-target transitions (switching speed, settling precision).
  9. Tactical peeks & varied engagement distances (counter-strafe timing / crosshair placement context).

### 3.3 Deterministic Aim Intelligence
- Pure, testable TypeScript calculations producing multi-dimensional metrics per trial and per scenario cell.
- Preserves distinct dimensions:
  - Overshoot rate & mean/median magnitude (degrees & target-radius ratio).
  - Undershoot rate & mean/median magnitude.
  - Initial movement error (signed radial/angular error after primary ballistic stroke).
  - Micro-correction count & corrective path ratio.
  - Movement smoothness (path efficiency & jerk/speed-variance proxy).
  - Stopping precision (residual angular speed/drift inside target window).
  - Flick duration (ms) and terminal hit accuracy.
  - Tracking time-on-target ratio and mean tracking lag (ms / deg).
  - Consistency (IQR and coefficient of variation across repeated trials).
  - Exposure delta (change across repeated blocks within and across sessions).
  - Fatigue drift (late-block vs early-block performance shift).
- **Explicit prohibition:** No single opaque "Aim Score" collapsing trade-offs.

### 3.4 Adaptation & Experiment Engine
- Protocol types: `baseline`, `controlled_comparison`, `adaptation_tracking`, `retention_check`, `validation`.
- Deterministic seeded counterbalanced block ordering to control practice/order effects.
- Minimum evidence checks before any sensitivity comparison can exit `HOLD`.
- Separation of:
  - Immediate (acute) performance upon first exposure.
  - Adaptation trajectory across repeated exposures.
  - Delayed retention (re-testing after rest window without re-priming).
- Carryover and fatigue flags logged per session/block.

### 3.5 AI Coach
- Reuses existing multi-provider abstraction (`lib/ai/coach.ts`: Gemini → Groq → Cerebras → OpenRouter → Mistral → Gemini lite).
- Consumes compact deterministic summaries, adaptation state, subjective reports, and prior session hypotheses/decisions.
- Outputs schema-validated structured JSON: outcome proposal (`TRAIN` | `TUNE` | `ADAPT` | `HOLD`), evidence citations, subjective-vs-objective tensions, uncertainty statements, targeted follow-up questions, and next most informative experiment.
- Cannot invent missing metrics, override failed evidence gates into a forced winner, diagnose psychological conditions, or assert causation without evidence.

### 3.6 Real-Game Contextual Validation
- Connects optionally to existing HenrikDev match fetching (`lib/valorant/*`).
- Defines explicit validation windows around an intervention (e.g., baseline window vs post-intervention window).
- Collects player post-match subjective feedback (felt natural, rushed fights, confidence).
- Always labels match stat shifts (HS%, ADR, K/D, ACS, RR) as **contextual correlation only**, never causal proof.

## 4. Non-Goals

- No game memory reading, injection, driver hooks, or overlays.
- No claiming clinical/psychological diagnosis (e.g., anxiety, tilt pathology).
- No forcing a "best sensitivity" output when evidence is noisy or insufficient.
- No rewriting or regressing existing ranked dashboard or `/review` death-clip flows.
- No third-party account system in v1 (local SQLite profile with opaque ownership key).
