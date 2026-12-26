# Architecture — Aim Adaptation Studio

## 1. Existing Repository Stack (Preserved)

- **Framework:** Next.js `16.3.1` (App Router) + React `19.2.8` + TypeScript `5` (`strict: true`).
- **Styling:** Tailwind CSS `v4` with theme tokens (`crimson`, `ion`, `protocol`, `radiant`) via `data-theme`.
- **Database:** SQLite via `better-sqlite3` (`data/coach.db`, WAL mode) in `lib/db.ts`.
- **AI Layer:** `lib/ai/coach.ts` (multi-provider fallback), `lib/ai/openai.ts`, `lib/gemini/*`.
- **External API:** HenrikDev VALORANT API client in `lib/valorant/*`.
- **Existing Routes:** `/` (`Dashboard.tsx`), `/review` (`ClipReviewForm.tsx`), API routes under `app/api/*`.
- **Runtime:** Node `v24.16.0` (supports native `node --test` with erasable TypeScript syntax).

## 2. Target Module Layout

```text
lib/
  db.ts                         # Existing DB singleton + shared getDb() + foreign_keys=ON
  ai/coach.ts                   # Reused as-is by future Aim Coach service
  valorant/*                    # Reused as-is for optional contextual match validation
  sensitivity/                  # NEW: Self-contained domain & persistence layer
    index.ts                    # Barrel exports
    types.ts                    # Core domain types (subjective vs objective strictly separated)
    validation.ts               # Zero-dependency runtime input validators
    player-profile.ts           # VALORANT sens/yaw math, hardware checks, profile helpers
    metrics.ts                  # Deterministic multi-dimensional aim telemetry calculations
    experiments.ts              # Protocols, counterbalanced ordering, scenario cell helpers
    adaptation.ts               # Learning-curve deltas, retention checks, state machine
    recommendations.ts          # TRAIN/TUNE/ADAPT/HOLD gates, conflict detection, thresholds
    repository.ts               # Versioned idempotent SQLite migrations + CRUD repository
    __tests__/                  # Native node:test suite (in-memory SQLite + pure unit tests)
      foundation.test.ts

docs/aim-adaptation-studio/     # Persistent design & continuation docs

# Future phases (NOT created in foundation run):
app/studio/page.tsx             # Next.js route for Aim Adaptation Studio
app/api/studio/*/route.ts       # CRUD, session ingest, coach analysis, validation API routes
components/studio/*             # Profile UI, 3D Lab (dynamic import, ssr:false), Charts, Coach UI
```

## 3. Dependency Rules

1. `lib/sensitivity/*` (excluding `repository.ts`) must remain **pure, deterministic, and browser-safe** so both API routes and future client-side 3D lab code can share exact formulas (yaw math, validation, live metric previews).
2. Internal imports within `lib/sensitivity/` use relative `./*.ts`-compatible paths so `node --test` runs directly without bundling or extra test frameworks.
3. Only `lib/sensitivity/repository.ts` imports `better-sqlite3` / `lib/db.ts` (server-only).
4. Future 3D scene (`three`, `@react-three/fiber`, `@react-three/drei`) will be installed only when Phase 3 begins and loaded via `next/dynamic` with `{ ssr: false }`.
5. No edits to `components/Dashboard.tsx`, `app/api/analyze`, `app/api/match-review`, or existing `advice` / `match_reviews` tables until the UI navigation link phase.

## 4. Integration Points with Existing Code

| Existing file | Future integration |
| --- | --- |
| `lib/db.ts` | Exports `getDb()` (already updated minimally in foundation to enable `foreign_keys = ON` and share connection). |
| `components/AppHeader.tsx` | Add `"studio"` nav pill linking to `/studio` once Phase 2/3 UI ships. |
| `lib/ai/coach.ts` | Called by future `lib/sensitivity/coach.ts` using `generateCoachText`. |
| `lib/valorant/client.ts` | Called by future validation route to snapshot contextual HenrikDev match metrics. |
| `lib/env.ts` | Reuses `aiEnabled()` and existing key/redaction helpers. |

## 5. Why No New Dependencies in Foundation

- Validation uses compact TypeScript guards (`validation.ts`) instead of adding Zod.
- Testing uses Node 24's built-in `node:test` + `node:assert/strict` (zero Jest/Vitest overhead).
- `better-sqlite3` is already installed and works cleanly with `:memory:` in unit tests.
