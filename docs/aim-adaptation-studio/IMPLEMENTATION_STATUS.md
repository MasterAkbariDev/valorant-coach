# Implementation Status — Aim Adaptation Studio

> **Living Source of Truth.** When the user says **"continue"**, read this file first, inspect `git status` and the active branch, verify implemented files, and resume directly from **Exact Next Task**.

## Session Info

- **Last Updated:** 2026-12-26 (Phase 4 Calibrated 3D Aim Lab MVP completed)
- **Branch:** `feat/aim-adaptation-studio-foundation` (branched from `main` at `e1a0728`)
- **Merged to `main`:** No (never merge without explicit user instruction)

## Completed Work

### 1. Phase 1 Foundation (`daa610a`) & Hardening (`4fa6c17`) — Complete
- 9-document specification suite under `docs/aim-adaptation-studio/`.
- Pure domain models under `lib/sensitivity/` with separated target range (m), target angular size (deg), movement amplitude (deg), and explicit engagement type.
- Time-weighted (dt-trapezoidal) tracking metrics, matched-cell adaptation comparisons, qualified `performanceDrift`, strengthened `TUNE` evidence gates, versioned SQLite migrations v1 + v2, and CI test runner.

### 2. Phase 2 — Studio API, Integrity & Integration Tests (`e2930f8`, `2c3ac8e`) — Complete
- Owner isolation via hashed `HttpOnly` cookie (`aim_studio_owner`).
- Atomic profile + initial sensitivity creation, strict trial/session/config/scenario & subjective relationship validation, summary config ownership checks, and HTTP-level integration tests against isolated temporary SQLite DB.

### 3. Phase 3 — Studio UI Shell & Player Profile Screens (`77eb893`) — Complete
- `Studio` nav pill (`/studio`) in `components/AppHeader.tsx`.
- Modular components: `ProfileSetup`, `ProfileEditor`, `SensitivityHistory`, `SubjectiveCheckIn`, `ScenarioSummary`, `AdaptationStatus`, `StudioDashboard`, and typed `studio-client.ts`.

### 4. Phase 4 — Calibrated 3D Aim Laboratory MVP (Current Commit)
- Installed React 19-compatible packages: `three@^0.188.0`, `@react-three/fiber@^9.8.2`, `@react-three/drei@^10.7.9`, `@types/three@^0.188.0`.
- `lib/sensitivity/lab.ts` — pure deterministic lab engine:
  - Fixed VALORANT 103° horizontal FOV → aspect-ratio vertical FOV conversion (`verticalFovDegForAspect`).
  - Raw mouse count calibration (`mouseCountsToAngles` with `0.07 deg/count`, `-0` normalized).
  - 360° physical swipe calibration evaluator (`evaluateCalibrationSwipe`).
  - 6 calibrated core scenarios (`micro_precision_long_v1`, `flick_close_wide_v1`, `flick_medium_v1`, `flick_long_v1`, `tracking_smooth_med_v1`, `tracking_reversal_med_v1`) with explicit target range (m), angular diameter (deg), movement amplitude range (deg), and engagement type.
  - Seeded deterministic flick spawn and smooth/reversal tracking trajectory functions.
  - `buildTrialTelemetryFromSamples` extracting path length, primary ballistic stop, initial signed error, discrete micro-corrections, residual stopping speed, and full timestamped samples.
- `lib/sensitivity/studio-client.ts` — added `createStudioSession`, `recordStudioTrial`, and `completeStudioSession`.
- `components/studio/lab/AimLabViewport.tsx` — Three.js / R3F client viewport with Pointer Lock raw deltas, clean range grid, angular reference markers, crosshair, live trial HUD, and 360° calibration check mode (uses `frameState.camera` inside `useFrame` for clean React 19 `react-hooks/immutability` compliance).
- `components/studio/lab/AimLabPanel.tsx` — dynamically imports `AimLabViewport` (`ssr: false`), manages scenario/protocol selection, streams objective telemetry to `/api/studio/sessions` (`record_trial`), completes blocks, and prompts a separate post-block subjective check-in (`record_subjective`).
- `components/studio/StudioDashboard.tsx` & `ScenarioSummary.tsx` — wired `Aim Lab (3D)` tab and updated empty-state copy.
- `lib/sensitivity/__tests__/lab.test.ts` — 3 new unit test suites covering FOV/yaw calibration, seeded determinism, and trajectory telemetry extraction.

## Verification Results

- **`npm test`:** Passed (`14/14` — 12 domain/lab/repository tests + 2 HTTP route integration test suites).
- **`npm run lint`:** Passed (`0 errors, 6 pre-existing warnings` in untouched `components/ValorantMedia.tsx` and `lib/gemini/generate.ts`; `0 warnings` in all new/changed files).
- **`npm run build`:** Passed (Next.js `16.3.1` Turbopack production build; `/studio` compiled with dynamically loaded 3D lab).

## Known Issues & Limitations

- Phase 5 controlled comparison runner (`ABBA` / Latin square UI + `CandidateComparisonInput` builder in `/api/studio/summary`) is not yet implemented, so `TUNE` remains safely gated.
- Browser Pointer Lock requires interactive user click inside a real browser window; automated headless verification of real mouse hardware polling cannot replace manual physical 360° calibration checks.
- All numerical thresholds (stroke stop speed `35 deg/s`, min progress `0.35`, correction peak `20 deg/s`, range/amplitude bands, tracking gap `100ms`, CV ceiling `0.35`) remain experimental defaults.
- `package-lock.json` was updated by `npm install` to lock the new 3D dependencies so `npm ci` succeeds in CI (note: it previously had a 1-line uncommitted diff).

## Remaining Roadmap

- **Phase 5:** Controlled comparison pairing builder (`CandidateComparisonInput`), `ABBA`/counterbalanced runner UI, learning-curve charts, delayed retention scheduler, expanded scenarios (switching, tactical peeks).
- **Phase 6:** AI Coach integration (`lib/sensitivity/coach.ts` reusing `lib/ai/coach.ts` + guardrail verifier + UI).
- **Phase 7:** Real-game contextual HenrikDev validation lifecycle UI & API.

## Exact Next Task

**Phase 5 — Experiment & Adaptation Engine Expansion:**
1. Add a deterministic `buildCandidateComparisons` helper in `lib/sensitivity/experiments.ts` that pairs matched equivalent cells across `controlled_comparison` sessions (verifying order control, replication count, and direction consistency) to produce `CandidateComparisonInput`.
2. Wire `buildCandidateComparisons` into `app/api/studio/summary/route.ts` so `evaluateEvidenceGates` evaluates real matched candidate comparisons when available (staying safely locked when absent).
3. Add a multi-block `controlled_comparison` runner mode in `AimLabPanel.tsx` supporting seeded `ABBA` / counterbalanced block sequences, carryover window tagging (`isCarryoverWindow`), and warmup exclusion.
4. Add learning-curve delta views and delayed retention prompt/check status in the Studio dashboard.
5. Add unit + API integration tests for `buildCandidateComparisons` and controlled comparison sessions, run `npm test`, `npm run lint`, and `npm run build`, update this file, and commit.
