import type Database from "better-sqlite3";
import { getDb } from "../db";
import type {
  AiObservation,
  ExperimentSession,
  HardwareConfig,
  PlannedBlock,
  PlayerProfile,
  Recommendation,
  RiotRegionCode,
  SensitivityConfig,
  SessionMetadata,
  SubjectiveReport,
  TrialMetrics,
  TrialRecord,
  TrialTelemetry,
  ValidationContextSummary,
  ValidationPeriod,
} from "./types";
import { calculateDerivedSensitivity } from "./player-profile";

interface Migration {
  version: number;
  name: string;
  up: (db: Database.Database) => void;
}

const AIM_MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: "001_aim_adaptation_foundation",
    up: (db) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS aim_player_profiles (
          id TEXT PRIMARY KEY,
          owner_key_hash TEXT,
          display_label TEXT NOT NULL,
          linked_riot_id TEXT,
          linked_region TEXT,
          hardware_json TEXT NOT NULL,
          active_sensitivity_config_id TEXT,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_aim_profiles_owner
          ON aim_player_profiles (owner_key_hash);

        CREATE INDEX IF NOT EXISTS idx_aim_profiles_linked_riot
          ON aim_player_profiles (linked_riot_id, linked_region);

        CREATE TABLE IF NOT EXISTS aim_sensitivity_configs (
          id TEXT PRIMARY KEY,
          profile_id TEXT NOT NULL,
          valorant_sensitivity REAL NOT NULL,
          scoped_multiplier REAL NOT NULL DEFAULT 1.0,
          dpi INTEGER NOT NULL,
          edpi REAL NOT NULL,
          cm_per_360 REAL NOT NULL,
          source TEXT NOT NULL,
          note TEXT,
          created_at INTEGER NOT NULL,
          FOREIGN KEY (profile_id) REFERENCES aim_player_profiles(id) ON DELETE CASCADE
        );

        CREATE INDEX IF NOT EXISTS idx_aim_sens_profile_created
          ON aim_sensitivity_configs (profile_id, created_at DESC);

        CREATE TABLE IF NOT EXISTS aim_experiment_sessions (
          id TEXT PRIMARY KEY,
          profile_id TEXT NOT NULL,
          protocol TEXT NOT NULL,
          status TEXT NOT NULL,
          randomization_seed TEXT,
          block_order_json TEXT NOT NULL,
          metadata_json TEXT NOT NULL,
          started_at INTEGER NOT NULL,
          completed_at INTEGER,
          FOREIGN KEY (profile_id) REFERENCES aim_player_profiles(id) ON DELETE CASCADE
        );

        CREATE INDEX IF NOT EXISTS idx_aim_sessions_profile_started
          ON aim_experiment_sessions (profile_id, started_at DESC);

        CREATE TABLE IF NOT EXISTS aim_trials (
          id TEXT PRIMARY KEY,
          session_id TEXT NOT NULL,
          profile_id TEXT NOT NULL,
          sensitivity_config_id TEXT NOT NULL,
          scenario_id TEXT NOT NULL,
          mode TEXT NOT NULL,
          distance_band TEXT NOT NULL,
          block_role TEXT NOT NULL,
          block_index INTEGER NOT NULL,
          trial_index INTEGER NOT NULL,
          is_carryover_window INTEGER NOT NULL DEFAULT 0,
          telemetry_json TEXT NOT NULL,
          metrics_json TEXT NOT NULL,
          recorded_at INTEGER NOT NULL,
          FOREIGN KEY (session_id) REFERENCES aim_experiment_sessions(id) ON DELETE CASCADE,
          FOREIGN KEY (profile_id) REFERENCES aim_player_profiles(id) ON DELETE CASCADE,
          FOREIGN KEY (sensitivity_config_id) REFERENCES aim_sensitivity_configs(id) ON DELETE RESTRICT
        );

        CREATE INDEX IF NOT EXISTS idx_aim_trials_session_order
          ON aim_trials (session_id, block_index, trial_index);

        CREATE INDEX IF NOT EXISTS idx_aim_trials_cell_lookup
          ON aim_trials (profile_id, sensitivity_config_id, scenario_id, distance_band);

        CREATE TABLE IF NOT EXISTS aim_subjective_reports (
          id TEXT PRIMARY KEY,
          profile_id TEXT NOT NULL,
          session_id TEXT,
          sensitivity_config_id TEXT,
          phase TEXT NOT NULL,
          comfort INTEGER CHECK (comfort IS NULL OR (comfort BETWEEN 1 AND 7)),
          confidence INTEGER CHECK (confidence IS NULL OR (confidence BETWEEN 1 AND 7)),
          fatigue INTEGER CHECK (fatigue IS NULL OR (fatigue BETWEEN 1 AND 7)),
          familiarity INTEGER CHECK (familiarity IS NULL OR (familiarity BETWEEN 1 AND 7)),
          notes TEXT,
          recorded_at INTEGER NOT NULL,
          FOREIGN KEY (profile_id) REFERENCES aim_player_profiles(id) ON DELETE CASCADE,
          FOREIGN KEY (session_id) REFERENCES aim_experiment_sessions(id) ON DELETE SET NULL,
          FOREIGN KEY (sensitivity_config_id) REFERENCES aim_sensitivity_configs(id) ON DELETE SET NULL
        );

        CREATE INDEX IF NOT EXISTS idx_aim_subjective_profile_time
          ON aim_subjective_reports (profile_id, recorded_at DESC);

        CREATE TABLE IF NOT EXISTS aim_observations (
          id TEXT PRIMARY KEY,
          profile_id TEXT NOT NULL,
          session_id TEXT,
          model TEXT NOT NULL,
          prompt_version TEXT NOT NULL,
          input_hash TEXT NOT NULL,
          observation_json TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          FOREIGN KEY (profile_id) REFERENCES aim_player_profiles(id) ON DELETE CASCADE,
          FOREIGN KEY (session_id) REFERENCES aim_experiment_sessions(id) ON DELETE SET NULL
        );

        CREATE TABLE IF NOT EXISTS aim_recommendations (
          id TEXT PRIMARY KEY,
          profile_id TEXT NOT NULL,
          observation_id TEXT,
          outcome TEXT NOT NULL CHECK (outcome IN ('TRAIN', 'TUNE', 'ADAPT', 'HOLD')),
          confidence TEXT NOT NULL CHECK (confidence IN ('low', 'moderate', 'high')),
          status TEXT NOT NULL,
          recommendation_json TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          resolved_at INTEGER,
          FOREIGN KEY (profile_id) REFERENCES aim_player_profiles(id) ON DELETE CASCADE,
          FOREIGN KEY (observation_id) REFERENCES aim_observations(id) ON DELETE SET NULL
        );

        CREATE INDEX IF NOT EXISTS idx_aim_recs_profile_created
          ON aim_recommendations (profile_id, created_at DESC);

        CREATE TABLE IF NOT EXISTS aim_validation_periods (
          id TEXT PRIMARY KEY,
          profile_id TEXT NOT NULL,
          recommendation_id TEXT,
          sensitivity_config_id TEXT NOT NULL,
          status TEXT NOT NULL,
          started_at INTEGER NOT NULL,
          ended_at INTEGER,
          match_ids_json TEXT NOT NULL,
          context_summary_json TEXT NOT NULL,
          post_match_notes TEXT,
          FOREIGN KEY (profile_id) REFERENCES aim_player_profiles(id) ON DELETE CASCADE,
          FOREIGN KEY (recommendation_id) REFERENCES aim_recommendations(id) ON DELETE SET NULL,
          FOREIGN KEY (sensitivity_config_id) REFERENCES aim_sensitivity_configs(id) ON DELETE RESTRICT
        );
      `);
    },
  },
  {
    version: 2,
    name: "002_scenario_geometry_separation",
    up: (db) => {
      db.exec(`
        ALTER TABLE aim_trials ADD COLUMN engagement_type TEXT NOT NULL DEFAULT 'unspecified';
        ALTER TABLE aim_trials ADD COLUMN movement_amplitude_band TEXT NOT NULL DEFAULT 'medium';
        ALTER TABLE aim_trials ADD COLUMN target_range_m REAL;
        ALTER TABLE aim_trials ADD COLUMN target_angular_size_deg REAL;

        CREATE INDEX IF NOT EXISTS idx_aim_trials_geometry_cell
          ON aim_trials (
            profile_id,
            sensitivity_config_id,
            scenario_id,
            engagement_type,
            distance_band,
            movement_amplitude_band
          );
      `);
    },
  },
];

/**
 * Runs all pending Aim Adaptation Studio SQLite migrations idempotently.
 * Safe to invoke repeatedly; leaves legacy `advice` and `match_reviews` tables untouched.
 */
export function migrateAimSchema(database: Database.Database): number[] {
  database.pragma("foreign_keys = ON");
  database.exec(`
    CREATE TABLE IF NOT EXISTS aim_schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at INTEGER NOT NULL
    );
  `);

  const appliedRows = database
    .prepare<[], { version: number }>("SELECT version FROM aim_schema_migrations ORDER BY version ASC")
    .all();
  const applied = new Set(appliedRows.map((row) => row.version));

  const newlyApplied: number[] = [];
  const recordMigration = database.prepare(
    "INSERT INTO aim_schema_migrations (version, name, applied_at) VALUES (?, ?, ?)",
  );

  for (const migration of AIM_MIGRATIONS) {
    if (applied.has(migration.version)) continue;
    const run = database.transaction(() => {
      migration.up(database);
      recordMigration.run(migration.version, migration.name, Date.now());
    });
    run();
    newlyApplied.push(migration.version);
  }

  return newlyApplied;
}

function parseJson<T>(raw: string, label: string): T {
  try {
    return JSON.parse(raw) as T;
  } catch (err) {
    throw new Error(`Corrupt JSON in ${label}: ${err instanceof Error ? err.message : String(err)}`);
  }
}

export function createAimRepository(database: Database.Database) {
  migrateAimSchema(database);

  function getProfile(profileId: string): PlayerProfile | null {
    const row = database
      .prepare<
        [string],
        {
          id: string;
          owner_key_hash: string | null;
          display_label: string;
          linked_riot_id: string | null;
          linked_region: string | null;
          hardware_json: string;
          active_sensitivity_config_id: string | null;
          created_at: number;
          updated_at: number;
        }
      >("SELECT * FROM aim_player_profiles WHERE id = ?")
      .get(profileId);
    if (!row) return null;
    return {
      id: row.id,
      ownerKeyHash: row.owner_key_hash,
      displayLabel: row.display_label,
      linkedRiotId: row.linked_riot_id,
      linkedRegion: row.linked_region as RiotRegionCode | null,
      hardware: parseJson<HardwareConfig>(row.hardware_json, "aim_player_profiles.hardware_json"),
      activeSensitivityConfigId: row.active_sensitivity_config_id,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  function listProfilesByOwner(ownerKeyHash: string): PlayerProfile[] {
    const rows = database
      .prepare<
        [string],
        {
          id: string;
          owner_key_hash: string | null;
          display_label: string;
          linked_riot_id: string | null;
          linked_region: string | null;
          hardware_json: string;
          active_sensitivity_config_id: string | null;
          created_at: number;
          updated_at: number;
        }
      >("SELECT * FROM aim_player_profiles WHERE owner_key_hash = ? ORDER BY updated_at DESC")
      .all(ownerKeyHash);
    return rows.map((row) => ({
      id: row.id,
      ownerKeyHash: row.owner_key_hash,
      displayLabel: row.display_label,
      linkedRiotId: row.linked_riot_id,
      linkedRegion: row.linked_region as RiotRegionCode | null,
      hardware: parseJson<HardwareConfig>(row.hardware_json, "aim_player_profiles.hardware_json"),
      activeSensitivityConfigId: row.active_sensitivity_config_id,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }));
  }

  function saveProfile(profile: PlayerProfile): void {
    database
      .prepare(
        `INSERT INTO aim_player_profiles (
           id, owner_key_hash, display_label, linked_riot_id, linked_region,
           hardware_json, active_sensitivity_config_id, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           owner_key_hash = excluded.owner_key_hash,
           display_label = excluded.display_label,
           linked_riot_id = excluded.linked_riot_id,
           linked_region = excluded.linked_region,
           hardware_json = excluded.hardware_json,
           active_sensitivity_config_id = excluded.active_sensitivity_config_id,
           updated_at = excluded.updated_at`,
      )
      .run(
        profile.id,
        profile.ownerKeyHash,
        profile.displayLabel,
        profile.linkedRiotId,
        profile.linkedRegion,
        JSON.stringify(profile.hardware),
        profile.activeSensitivityConfigId,
        profile.createdAt,
        profile.updatedAt,
      );
  }

  function saveProfileWithInitialSensitivity(
    profile: PlayerProfile,
    initialConfig: SensitivityConfig | null,
  ): void {
    const tx = database.transaction(() => {
      saveProfile(profile);
      if (initialConfig) {
        database
          .prepare(
            `INSERT INTO aim_sensitivity_configs (
               id, profile_id, valorant_sensitivity, scoped_multiplier, dpi,
               edpi, cm_per_360, source, note, created_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            initialConfig.id,
            initialConfig.profileId,
            initialConfig.valorantSensitivity,
            initialConfig.scopedMultiplier,
            initialConfig.dpi,
            initialConfig.derived.edpi,
            initialConfig.derived.cmPer360,
            initialConfig.source,
            initialConfig.note,
            initialConfig.createdAt,
          );
        database
          .prepare(
            "UPDATE aim_player_profiles SET active_sensitivity_config_id = ?, updated_at = ? WHERE id = ?",
          )
          .run(initialConfig.id, profile.updatedAt, profile.id);
      }
    });
    tx();
  }

  function insertSensitivityConfig(config: SensitivityConfig, setActive = true): void {
    const tx = database.transaction(() => {
      database
        .prepare(
          `INSERT INTO aim_sensitivity_configs (
             id, profile_id, valorant_sensitivity, scoped_multiplier, dpi,
             edpi, cm_per_360, source, note, created_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          config.id,
          config.profileId,
          config.valorantSensitivity,
          config.scopedMultiplier,
          config.dpi,
          config.derived.edpi,
          config.derived.cmPer360,
          config.source,
          config.note,
          config.createdAt,
        );

      if (setActive) {
        database
          .prepare(
            "UPDATE aim_player_profiles SET active_sensitivity_config_id = ?, updated_at = ? WHERE id = ?",
          )
          .run(config.id, Date.now(), config.profileId);
      }
    });
    tx();
  }

  function listSensitivityConfigs(profileId: string): SensitivityConfig[] {
    const profile = getProfile(profileId);
    const usableWidthCm = profile?.hardware.usableWidthCm ?? null;
    const rows = database
      .prepare<
        [string],
        {
          id: string;
          profile_id: string;
          valorant_sensitivity: number;
          scoped_multiplier: number;
          dpi: number;
          source: string;
          note: string | null;
          created_at: number;
        }
      >("SELECT * FROM aim_sensitivity_configs WHERE profile_id = ? ORDER BY created_at DESC")
      .all(profileId);
    return rows.map((row) => ({
      id: row.id,
      profileId: row.profile_id,
      valorantSensitivity: row.valorant_sensitivity,
      scopedMultiplier: row.scoped_multiplier,
      dpi: row.dpi,
      derived: calculateDerivedSensitivity({
        valorantSensitivity: row.valorant_sensitivity,
        dpi: row.dpi,
        usableWidthCm,
      }),
      source: row.source as SensitivityConfig["source"],
      note: row.note,
      createdAt: row.created_at,
    }));
  }

  function saveSession(session: ExperimentSession): void {
    database
      .prepare(
        `INSERT INTO aim_experiment_sessions (
           id, profile_id, protocol, status, randomization_seed,
           block_order_json, metadata_json, started_at, completed_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           status = excluded.status,
           metadata_json = excluded.metadata_json,
           completed_at = excluded.completed_at`,
      )
      .run(
        session.id,
        session.profileId,
        session.protocol,
        session.status,
        session.randomizationSeed,
        JSON.stringify(session.blockOrder),
        JSON.stringify(session.metadata),
        session.startedAt,
        session.completedAt,
      );
  }

  function getSession(sessionId: string): ExperimentSession | null {
    const row = database
      .prepare<
        [string],
        {
          id: string;
          profile_id: string;
          protocol: string;
          status: string;
          randomization_seed: string | null;
          block_order_json: string;
          metadata_json: string;
          started_at: number;
          completed_at: number | null;
        }
      >("SELECT * FROM aim_experiment_sessions WHERE id = ?")
      .get(sessionId);
    if (!row) return null;
    return {
      id: row.id,
      profileId: row.profile_id,
      protocol: row.protocol as ExperimentSession["protocol"],
      status: row.status as ExperimentSession["status"],
      randomizationSeed: row.randomization_seed,
      blockOrder: parseJson<PlannedBlock[]>(row.block_order_json, "aim_experiment_sessions.block_order_json"),
      metadata: parseJson<SessionMetadata>(row.metadata_json, "aim_experiment_sessions.metadata_json"),
      startedAt: row.started_at,
      completedAt: row.completed_at,
    };
  }

  function listSessions(profileId: string): ExperimentSession[] {
    const rows = database
      .prepare<
        [string],
        {
          id: string;
          profile_id: string;
          protocol: string;
          status: string;
          randomization_seed: string | null;
          block_order_json: string;
          metadata_json: string;
          started_at: number;
          completed_at: number | null;
        }
      >("SELECT * FROM aim_experiment_sessions WHERE profile_id = ? ORDER BY started_at DESC")
      .all(profileId);
    return rows.map((row) => ({
      id: row.id,
      profileId: row.profile_id,
      protocol: row.protocol as ExperimentSession["protocol"],
      status: row.status as ExperimentSession["status"],
      randomizationSeed: row.randomization_seed,
      blockOrder: parseJson<PlannedBlock[]>(row.block_order_json, "aim_experiment_sessions.block_order_json"),
      metadata: parseJson<SessionMetadata>(row.metadata_json, "aim_experiment_sessions.metadata_json"),
      startedAt: row.started_at,
      completedAt: row.completed_at,
    }));
  }

  function insertTrial(trial: TrialRecord): void {
    database
      .prepare(
        `INSERT INTO aim_trials (
           id, session_id, profile_id, sensitivity_config_id, scenario_id,
           mode, engagement_type, distance_band, movement_amplitude_band,
           target_range_m, target_angular_size_deg, block_role, block_index,
           trial_index, is_carryover_window, telemetry_json, metrics_json, recorded_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        trial.id,
        trial.sessionId,
        trial.profileId,
        trial.sensitivityConfigId,
        trial.scenarioId,
        trial.mode,
        trial.engagementType,
        trial.distanceBand,
        trial.movementAmplitudeBand,
        trial.targetRangeM,
        trial.targetAngularSizeDeg,
        trial.blockRole,
        trial.blockIndex,
        trial.trialIndex,
        trial.isCarryoverWindow ? 1 : 0,
        JSON.stringify(trial.telemetry),
        JSON.stringify(trial.metrics),
        trial.recordedAt,
      );
  }

  function listTrialsForSession(sessionId: string): TrialRecord[] {
    const rows = database
      .prepare<
        [string],
        {
          id: string;
          session_id: string;
          profile_id: string;
          sensitivity_config_id: string;
          scenario_id: string;
          mode: string;
          engagement_type: string;
          distance_band: string;
          movement_amplitude_band: string;
          target_range_m: number | null;
          target_angular_size_deg: number | null;
          block_role: string;
          block_index: number;
          trial_index: number;
          is_carryover_window: number;
          telemetry_json: string;
          metrics_json: string;
          recorded_at: number;
        }
      >("SELECT * FROM aim_trials WHERE session_id = ? ORDER BY block_index ASC, trial_index ASC")
      .all(sessionId);
    return rows.map((row) => ({
      id: row.id,
      sessionId: row.session_id,
      profileId: row.profile_id,
      sensitivityConfigId: row.sensitivity_config_id,
      scenarioId: row.scenario_id,
      mode: row.mode as TrialRecord["mode"],
      engagementType: row.engagement_type as TrialRecord["engagementType"],
      distanceBand: row.distance_band as TrialRecord["distanceBand"],
      movementAmplitudeBand: row.movement_amplitude_band as TrialRecord["movementAmplitudeBand"],
      targetRangeM: row.target_range_m,
      targetAngularSizeDeg: row.target_angular_size_deg,
      blockRole: row.block_role as TrialRecord["blockRole"],
      blockIndex: row.block_index,
      trialIndex: row.trial_index,
      isCarryoverWindow: row.is_carryover_window === 1,
      telemetry: parseJson<TrialTelemetry>(row.telemetry_json, "aim_trials.telemetry_json"),
      metrics: parseJson<TrialMetrics>(row.metrics_json, "aim_trials.metrics_json"),
      recordedAt: row.recorded_at,
    }));
  }

  function insertSubjectiveReport(report: SubjectiveReport): void {
    database
      .prepare(
        `INSERT INTO aim_subjective_reports (
           id, profile_id, session_id, sensitivity_config_id, phase,
           comfort, confidence, fatigue, familiarity, notes, recorded_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        report.id,
        report.profileId,
        report.sessionId,
        report.sensitivityConfigId,
        report.phase,
        report.comfort,
        report.confidence,
        report.fatigue,
        report.familiarity,
        report.notes,
        report.recordedAt,
      );
  }

  function listSubjectiveReports(profileId: string): SubjectiveReport[] {
    const rows = database
      .prepare<
        [string],
        {
          id: string;
          profile_id: string;
          session_id: string | null;
          sensitivity_config_id: string | null;
          phase: string;
          comfort: number | null;
          confidence: number | null;
          fatigue: number | null;
          familiarity: number | null;
          notes: string | null;
          recorded_at: number;
        }
      >("SELECT * FROM aim_subjective_reports WHERE profile_id = ? ORDER BY recorded_at DESC")
      .all(profileId);
    return rows.map((row) => ({
      id: row.id,
      profileId: row.profile_id,
      sessionId: row.session_id,
      sensitivityConfigId: row.sensitivity_config_id,
      phase: row.phase as SubjectiveReport["phase"],
      comfort: row.comfort as SubjectiveReport["comfort"],
      confidence: row.confidence as SubjectiveReport["confidence"],
      fatigue: row.fatigue as SubjectiveReport["fatigue"],
      familiarity: row.familiarity as SubjectiveReport["familiarity"],
      notes: row.notes,
      recordedAt: row.recorded_at,
    }));
  }

  function listObservations(profileId: string): AiObservation[] {
    const rows = database
      .prepare<
        [string],
        {
          id: string;
          profile_id: string;
          session_id: string | null;
          model: string;
          prompt_version: string;
          input_hash: string;
          observation_json: string;
          created_at: number;
        }
      >("SELECT * FROM aim_observations WHERE profile_id = ? ORDER BY created_at DESC")
      .all(profileId);
    return rows.map((row) => {
      const payload = parseJson<
        Pick<
          AiObservation,
          | "summary"
          | "hypotheses"
          | "tensions"
          | "targetedQuestions"
          | "uncertaintyFactors"
          | "evidenceRefs"
        >
      >(row.observation_json, "aim_observations.observation_json");
      return {
        id: row.id,
        profileId: row.profile_id,
        sessionId: row.session_id,
        model: row.model,
        promptVersion: row.prompt_version,
        inputHash: row.input_hash,
        ...payload,
        createdAt: row.created_at,
      };
    });
  }

  function insertObservation(observation: AiObservation): void {
    const payload = {
      summary: observation.summary,
      hypotheses: observation.hypotheses,
      tensions: observation.tensions,
      targetedQuestions: observation.targetedQuestions,
      uncertaintyFactors: observation.uncertaintyFactors,
      evidenceRefs: observation.evidenceRefs,
    };
    database
      .prepare(
        `INSERT INTO aim_observations (
           id, profile_id, session_id, model, prompt_version,
           input_hash, observation_json, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        observation.id,
        observation.profileId,
        observation.sessionId,
        observation.model,
        observation.promptVersion,
        observation.inputHash,
        JSON.stringify(payload),
        observation.createdAt,
      );
  }

  function insertRecommendation(rec: Recommendation): void {
    const payload = {
      summary: rec.summary,
      rationale: rec.rationale,
      rejectedAlternatives: rec.rejectedAlternatives,
      evidenceRefs: rec.evidenceRefs,
      uncertaintyFactors: rec.uncertaintyFactors,
      nextExperiment: rec.nextExperiment,
    };
    database
      .prepare(
        `INSERT INTO aim_recommendations (
           id, profile_id, observation_id, outcome, confidence,
           status, recommendation_json, created_at, resolved_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        rec.id,
        rec.profileId,
        rec.observationId,
        rec.outcome,
        rec.confidence,
        rec.status,
        JSON.stringify(payload),
        rec.createdAt,
        rec.resolvedAt,
      );
  }

  function listRecommendations(profileId: string): Recommendation[] {
    const rows = database
      .prepare<
        [string],
        {
          id: string;
          profile_id: string;
          observation_id: string | null;
          outcome: string;
          confidence: string;
          status: string;
          recommendation_json: string;
          created_at: number;
          resolved_at: number | null;
        }
      >("SELECT * FROM aim_recommendations WHERE profile_id = ? ORDER BY created_at DESC")
      .all(profileId);
    return rows.map((row) => {
      const payload = parseJson<
        Pick<
          Recommendation,
          | "summary"
          | "rationale"
          | "rejectedAlternatives"
          | "evidenceRefs"
          | "uncertaintyFactors"
          | "nextExperiment"
        >
      >(row.recommendation_json, "aim_recommendations.recommendation_json");
      return {
        id: row.id,
        profileId: row.profile_id,
        observationId: row.observation_id,
        outcome: row.outcome as Recommendation["outcome"],
        confidence: row.confidence as Recommendation["confidence"],
        status: row.status as Recommendation["status"],
        ...payload,
        createdAt: row.created_at,
        resolvedAt: row.resolved_at,
      };
    });
  }

  function saveValidationPeriod(period: ValidationPeriod): void {
    database
      .prepare(
        `INSERT INTO aim_validation_periods (
           id, profile_id, recommendation_id, sensitivity_config_id,
           status, started_at, ended_at, match_ids_json, context_summary_json, post_match_notes
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           status = excluded.status,
           ended_at = excluded.ended_at,
           match_ids_json = excluded.match_ids_json,
           context_summary_json = excluded.context_summary_json,
           post_match_notes = excluded.post_match_notes`,
      )
      .run(
        period.id,
        period.profileId,
        period.recommendationId,
        period.sensitivityConfigId,
        period.status,
        period.startedAt,
        period.endedAt,
        JSON.stringify(period.matchIds),
        JSON.stringify(period.contextSummary),
        period.postMatchNotes,
      );
  }

  function listValidationPeriods(profileId: string): ValidationPeriod[] {
    const rows = database
      .prepare<
        [string],
        {
          id: string;
          profile_id: string;
          recommendation_id: string | null;
          sensitivity_config_id: string;
          status: string;
          started_at: number;
          ended_at: number | null;
          match_ids_json: string;
          context_summary_json: string;
          post_match_notes: string | null;
        }
      >("SELECT * FROM aim_validation_periods WHERE profile_id = ? ORDER BY started_at DESC")
      .all(profileId);
    return rows.map((row) => ({
      id: row.id,
      profileId: row.profile_id,
      recommendationId: row.recommendation_id,
      sensitivityConfigId: row.sensitivity_config_id,
      status: row.status as ValidationPeriod["status"],
      startedAt: row.started_at,
      endedAt: row.ended_at,
      matchIds: parseJson<string[]>(row.match_ids_json, "aim_validation_periods.match_ids_json"),
      contextSummary: parseJson<ValidationContextSummary>(
        row.context_summary_json,
        "aim_validation_periods.context_summary_json",
      ),
      postMatchNotes: row.post_match_notes,
    }));
  }

  return {
    getProfile,
    listProfilesByOwner,
    saveProfile,
    saveProfileWithInitialSensitivity,
    insertSensitivityConfig,
    listSensitivityConfigs,
    getSession,
    saveSession,
    listSessions,
    insertTrial,
    listTrialsForSession,
    insertSubjectiveReport,
    listSubjectiveReports,
    listObservations,
    insertObservation,
    insertRecommendation,
    listRecommendations,
    saveValidationPeriod,
    listValidationPeriods,
  };
}

let defaultRepository: ReturnType<typeof createAimRepository> | null = null;
let defaultRepositoryDb: Database.Database | null = null;

/** Shared repository bound to the app's primary SQLite database (`data/coach.db`). */
export function getAimRepository() {
  const currentDb = getDb();
  if (!defaultRepository || defaultRepositoryDb !== currentDb) {
    defaultRepository = createAimRepository(currentDb);
    defaultRepositoryDb = currentDb;
  }
  return defaultRepository;
}
