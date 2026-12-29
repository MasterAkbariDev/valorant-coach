import type Database from "better-sqlite3";
import { getDb } from "@/lib/db";

type Migration = {
  version: number;
  name: string;
  up: string;
};

const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: "create_pov_tables",
    up: `
      CREATE TABLE IF NOT EXISTS pov_matches (
        match_id TEXT PRIMARY KEY,
        player_key TEXT NOT NULL,
        my_puuid TEXT NOT NULL,
        my_team_id TEXT NOT NULL,
        my_agent TEXT NOT NULL,
        map TEXT NOT NULL,
        mode TEXT NOT NULL,
        queue TEXT NOT NULL,
        result TEXT NOT NULL,
        started_at TEXT NOT NULL,
        started_at_ms INTEGER NOT NULL,
        duration_ms INTEGER NOT NULL DEFAULT 0,
        rounds_count INTEGER NOT NULL DEFAULT 0,
        discovery_status TEXT NOT NULL DEFAULT 'pending',
        discovery_error TEXT,
        last_discovered_at INTEGER,
        created_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_pov_matches_player_started
        ON pov_matches (player_key, started_at_ms DESC);

      CREATE TABLE IF NOT EXISTS pov_match_participants (
        match_id TEXT NOT NULL,
        puuid TEXT NOT NULL,
        riot_name TEXT NOT NULL,
        riot_tag TEXT NOT NULL,
        team_id TEXT NOT NULL,
        is_me INTEGER NOT NULL DEFAULT 0,
        is_opponent INTEGER NOT NULL DEFAULT 0,
        agent TEXT NOT NULL,
        agent_id TEXT,
        PRIMARY KEY (match_id, puuid),
        FOREIGN KEY (match_id) REFERENCES pov_matches(match_id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS pov_twitch_channels (
        twitch_user_id TEXT PRIMARY KEY,
        login TEXT NOT NULL UNIQUE,
        display_name TEXT NOT NULL,
        profile_image_url TEXT,
        broadcaster_type TEXT NOT NULL DEFAULT '',
        last_fetched_at INTEGER NOT NULL,
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS pov_player_channel_links (
        puuid TEXT NOT NULL,
        twitch_user_id TEXT NOT NULL,
        source TEXT NOT NULL,
        confidence TEXT NOT NULL DEFAULT 'unverified',
        verified_at INTEGER,
        notes TEXT,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (puuid, twitch_user_id),
        FOREIGN KEY (twitch_user_id) REFERENCES pov_twitch_channels(twitch_user_id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS pov_twitch_vods (
        vod_id TEXT PRIMARY KEY,
        twitch_user_id TEXT NOT NULL,
        title TEXT NOT NULL,
        url TEXT NOT NULL,
        duration_seconds INTEGER NOT NULL DEFAULT 0,
        created_at_ms INTEGER NOT NULL,
        ended_at_ms INTEGER NOT NULL,
        viewable TEXT NOT NULL DEFAULT 'public',
        thumbnail_url TEXT,
        language TEXT,
        availability_status TEXT NOT NULL DEFAULT 'unknown',
        last_checked_at INTEGER NOT NULL,
        fetched_at INTEGER NOT NULL,
        FOREIGN KEY (twitch_user_id) REFERENCES pov_twitch_channels(twitch_user_id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_pov_vods_channel_time
        ON pov_twitch_vods (twitch_user_id, created_at_ms DESC);

      CREATE TABLE IF NOT EXISTS pov_match_vod_links (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        match_id TEXT NOT NULL,
        vod_id TEXT NOT NULL,
        twitch_user_id TEXT NOT NULL,
        participant_puuid TEXT NOT NULL,
        is_opponent INTEGER NOT NULL DEFAULT 0,
        discovery_source TEXT NOT NULL,
        sync_status TEXT NOT NULL DEFAULT 'pending',
        sync_confidence REAL NOT NULL DEFAULT 0,
        offset_ms INTEGER,
        drift_rate REAL NOT NULL DEFAULT 1.0,
        sync_method TEXT,
        sync_notes TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        UNIQUE (match_id, vod_id),
        FOREIGN KEY (match_id) REFERENCES pov_matches(match_id) ON DELETE CASCADE,
        FOREIGN KEY (vod_id) REFERENCES pov_twitch_vods(vod_id) ON DELETE CASCADE,
        FOREIGN KEY (twitch_user_id) REFERENCES pov_twitch_channels(twitch_user_id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_pov_match_vod_links_match
        ON pov_match_vod_links (match_id, is_opponent DESC, sync_confidence DESC);

      CREATE TABLE IF NOT EXISTS pov_sync_anchors (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        match_vod_link_id INTEGER NOT NULL,
        anchor_type TEXT NOT NULL,
        match_elapsed_ms INTEGER NOT NULL,
        vod_elapsed_ms INTEGER NOT NULL,
        confidence REAL NOT NULL DEFAULT 0,
        source TEXT NOT NULL,
        notes TEXT,
        created_at INTEGER NOT NULL,
        FOREIGN KEY (match_vod_link_id) REFERENCES pov_match_vod_links(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS pov_kill_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        match_id TEXT NOT NULL,
        event_key TEXT NOT NULL UNIQUE,
        round_number INTEGER NOT NULL,
        time_in_round_ms INTEGER NOT NULL,
        time_in_match_ms INTEGER,
        killer_puuid TEXT NOT NULL,
        killer_team_id TEXT NOT NULL,
        killer_agent TEXT NOT NULL,
        victim_puuid TEXT NOT NULL,
        victim_riot_id TEXT NOT NULL,
        victim_team_id TEXT NOT NULL,
        victim_agent TEXT NOT NULL,
        weapon_name TEXT NOT NULL,
        is_ultimate_or_ability INTEGER NOT NULL DEFAULT 0,
        validation_status TEXT NOT NULL,
        validation_reason TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        FOREIGN KEY (match_id) REFERENCES pov_matches(match_id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_pov_kill_events_match_status
        ON pov_kill_events (match_id, validation_status, round_number, time_in_round_ms);

      CREATE TABLE IF NOT EXISTS pov_kill_vod_timestamps (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        kill_event_id INTEGER NOT NULL,
        match_vod_link_id INTEGER NOT NULL,
        vod_id TEXT NOT NULL,
        vod_timestamp_ms INTEGER NOT NULL,
        lead_in_seconds INTEGER NOT NULL DEFAULT 5,
        seek_timestamp_seconds INTEGER NOT NULL,
        confidence_level TEXT NOT NULL,
        confidence_score REAL NOT NULL,
        UNIQUE (kill_event_id, match_vod_link_id),
        FOREIGN KEY (kill_event_id) REFERENCES pov_kill_events(id) ON DELETE CASCADE,
        FOREIGN KEY (match_vod_link_id) REFERENCES pov_match_vod_links(id) ON DELETE CASCADE
      );
    `,
  },
  {
    version: 2,
    name: "create_live_stream_snapshots",
    up: `
      CREATE TABLE IF NOT EXISTS pov_live_snapshots (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        twitch_user_id TEXT NOT NULL,
        user_login TEXT NOT NULL,
        user_name TEXT NOT NULL,
        stream_id TEXT NOT NULL,
        game_id TEXT NOT NULL,
        language TEXT,
        title TEXT,
        viewer_count INTEGER NOT NULL DEFAULT 0,
        stream_started_at_ms INTEGER NOT NULL,
        seen_at_ms INTEGER NOT NULL,
        UNIQUE (stream_id, twitch_user_id)
      );

      CREATE INDEX IF NOT EXISTS idx_pov_live_snapshots_window
        ON pov_live_snapshots (stream_started_at_ms, seen_at_ms);

      CREATE INDEX IF NOT EXISTS idx_pov_live_snapshots_user
        ON pov_live_snapshots (twitch_user_id, seen_at_ms DESC);
    `,
  },
];

const migratedDbs = new WeakSet<Database.Database>();

export function runPovMigrations(targetDb?: Database.Database): Database.Database {
  const db = targetDb ?? getDb();
  if (migratedDbs.has(db)) return db;

  db.pragma("foreign_keys = ON");
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at INTEGER NOT NULL
    );
  `);

  const appliedRows = db
    .prepare<[], { version: number }>("SELECT version FROM schema_migrations")
    .all();
  const applied = new Set(appliedRows.map((row) => row.version));

  const applyTx = db.transaction((migration: Migration) => {
    db.exec(migration.up);
    db.prepare(
      "INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)",
    ).run(migration.version, migration.name, Date.now());
  });

  for (const migration of MIGRATIONS) {
    if (!applied.has(migration.version)) {
      applyTx(migration);
    }
  }

  migratedDbs.add(db);
  return db;
}
