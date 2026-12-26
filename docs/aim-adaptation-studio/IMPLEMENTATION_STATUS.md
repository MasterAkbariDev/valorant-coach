# Implementation Status — Aim Adaptation Studio

> **Living Source of Truth.** When the user says **"continue"**, read this file first, inspect `git status` and the active branch, verify implemented files, and resume directly from **Exact Next Task**.

## Session Info

- **Last Updated:** 2026-12-26 (Phase 5 Experiment & Adaptation Engine Expansion completed)
- **Branch:** `feat/aim-adaptation-studio-foundation` (branched from `main` at `e1a0728`)
- **Merged to `main`:** No (never merge without explicit user instruction)

## Completed Work

### 1. Phase 1 Foundation (`daa610a`) & Hardening (`4fa6c17`) — Complete
- 9-document specification suite, pure domain models, geometry separation, dt-weighted tracking, matched-cell adaptation, descriptive `performanceDrift`, strengthened `TUNE` evidence gates, SQLite migrations v1 + v2, CI test runner.

### 2. Phase 2 — Studio API, Integrity & Integration Tests (`e2930f8`, `2c3ac8e`) — Complete
- Owner isolation via hashed `HttpOnly` cookie (`aim_studio_owner`), atomic profile creation, strict trial/session/subjective relationship validation, HTTP-level route integration tests against isolated temporary SQLite DB.

### 3. Phase 3 — Studio UI Shell & Player Profile Screens (`77eb893`) — Complete
- `Studio` nav pill (`/studio`), `ProfileSetup`, `ProfileEditor`, `SensitivityHistory`, `SubjectiveCheckIn`, `ScenarioSummary`, `AdaptationStatus`, `StudioDashboard`, typed `studio-client.ts`.

### 4. Phase 4 — Calibrated 3D Aim Laboratory MVP (`05698f1`) — Complete
- Installed `three@^0.188.0`, `@react-three/fiber@^9.8.2`, `@react-three/drei@^10.7.9`, `@types/three@^0.188.0`.
- Pure lab engine (`lib/sensitivity/lab.ts`), dynamically imported `ssr: false` 3D viewport (`AimLabViewport.tsx`), Pointer Lock raw `0.07 deg/count` rotation, fixed 103° horizontal FOV conversion, 360° calibration check, and core flick/micro/tracking scenarios.

### 5. Phase 5 — Experiment & Adaptation Engine Expansion (Current Commit)
- `lib/sensitivity/experiments.ts`:
  - `buildCandidateComparisons` pairing matched equivalent cells across `controlled_comparison` sessions (excludes warmup and carryover windows by default, verifies seeded counterbalanced order control, tracks replication count and direction consistency across sessions).
  - `buildLearningCurve` projecting chronological exposure snapshots per scenario cell.
  - `evaluateRetentionDue` checking experimental `24h` delayed retention window.
- `lib/sensitivity/lab.ts` — added `switching_med_v1` (`switching`, 18m) and `tactical_peek_long_v1` (`micro_adjust`, `tactical_peek`, 28m).
- `app/api/studio/summary/route.ts` — accepts optional validated `candidateConfigId`, builds real `CandidateComparisonInput` when matched `controlled_comparison` sessions exist, and returns `availableCandidateIds`, `comparison`, `retentionDue`, and `learningCurve`.
- `components/studio/lab/AimLabPanel.tsx` — multi-block `ABBA` / counterbalanced comparison runner with candidate selector, optional excluded warmup block, rest/switch interstitial, automatic `isCarryoverWindow` tagging, and post-session subjective check-in.
- `components/studio/AdaptationStatus.tsx` — retention due status banner, active comparison indicator, trade-off notes, and chronological learning-curve table.
- `lib/sensitivity/__tests__/experiments.test.ts` — unit tests covering `buildCandidateComparisons` (including warmup/carryover exclusion and direction flipping), learning-curve ordering, retention due check, and expanded scenarios.

## Verification Results

- **`npm test`:** Passed (`16/16` — 14 domain/lab/experiment/repository tests + 2 HTTP route integration test suites).
- **`npm run lint`:** Passed (`0 errors, 6 pre-existing warnings` in untouched `components/ValorantMedia.tsx` and `lib/gemini/generate.ts`; `0 warnings` in all new/changed files).
- **`npm run build`:** Passed (Next.js `16.3.1` Turbopack production build; `/`, `/review`, `/studio`, and all `/api/studio/*` routes compiled cleanly).

## Known Issues & Limitations

- Phase 6 AI Coach (`lib/sensitivity/coach.ts` + `/api/studio/coach`) and Phase 7 HenrikDev contextual validation lifecycle are not yet implemented.
- Physical mouse Pointer Lock calibration cannot be verified headless; run a manual 360° check in a desktop browser.
- All numerical thresholds remain uncalibrated experimental defaults.

## Remaining Roadmap

- **Phase 6:** AI Coach integration (`lib/sensitivity/coach.ts` reusing `lib/ai/coach.ts` + guardrail verifier + `/api/studio/coach` + Coach UI panel).
- **Phase 7:** Real-game contextual HenrikDev validation lifecycle UI & API.

## Exact Next Task

**Phase 6 — AI Coach Integration:**
1. Create `lib/sensitivity/coach.ts` reusing `lib/ai/coach.ts` (`generateCoachText`) with a dedicated system prompt + structured JSON schema matching `docs/aim-adaptation-studio/AI_COACH.md`.
2. Add deterministic server-side guardrail verifier (rejects or downgrades `outcome` to `HOLD` if not in `evidenceGates.allowedOutcomes`, checks `evidenceRefs` against the deterministic input brief, requires uncertainty factors and non-causal language).
3. Add `app/api/studio/coach/route.ts` (`GET` history, `POST` generate) persisting immutable audit records into `aim_observations` and `aim_recommendations` (and enforcing owner isolation via `owner_key_hash`).
4. Add `components/studio/CoachPanel.tsx` and wire a **`Coach`** tab into `StudioDashboard.tsx` displaying `TRAIN` / `TUNE` / `ADAPT` / `HOLD`, rejected alternatives, subjective-objective tensions, targeted questions, and next experiment proposal.
5. Add unit tests for guardrail verification, run `npm test`, `npm run lint`, and `npm run build`, update this file, and commit.
