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

## Phase 4 — Calibrated 3D Aim Laboratory (MVP)
- [ ] Evaluate and install `three`, `@react-three/fiber`, `@react-three/drei` (and `@types/three`).
- [ ] Build dynamically imported client-only (`ssr: false`) 3D viewport with Pointer Lock raw input calibration (`0.07 deg/count`).
- [ ] Add calibration check widget (verify 360° swipe matches physical `cm/360°`).
- [ ] Implement initial core scenarios:
  - Precision / micro-adjustment
  - Short / medium / long-range flicking (with trajectory sampling)
  - Smooth tracking & direction reversal tracking
- [ ] Stream objective angular telemetry into `aim_trials` and prompt separate post-block subjective check-in.

## Phase 5 — Experiment & Adaptation Engine Expansion
- [ ] Multi-block controlled comparison runner (`ABBA` / Latin square with washout & carryover window tagging).
- [ ] Learning-curve charts (within-session and cross-session per dimension).
- [ ] Delayed retention test scheduler & comparison view.
- [ ] Extended scenarios: close-range wide engagements, target switching, tactical peeks.

## Phase 6 — AI Coach Integration
- [ ] Create `lib/sensitivity/coach.ts` reusing `lib/ai/coach.ts` (`generateCoachText`).
- [ ] Add structured prompt + JSON schema (`AI_COACH.md`) enforcing evidence gates, uncertainty, and subjective-objective tension reporting.
- [ ] Add server-side guardrail verifier (rejects invented `evidenceRefs` or illegal gate overrides).
- [ ] Add `app/api/studio/coach/route.ts` persisting to `aim_observations` and `aim_recommendations`.
- [ ] Build Coach UI showing `TRAIN` / `TUNE` / `ADAPT` / `HOLD`, rejected alternatives, targeted questions, and next experiment launcher.

## Phase 7 — Real-Game Contextual Validation
- [ ] Connect optional linked Riot ID to existing HenrikDev client (`lib/valorant/*`).
- [ ] Create validation period lifecycle (create, attach matches, post-match subjective check-in, close).
- [ ] Display contextual match trend clearly labeled as non-causal alongside lab retention data.
