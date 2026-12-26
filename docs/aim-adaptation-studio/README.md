# Aim Adaptation Studio

> **Status:** Foundation complete (Architecture, docs, core domain model, SQLite persistence, unit tests). 3D laboratory, API routes, UI, and AI coach wiring are planned for subsequent sessions. See [IMPLEMENTATION_STATUS.md](./IMPLEMENTATION_STATUS.md) for current state and next task.

## Overview

The **Aim Adaptation Studio** is an AI-assisted aiming analysis and adaptation system built inside `valorant-coach`. It is **not** a traditional sensitivity finder, sensitivity calculator, or simple A/B test.

Instead, it models the interaction between a player's:

- Hardware and physical constraints (mouse, DPI, polling rate, mousepad usable space, grip, arm/wrist/hybrid style).
- VALORANT-equivalent sensitivity configuration and full change history.
- Multi-dimensional aiming behavior measured across matched, repeatable 3D scenarios.
- Self-reported subjective state (comfort, confidence, familiarity, fatigue) — stored separately from objective telemetry.
- Repeated exposure, learning curves, adaptation rate, and delayed retention.
- Contextual real-game performance from HenrikDev match history (never treated as proof of causation).

## Central Question

> **"Should the player change their sensitivity, improve their technique, or give themselves more time to adapt?"**

## Four Distinct Outcomes

| Outcome | Meaning | When it applies |
| --- | --- | --- |
| **TRAIN** | Keep current sensitivity; target technique | Weakness persists across controlled conditions or points to braking, hesitation, smoothing, or stopping habits rather than scale mismatch. |
| **TUNE** | Small, evidence-supported sensitivity adjustment | Converging, repeatable evidence across matched scenarios shows a systematic trade-off improvable by a small shift (e.g., mousepad saturation or chronic directional error despite stable braking). |
| **ADAPT** | Hold a promising new config and run structured exposure | Early performance is depressed or noisy, or familiarity is low, while trajectory/trade-offs suggest adaptation is still incomplete. |
| **HOLD** | Keep existing config; insufficient evidence | Sample size too small, fatigue/order confounds unresolved, conflicting metrics with low confidence, or retention unverified. |

These outcomes are evidence-gated states — never arbitrary labels assigned by an LLM.

## Non-Negotiable Principles

1. **Poor aim ≠ bad sensitivity.** Never assume accuracy loss implies a wrong sensitivity.
2. **Higher accuracy ≠ better sensitivity.** Preserve close- vs long-range and flicking vs tracking trade-offs.
3. **Never conflate comfort, confidence, and familiarity.** Track each separately as self-reported fields.
4. **Never infer psychological traits from mouse movement.** Subjective state comes only from player reports.
5. **No single composite score.** Keep individual skill dimensions visible so trade-offs cannot be hidden.
6. **Separate immediate performance from adaptation and retention.** Poor first runs are not automatic rejections; strong first runs are not automatic winners.
7. **Deterministic math, structured AI interpretation.** The AI explains measured evidence and flags uncertainty; it never computes core stats or invents data.
8. **Contextual match validation only.** HenrikDev match stats provide real-world context, not causal proof that a sensitivity change caused RR or HS% movement.
9. **No unauthorized integrations.** Zero game memory reading, hooks, or overlays.
10. **Privacy by design.** Private sensitivity profiles are never keyed solely by Riot ID.

## Documentation Map

| Document | Purpose |
| --- | --- |
| [PRODUCT_SPEC.md](./PRODUCT_SPEC.md) | Complete product scope, functional requirements, and non-goals |
| [PLAYER_MODEL.md](./PLAYER_MODEL.md) | Hardware profile, behavioral telemetry dimensions, subjective state separation |
| [EXPERIMENT_ENGINE.md](./EXPERIMENT_ENGINE.md) | Protocols, randomization, carryover/fatigue controls, adaptation & retention |
| [AI_COACH.md](./AI_COACH.md) | AI coach responsibilities, hard guardrails, prompt strategy, structured output |
| [ARCHITECTURE.md](./ARCHITECTURE.md) | Module boundaries and integration with existing Next.js + SQLite + AI layers |
| [DATA_MODEL.md](./DATA_MODEL.md) | Versioned SQLite schema, relationships, ownership & privacy model |
| [ROADMAP.md](./ROADMAP.md) | Phased implementation plan with clear checkpoints |
| [IMPLEMENTATION_STATUS.md](./IMPLEMENTATION_STATUS.md) | Living source of truth for resuming across sessions |
