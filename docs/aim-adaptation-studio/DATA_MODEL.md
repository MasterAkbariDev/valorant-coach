# Data Model — Aim Adaptation Studio (SQLite)

## 1. Existing Tables (Untouched)

- `advice(player_key PK, fingerprint, advice_json, model, created_at)`
- `match_reviews(key PK, review_json, model, created_at)`

Both remain completely unchanged and continue powering ranked coaching and match review.

## 2. Migration Strategy

Versioned, idempotent migrations managed by `aim_schema_migrations`:

```sql
CREATE TABLE IF NOT EXISTS aim_schema_migrations (
  version INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  applied_at INTEGER NOT NULL
);
```

Each migration runs inside a transaction (`db.transaction(...)`). Re-running `migrateAimSchema(db)` is always safe and skips already-applied versions. Foreign keys are enforced (`PRAGMA foreign_keys = ON`).

## 3. Privacy & Ownership Rule

> **Never key private sensitivity profiles by Riot ID alone.**

- Primary key of `aim_player_profiles` is an opaque UUID (`id`).
- Ownership isolation uses an optional hashed owner token (`owner_key_hash`, e.g., SHA-256 of a local client/user secret — never stored raw).
- Optional Riot ID linkage (`linked_riot_id`, `linked_region`) is stored as **nullable contextual metadata** only, indexed non-uniquely so multiple local profiles can exist or a profile can operate completely offline without any Riot ID.

## 4. Tables (Migration v1: `001_aim_adaptation_foundation`)

### `aim_player_profiles`
| Column | Type | Notes |
| --- | --- | --- |
| `id` | `TEXT PK` | UUID |
| `owner_key_hash` | `TEXT NULL` | Hashed ownership token (never Riot ID alone) |
| `display_label` | `TEXT NOT NULL` | User-chosen local label (e.g., "Main Setup") |
| `linked_riot_id` | `TEXT NULL` | Optional `name#tag` for contextual validation |
| `linked_region` | `TEXT NULL` | Optional `eu \| na \| ap \| kr \| latam \| br` |
| `hardware_json` | `TEXT NOT NULL` | Validated `HardwareConfig` JSON |
| `active_sensitivity_config_id` | `TEXT NULL` | Soft pointer to current config |
| `created_at` | `INTEGER NOT NULL` | Epoch ms |
| `updated_at` | `INTEGER NOT NULL` | Epoch ms |

### `aim_sensitivity_configs`
Immutable history of sensitivity configurations per profile.
| Column | Type | Notes |
| --- | --- | --- |
| `id` | `TEXT PK` | UUID |
| `profile_id` | `TEXT NOT NULL FK` | `ON DELETE CASCADE` |
| `valorant_sensitivity` | `REAL NOT NULL` | > 0 |
| `scoped_multiplier` | `REAL NOT NULL` | Default 1.0 |
| `dpi` | `INTEGER NOT NULL` | > 0 |
| `edpi` | `REAL NOT NULL` | Stored derived value for fast query |
| `cm_per_360` | `REAL NOT NULL` | Stored derived value (`0.07 deg/count`) |
| `source` | `TEXT NOT NULL` | `manual \| imported \| experiment_variant \| recommendation_applied` |
| `note` | `TEXT NULL` | Optional reason |
| `created_at` | `INTEGER NOT NULL` | Epoch ms |

### `aim_experiment_sessions`
| Column | Type | Notes |
| --- | --- | --- |
| `id` | `TEXT PK` | UUID |
| `profile_id` | `TEXT NOT NULL FK` | `ON DELETE CASCADE` |
| `protocol` | `TEXT NOT NULL` | `baseline \| controlled_comparison \| adaptation_tracking \| retention_check \| validation` |
| `status` | `TEXT NOT NULL` | `planned \| active \| completed \| aborted` |
| `randomization_seed` | `TEXT NULL` | Deterministic order seed |
| `block_order_json` | `TEXT NOT NULL` | JSON array of planned sensitivity config blocks |
| `metadata_json` | `TEXT NOT NULL` | Carryover notes, warm-up info, environment tags |
| `started_at` | `INTEGER NOT NULL` | Epoch ms |
| `completed_at` | `INTEGER NULL` | Epoch ms |

### `aim_trials` *(extended in Migration v2: `002_scenario_geometry_separation`)*
Objective behavioral telemetry and deterministic metrics — **zero subjective fields**.
| Column | Type | Notes |
| --- | --- | --- |
| `id` | `TEXT PK` | UUID |
| `session_id` | `TEXT NOT NULL FK` | `ON DELETE CASCADE` |
| `profile_id` | `TEXT NOT NULL FK` | `ON DELETE CASCADE` |
| `sensitivity_config_id` | `TEXT NOT NULL FK` | Exact config active during trial |
| `scenario_id` | `TEXT NOT NULL` | e.g., `flick_medium_v1` |
| `mode` | `TEXT NOT NULL` | `flick \| tracking \| switching \| micro_adjust` |
| `engagement_type` | `TEXT NOT NULL` | v2: `close_range \| medium_range \| long_range \| tactical_peek \| unspecified` |
| `distance_band` | `TEXT NOT NULL` | Target range band (`close \| medium \| long` from meters, never amplitude) |
| `movement_amplitude_band` | `TEXT NOT NULL` | v2: `small \| medium \| large` (angular displacement band) |
| `target_range_m` | `REAL NULL` | v2: simulated/physical target range in meters |
| `target_angular_size_deg` | `REAL NULL` | v2: apparent target angular diameter in degrees |
| `block_role` | `TEXT NOT NULL` | `warmup \| primary \| retention \| validation` |
| `block_index` | `INTEGER NOT NULL` | Order control |
| `trial_index` | `INTEGER NOT NULL` | Index within block |
| `is_carryover_window` | `INTEGER NOT NULL` | `0` or `1` (first trials post-switch) |
| `telemetry_json` | `TEXT NOT NULL` | Compact objective raw samples / summary inputs |
| `metrics_json` | `TEXT NOT NULL` | Deterministic multi-dimensional metrics + tracking sampling integrity |
| `recorded_at` | `INTEGER NOT NULL` | Epoch ms |

### `aim_subjective_reports`
Strictly separate table for player-entered internal state.
| Column | Type | Notes |
| --- | --- | --- |
| `id` | `TEXT PK` | UUID |
| `profile_id` | `TEXT NOT NULL FK` | `ON DELETE CASCADE` |
| `session_id` | `TEXT NULL FK` | `ON DELETE SET NULL` |
| `sensitivity_config_id` | `TEXT NULL FK` | `ON DELETE SET NULL` |
| `phase` | `TEXT NOT NULL` | `pre_session \| post_block \| post_session \| post_match` |
| `comfort` | `INTEGER NULL` | 1–7 |
| `confidence` | `INTEGER NULL` | 1–7 |
| `fatigue` | `INTEGER NULL` | 1–7 |
| `familiarity` | `INTEGER NULL` | 1–7 |
| `notes` | `TEXT NULL` | Free-form player context |
| `recorded_at` | `INTEGER NOT NULL` | Epoch ms |

### `aim_observations`
AI coach structured interpretations (audit trail).
| Column | Type | Notes |
| --- | --- | --- |
| `id` | `TEXT PK` | UUID |
| `profile_id` | `TEXT NOT NULL FK` | `ON DELETE CASCADE` |
| `session_id` | `TEXT NULL FK` | `ON DELETE SET NULL` |
| `model` | `TEXT NOT NULL` | e.g., `gemini:gemini-2.5-flash` |
| `prompt_version` | `TEXT NOT NULL` | Version tag for reproducibility |
| `input_hash` | `TEXT NOT NULL` | Hash of deterministic brief |
| `observation_json` | `TEXT NOT NULL` | Structured AI observation JSON |
| `created_at` | `INTEGER NOT NULL` | Epoch ms |

### `aim_recommendations`
Explicit `TRAIN` / `TUNE` / `ADAPT` / `HOLD` decision records.
| Column | Type | Notes |
| --- | --- | --- |
| `id` | `TEXT PK` | UUID |
| `profile_id` | `TEXT NOT NULL FK` | `ON DELETE CASCADE` |
| `observation_id` | `TEXT NULL FK` | `ON DELETE SET NULL` |
| `outcome` | `TEXT NOT NULL` | `TRAIN \| TUNE \| ADAPT \| HOLD` |
| `confidence` | `TEXT NOT NULL` | `low \| moderate \| high` |
| `status` | `TEXT NOT NULL` | `proposed \| accepted \| declined \| superseded \| completed` |
| `recommendation_json` | `TEXT NOT NULL` | Rationale, evidenceRefs, uncertainty, nextExperiment |
| `created_at` | `INTEGER NOT NULL` | Epoch ms |
| `resolved_at` | `INTEGER NULL` | Epoch ms |

### `aim_validation_periods`
Real-game HenrikDev contextual validation windows (never causal claims).
| Column | Type | Notes |
| --- | --- | --- |
| `id` | `TEXT PK` | UUID |
| `profile_id` | `TEXT NOT NULL FK` | `ON DELETE CASCADE` |
| `recommendation_id` | `TEXT NULL FK` | `ON DELETE SET NULL` |
| `sensitivity_config_id` | `TEXT NOT NULL FK` | Config under observation |
| `status` | `TEXT NOT NULL` | `active \| completed \| cancelled` |
| `started_at` | `INTEGER NOT NULL` | Epoch ms |
| `ended_at` | `INTEGER NULL` | Epoch ms |
| `match_ids_json` | `TEXT NOT NULL` | Array of HenrikDev match IDs |
| `context_summary_json` | `TEXT NOT NULL` | Contextual aggregate metrics + disclaimer flag |
| `post_match_notes` | `TEXT NULL` | Player feedback summary |

## 5. Relationships

```mermaid
erDiagram
    aim_player_profiles ||--o{ aim_sensitivity_configs : owns
    aim_player_profiles ||--o{ aim_experiment_sessions : runs
    aim_experiment_sessions ||--o{ aim_trials : records
    aim_sensitivity_configs ||--o{ aim_trials : used_in
    aim_player_profiles ||--o{ aim_subjective_reports : reports
    aim_experiment_sessions ||--o{ aim_subjective_reports : contextualizes
    aim_player_profiles ||--o{ aim_observations : receives
    aim_observations ||--o{ aim_recommendations : supports
    aim_player_profiles ||--o{ aim_validation_periods : validates
    aim_sensitivity_configs ||--o{ aim_validation_periods : tested_in
```
