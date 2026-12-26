# Roadmap — Aim Adaptation Studio

Estimated progression across focused sessions.

## Phase 1 — Foundation *(Complete & Hardened)*
- [x] Dedicated branch `feat/aim-adaptation-studio-foundation`.
- [x] Complete architecture, scientific, product, data, AI, and continuation docs.
- [x] Core TypeScript domain models in `lib/sensitivity/` with strict separation of subjective and objective data.
- [x] Separated target range (meters), target angular size (deg), movement amplitude (deg), and explicit engagement type.
- [x] Zero-dependency validation helpers (including monotonic tracking timestamp checks).
- [x] Deterministic foundational math: VALORANT sensitivity/yaw, mousepad sweep ratio, trial overshoot/undershoot/smoothness, **dt-weighted** tracking + sampling integrity checks, descriptive `performanceDrift`, seeded counterbalanced ordering, matched-cell adaptation deltas, strengthened `TUNE` evidence gates.
- [x] Versioned, idempotent SQLite migrations (`v1` + `v2`) & repository (`aim_*` tables) leaving `advice` and `match_reviews` untouched.
- [x] Dedicated `npm test` runner (`scripts/run-tests.mjs`) wired into GitHub Actions (`.github/workflows/ci.yml`).
- [x] Foundational `node:test` unit tests covering math, validation, geometry separation, time-weighted tracking, matched-cell adaptation, strengthened evidence gates, conflict detection, and in-memory SQLite v1+v2 migrations.

## Phase 2 — Studio API & Profile Management *(Complete)*
- [x] Add `lib/sensitivity/owner.ts` (`HttpOnly` cookie owner token + SHA-256 `owner_key_hash`, never keyed solely by Riot ID).
- [x] Add `app/api/studio/profile/route.ts` (GET/POST/PATCH) with atomic profile + initial sensitivity creation and owner isolation.
- [x] Add `app/api/studio/sensitivity/route.ts` (list history + physical constraint notes, record new immutable sensitivity config).
- [x] Add `app/api/studio/sessions/route.ts` (create planned experiment session, submit objective trials with strict session/config/scenario & geometry validation + separate validated subjective reports, complete session).
- [x] Add `app/api/studio/summary/route.ts` (multi-dimensional summary with config ownership validation + matched-cell adaptation state + strengthened evidence gate output + subjective-objective tension detection).
- [x] Add dedicated HTTP-level API route integration tests (`app/api/studio/__tests__/routes.test.ts`) wired into `npm test` and GitHub Actions.

## Phase 3 — Studio UI Shell & Player Profile Screens *(Complete)*
- [x] Add `Studio` nav pill to `components/AppHeader.tsx`.
- [x] Create `app/studio/page.tsx` respecting existing theme tokens (`crimson`, `ion`, `protocol`, `radiant`).
- [x] Build typed API client helper (`lib/sensitivity/studio-client.ts`).
- [x] Build profile setup wizard (`ProfileSetup.tsx`) & hardware editor (`ProfileEditor.tsx`).
- [x] Build immutable sensitivity history view (`SensitivityHistory.tsx`) & strictly separate subjective check-in form (`SubjectiveCheckIn.tsx`).
- [x] Build multi-dimensional dashboard (`ScenarioSummary.tsx`, `AdaptationStatus.tsx`, `StudioDashboard.tsx`) with honest empty states and explicit `TUNE` gating.

## Phase 4 — Calibrated 3D Aim Laboratory (MVP) *(Complete)*
- [x] Evaluate and install `three@^0.188.0`, `@react-three/fiber@^9.8.2`, `@react-three/drei@^10.7.9`, and `@types/three@^0.188.0` (verified React 19 peer compatibility).
- [x] Build pure calibration, scenario registry, deterministic target/trajectory generator, and telemetry builder (`lib/sensitivity/lab.ts`).
- [x] Build dynamically imported client-only (`ssr: false`) 3D viewport (`components/studio/lab/AimLabViewport.tsx`) with Pointer Lock raw delta movement (`0.07 deg/count`) and fixed 103° horizontal FOV conversion.
- [x] Add physical 360° calibration check widget matching expected raw counts.
- [x] Implement core scenarios: micro-adjustment precision (35m), wide close-range flicks (7m), medium flicks (18m), long-range flicks (35m), smooth tracking (16m), and reversal tracking (16m).
- [x] Wire Aim Lab tab (`AimLabPanel.tsx`) streaming objective telemetry to `/api/studio/sessions` (`record_trial`) and prompting separate post-block subjective check-ins (`record_subjective`).

## Phase 5 — Experiment & Adaptation Engine Expansion *(Complete)*
- [x] Deterministic `buildCandidateComparisons` pairing matched cells across `controlled_comparison` sessions (order-control, carryover/warmup exclusion, replication, direction consistency) wired into `/api/studio/summary`.
- [x] Multi-block controlled comparison runner (`ABBA` / counterbalanced with optional excluded warmup block & automatic carryover window tagging) in `AimLabPanel.tsx`.
- [x] Learning-curve exposure progression table (`buildLearningCurve`) preserving individual dimensions.
- [x] Delayed retention due check (`evaluateRetentionDue`) and dashboard status banner.
- [x] Expanded scenarios: `switching_med_v1` (medium-range target transitions) and `tactical_peek_long_v1` (long-range peek micro-adjustments).

## Phase 6 — AI Coach Integration *(Complete)*
- [x] Create `lib/sensitivity/coach-guardrails.ts` (prompt, JSON schema, prior memory, deterministic guardrail verifier) and `lib/sensitivity/coach.ts` reusing `lib/ai/coach.ts` (`generateCoachText`).
- [x] Enforce deterministic server-side guardrails (downgrades disallowed outcomes to `HOLD`, clamps confidence ceiling, strips fabricated `evidenceRefs`, guarantees `uncertaintyFactors`).
- [x] Add `app/api/studio/coach/route.ts` (`GET` history, `POST` generate) persisting to `aim_observations` and `aim_recommendations` with owner isolation.
- [x] Build `components/studio/CoachPanel.tsx` and wire **`AI Coach`** tab into `StudioDashboard.tsx`.
- [x] Add guardrail unit tests (`lib/sensitivity/__tests__/coach.test.ts`).

## Phase 7 — Real-Game Contextual Validation *(Complete)*
- [x] Connect optional linked Riot ID to existing HenrikDev client (`lib/valorant/client.ts`) via `app/api/studio/validation/route.ts`.
- [x] Add pure non-causal aggregator (`lib/sensitivity/validation-context.ts`, `causalClaimAllowed: false`).
- [x] Implement validation period lifecycle (`GET`, `POST`, `PATCH`: `sync_matches`, `update_notes`, `complete`, `cancel`) persisted in `aim_validation_periods`.
- [x] Build `components/studio/ValidationPanel.tsx` and wire **`Validation`** tab into `StudioDashboard.tsx` clearly labeled as contextual correlation only.
- [x] Add unit tests (`lib/sensitivity/__tests__/validation-context.test.ts`).
