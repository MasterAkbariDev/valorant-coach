import type Database from "better-sqlite3";
import { runPovMigrations } from "./migrations";
import type {
  AnchorSource,
  AnchorType,
  ChannelLinkConfidence,
  ChannelLinkSource,
  DiscoveryStatus,
  KillEventView,
  KillPerspectiveMapping,
  MatchDetailView,
  MatchLibraryItem,
  MatchPerspectiveView,
  PovKillEvent,
  PovKillVodTimestamp,
  PovMatchRecord,
  PovMatchVodLink,
  PovParticipant,
  PovPlayerChannelLink,
  PovSyncAnchor,
  PovTwitchChannel,
  PovTwitchVod,
  SyncStatus,
  VodAvailabilityStatus,
} from "./types";

function getPovDb(targetDb?: Database.Database) {
  return runPovMigrations(targetDb);
}

function mapMatchRow(row: Record<string, unknown>): PovMatchRecord {
  return {
    matchId: String(row.match_id),
    playerKey: String(row.player_key),
    myPuuid: String(row.my_puuid),
    myTeamId: String(row.my_team_id),
    myAgent: String(row.my_agent),
    map: String(row.map),
    mode: String(row.mode),
    queue: String(row.queue),
    result: row.result as PovMatchRecord["result"],
    startedAt: String(row.started_at),
    startedAtMs: Number(row.started_at_ms),
    durationMs: Number(row.duration_ms),
    roundsCount: Number(row.rounds_count),
    discoveryStatus: row.discovery_status as DiscoveryStatus,
    discoveryError: row.discovery_error ? String(row.discovery_error) : null,
    lastDiscoveredAt: row.last_discovered_at !== null ? Number(row.last_discovered_at) : null,
    createdAt: Number(row.created_at),
  };
}

function mapChannelRow(row: Record<string, unknown>): PovTwitchChannel {
  return {
    twitchUserId: String(row.twitch_user_id),
    login: String(row.login),
    displayName: String(row.display_name),
    profileImageUrl: row.profile_image_url ? String(row.profile_image_url) : null,
    broadcasterType: String(row.broadcaster_type ?? ""),
    lastFetchedAt: Number(row.last_fetched_at),
    createdAt: Number(row.created_at),
  };
}

function mapVodRow(row: Record<string, unknown>): PovTwitchVod {
  return {
    vodId: String(row.vod_id),
    twitchUserId: String(row.twitch_user_id),
    title: String(row.title),
    url: String(row.url),
    durationSeconds: Number(row.duration_seconds),
    createdAtMs: Number(row.created_at_ms),
    endedAtMs: Number(row.ended_at_ms),
    viewable: String(row.viewable),
    thumbnailUrl: row.thumbnail_url ? String(row.thumbnail_url) : null,
    language: row.language ? String(row.language) : null,
    availabilityStatus: row.availability_status as VodAvailabilityStatus,
    lastCheckedAt: Number(row.last_checked_at),
    fetchedAt: Number(row.fetched_at),
  };
}

function mapLinkRow(row: Record<string, unknown>): PovMatchVodLink {
  return {
    id: Number(row.id),
    matchId: String(row.match_id),
    vodId: String(row.vod_id),
    twitchUserId: String(row.twitch_user_id),
    participantPuuid: String(row.participant_puuid),
    isOpponent: Boolean(row.is_opponent),
    discoverySource: row.discovery_source as ChannelLinkSource,
    syncStatus: row.sync_status as SyncStatus,
    syncConfidence: Number(row.sync_confidence),
    offsetMs: row.offset_ms !== null ? Number(row.offset_ms) : null,
    driftRate: Number(row.drift_rate),
    syncMethod: row.sync_method ? String(row.sync_method) : null,
    syncNotes: row.sync_notes ? String(row.sync_notes) : null,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

function mapAnchorRow(row: Record<string, unknown>): PovSyncAnchor {
  return {
    id: Number(row.id),
    matchVodLinkId: Number(row.match_vod_link_id),
    anchorType: row.anchor_type as AnchorType,
    matchElapsedMs: Number(row.match_elapsed_ms),
    vodElapsedMs: Number(row.vod_elapsed_ms),
    confidence: Number(row.confidence),
    source: row.source as AnchorSource,
    notes: row.notes ? String(row.notes) : null,
    createdAt: Number(row.created_at),
  };
}

function mapParticipantRow(row: Record<string, unknown>): PovParticipant {
  return {
    matchId: String(row.match_id),
    puuid: String(row.puuid),
    riotName: String(row.riot_name),
    riotTag: String(row.riot_tag),
    teamId: String(row.team_id),
    isMe: Boolean(row.is_me),
    isOpponent: Boolean(row.is_opponent),
    agent: String(row.agent),
    agentId: row.agent_id ? String(row.agent_id) : null,
  };
}

function mapKillRow(row: Record<string, unknown>): PovKillEvent {
  return {
    id: Number(row.id),
    matchId: String(row.match_id),
    eventKey: String(row.event_key),
    roundNumber: Number(row.round_number),
    timeInRoundMs: Number(row.time_in_round_ms),
    timeInMatchMs: row.time_in_match_ms !== null ? Number(row.time_in_match_ms) : null,
    killerPuuid: String(row.killer_puuid),
    killerTeamId: String(row.killer_team_id),
    killerAgent: String(row.killer_agent),
    victimPuuid: String(row.victim_puuid),
    victimRiotId: String(row.victim_riot_id),
    victimTeamId: String(row.victim_team_id),
    victimAgent: String(row.victim_agent),
    weaponName: String(row.weapon_name),
    isUltimateOrAbility: Boolean(row.is_ultimate_or_ability),
    validationStatus: row.validation_status as PovKillEvent["validationStatus"],
    validationReason: row.validation_reason as PovKillEvent["validationReason"],
    createdAt: Number(row.created_at),
  };
}

export function upsertPovMatch(match: PovMatchRecord, targetDb?: Database.Database) {
  const db = getPovDb(targetDb);
  db.prepare(
    `INSERT INTO pov_matches (
       match_id, player_key, my_puuid, my_team_id, my_agent, map, mode, queue,
       result, started_at, started_at_ms, duration_ms, rounds_count,
       discovery_status, discovery_error, last_discovered_at, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(match_id) DO UPDATE SET
       my_puuid = excluded.my_puuid,
       my_team_id = excluded.my_team_id,
       my_agent = excluded.my_agent,
       map = excluded.map,
       mode = excluded.mode,
       queue = excluded.queue,
       result = excluded.result,
       started_at = excluded.started_at,
       started_at_ms = excluded.started_at_ms,
       duration_ms = CASE WHEN excluded.duration_ms > 0 THEN excluded.duration_ms ELSE pov_matches.duration_ms END,
       rounds_count = CASE WHEN excluded.rounds_count > 0 THEN excluded.rounds_count ELSE pov_matches.rounds_count END`,
  ).run(
    match.matchId,
    match.playerKey,
    match.myPuuid,
    match.myTeamId,
    match.myAgent,
    match.map,
    match.mode,
    match.queue,
    match.result,
    match.startedAt,
    match.startedAtMs,
    match.durationMs,
    match.roundsCount,
    match.discoveryStatus,
    match.discoveryError,
    match.lastDiscoveredAt,
    match.createdAt,
  );
}

export function updateMatchDiscoveryStatus(
  matchId: string,
  status: DiscoveryStatus,
  error: string | null = null,
  targetDb?: Database.Database,
) {
  const db = getPovDb(targetDb);
  db.prepare(
    `UPDATE pov_matches
     SET discovery_status = ?, discovery_error = ?, last_discovered_at = ?
     WHERE match_id = ?`,
  ).run(status, error, Date.now(), matchId);
}

export function upsertMatchParticipants(
  participants: PovParticipant[],
  targetDb?: Database.Database,
) {
  if (!participants.length) return;
  const db = getPovDb(targetDb);
  const stmt = db.prepare(
    `INSERT INTO pov_match_participants (
       match_id, puuid, riot_name, riot_tag, team_id, is_me, is_opponent, agent, agent_id
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(match_id, puuid) DO UPDATE SET
       riot_name = excluded.riot_name,
       riot_tag = excluded.riot_tag,
       team_id = excluded.team_id,
       is_me = excluded.is_me,
       is_opponent = excluded.is_opponent,
       agent = excluded.agent,
       agent_id = excluded.agent_id`,
  );
  const tx = db.transaction((items: PovParticipant[]) => {
    for (const p of items) {
      stmt.run(
        p.matchId,
        p.puuid,
        p.riotName,
        p.riotTag,
        p.teamId,
        p.isMe ? 1 : 0,
        p.isOpponent ? 1 : 0,
        p.agent,
        p.agentId,
      );
    }
  });
  tx(participants);
}

export function upsertKillEvents(events: PovKillEvent[], targetDb?: Database.Database) {
  if (!events.length) return;
  const db = getPovDb(targetDb);
  const stmt = db.prepare(
    `INSERT INTO pov_kill_events (
       match_id, event_key, round_number, time_in_round_ms, time_in_match_ms,
       killer_puuid, killer_team_id, killer_agent, victim_puuid, victim_riot_id,
       victim_team_id, victim_agent, weapon_name, is_ultimate_or_ability,
       validation_status, validation_reason, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(event_key) DO UPDATE SET
       validation_status = excluded.validation_status,
       validation_reason = excluded.validation_reason,
       time_in_match_ms = COALESCE(excluded.time_in_match_ms, pov_kill_events.time_in_match_ms),
       victim_riot_id = excluded.victim_riot_id,
       victim_agent = excluded.victim_agent,
       weapon_name = excluded.weapon_name`,
  );
  const tx = db.transaction((items: PovKillEvent[]) => {
    for (const e of items) {
      stmt.run(
        e.matchId,
        e.eventKey,
        e.roundNumber,
        e.timeInRoundMs,
        e.timeInMatchMs,
        e.killerPuuid,
        e.killerTeamId,
        e.killerAgent,
        e.victimPuuid,
        e.victimRiotId,
        e.victimTeamId,
        e.victimAgent,
        e.weaponName,
        e.isUltimateOrAbility ? 1 : 0,
        e.validationStatus,
        e.validationReason,
        e.createdAt,
      );
    }
  });
  tx(events);
}

export function upsertTwitchChannel(channel: PovTwitchChannel, targetDb?: Database.Database) {
  const db = getPovDb(targetDb);
  db.prepare(
    `INSERT INTO pov_twitch_channels (
       twitch_user_id, login, display_name, profile_image_url, broadcaster_type,
       last_fetched_at, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(twitch_user_id) DO UPDATE SET
       login = excluded.login,
       display_name = excluded.display_name,
       profile_image_url = excluded.profile_image_url,
       broadcaster_type = excluded.broadcaster_type,
       last_fetched_at = excluded.last_fetched_at`,
  ).run(
    channel.twitchUserId,
    channel.login.toLowerCase(),
    channel.displayName,
    channel.profileImageUrl,
    channel.broadcasterType,
    channel.lastFetchedAt,
    channel.createdAt,
  );
}

export function upsertPlayerChannelLink(link: PovPlayerChannelLink, targetDb?: Database.Database) {
  const db = getPovDb(targetDb);
  db.prepare(
    `INSERT INTO pov_player_channel_links (
       puuid, twitch_user_id, source, confidence, verified_at, notes, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(puuid, twitch_user_id) DO UPDATE SET
       source = excluded.source,
       confidence = excluded.confidence,
       verified_at = COALESCE(excluded.verified_at, pov_player_channel_links.verified_at),
       notes = COALESCE(excluded.notes, pov_player_channel_links.notes)`,
  ).run(
    link.puuid,
    link.twitchUserId,
    link.source,
    link.confidence,
    link.verifiedAt,
    link.notes,
    link.createdAt,
  );
}

export function deletePlayerChannelLink(
  puuid: string,
  twitchUserId: string,
  targetDb?: Database.Database,
) {
  const db = getPovDb(targetDb);
  db.prepare(
    "DELETE FROM pov_player_channel_links WHERE puuid = ? AND twitch_user_id = ?",
  ).run(puuid, twitchUserId);
}

export function getChannelsForPuuids(
  puuids: string[],
  targetDb?: Database.Database,
): Array<{
  puuid: string;
  channel: PovTwitchChannel;
  source: ChannelLinkSource;
  confidence: ChannelLinkConfidence;
  notes: string | null;
}> {
  if (!puuids.length) return [];
  const db = getPovDb(targetDb);
  const placeholders = puuids.map(() => "?").join(",");
  const rows = db
    .prepare(
      `SELECT l.puuid, l.source, l.confidence, l.notes, c.*
       FROM pov_player_channel_links l
       INNER JOIN pov_twitch_channels c ON c.twitch_user_id = l.twitch_user_id
       WHERE l.puuid IN (${placeholders})`,
    )
    .all(...puuids) as Record<string, unknown>[];

  return rows.map((row) => ({
    puuid: String(row.puuid),
    channel: mapChannelRow(row),
    source: row.source as ChannelLinkSource,
    confidence: row.confidence as ChannelLinkConfidence,
    notes: row.notes ? String(row.notes) : null,
  }));
}

export function upsertTwitchVod(vod: PovTwitchVod, targetDb?: Database.Database) {
  const db = getPovDb(targetDb);
  db.prepare(
    `INSERT INTO pov_twitch_vods (
       vod_id, twitch_user_id, title, url, duration_seconds, created_at_ms,
       ended_at_ms, viewable, thumbnail_url, language, availability_status,
       last_checked_at, fetched_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(vod_id) DO UPDATE SET
       title = excluded.title,
       url = excluded.url,
       duration_seconds = excluded.duration_seconds,
       viewable = excluded.viewable,
       thumbnail_url = excluded.thumbnail_url,
       language = excluded.language,
       availability_status = excluded.availability_status,
       last_checked_at = excluded.last_checked_at,
       fetched_at = excluded.fetched_at`,
  ).run(
    vod.vodId,
    vod.twitchUserId,
    vod.title,
    vod.url,
    vod.durationSeconds,
    vod.createdAtMs,
    vod.endedAtMs,
    vod.viewable,
    vod.thumbnailUrl,
    vod.language,
    vod.availabilityStatus,
    vod.lastCheckedAt,
    vod.fetchedAt,
  );
}

export function updateVodAvailability(
  vodId: string,
  status: VodAvailabilityStatus,
  targetDb?: Database.Database,
) {
  const db = getPovDb(targetDb);
  db.prepare(
    "UPDATE pov_twitch_vods SET availability_status = ?, last_checked_at = ? WHERE vod_id = ?",
  ).run(status, Date.now(), vodId);
}

export function upsertMatchVodLink(
  link: Omit<PovMatchVodLink, "id">,
  targetDb?: Database.Database,
): number {
  const db = getPovDb(targetDb);
  db.prepare(
    `INSERT INTO pov_match_vod_links (
       match_id, vod_id, twitch_user_id, participant_puuid, is_opponent,
       discovery_source, sync_status, sync_confidence, offset_ms, drift_rate,
       sync_method, sync_notes, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(match_id, vod_id) DO UPDATE SET
       is_opponent = excluded.is_opponent,
       sync_status = excluded.sync_status,
       sync_confidence = excluded.sync_confidence,
       offset_ms = excluded.offset_ms,
       drift_rate = excluded.drift_rate,
       sync_method = excluded.sync_method,
       sync_notes = excluded.sync_notes,
       updated_at = excluded.updated_at`,
  ).run(
    link.matchId,
    link.vodId,
    link.twitchUserId,
    link.participantPuuid,
    link.isOpponent ? 1 : 0,
    link.discoverySource,
    link.syncStatus,
    link.syncConfidence,
    link.offsetMs,
    link.driftRate,
    link.syncMethod,
    link.syncNotes,
    link.createdAt,
    link.updatedAt,
  );

  const row = db
    .prepare<[string, string], { id: number }>(
      "SELECT id FROM pov_match_vod_links WHERE match_id = ? AND vod_id = ?",
    )
    .get(link.matchId, link.vodId);
  return row!.id;
}

export function insertSyncAnchor(
  anchor: Omit<PovSyncAnchor, "id">,
  targetDb?: Database.Database,
): number {
  const db = getPovDb(targetDb);
  const result = db
    .prepare(
      `INSERT INTO pov_sync_anchors (
         match_vod_link_id, anchor_type, match_elapsed_ms, vod_elapsed_ms,
         confidence, source, notes, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      anchor.matchVodLinkId,
      anchor.anchorType,
      anchor.matchElapsedMs,
      anchor.vodElapsedMs,
      anchor.confidence,
      anchor.source,
      anchor.notes,
      anchor.createdAt,
    );
  return Number(result.lastInsertRowid);
}

export function getSyncAnchorsForLink(
  matchVodLinkId: number,
  targetDb?: Database.Database,
): PovSyncAnchor[] {
  const db = getPovDb(targetDb);
  const rows = db
    .prepare<[number], Record<string, unknown>>(
      "SELECT * FROM pov_sync_anchors WHERE match_vod_link_id = ? ORDER BY created_at ASC",
    )
    .all(matchVodLinkId);
  return rows.map(mapAnchorRow);
}

export function upsertKillVodTimestamps(
  mappings: Omit<PovKillVodTimestamp, "id">[],
  targetDb?: Database.Database,
) {
  if (!mappings.length) return;
  const db = getPovDb(targetDb);
  const stmt = db.prepare(
    `INSERT INTO pov_kill_vod_timestamps (
       kill_event_id, match_vod_link_id, vod_id, vod_timestamp_ms,
       lead_in_seconds, seek_timestamp_seconds, confidence_level, confidence_score
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(kill_event_id, match_vod_link_id) DO UPDATE SET
       vod_timestamp_ms = excluded.vod_timestamp_ms,
       lead_in_seconds = excluded.lead_in_seconds,
       seek_timestamp_seconds = excluded.seek_timestamp_seconds,
       confidence_level = excluded.confidence_level,
       confidence_score = excluded.confidence_score`,
  );
  const tx = db.transaction((items: Omit<PovKillVodTimestamp, "id">[]) => {
    for (const m of items) {
      stmt.run(
        m.killEventId,
        m.matchVodLinkId,
        m.vodId,
        m.vodTimestampMs,
        m.leadInSeconds,
        m.seekTimestampSeconds,
        m.confidenceLevel,
        m.confidenceScore,
      );
    }
  });
  tx(mappings);
}

export function getMatchById(
  matchId: string,
  targetDb?: Database.Database,
): PovMatchRecord | null {
  const db = getPovDb(targetDb);
  const row = db
    .prepare<[string], Record<string, unknown>>("SELECT * FROM pov_matches WHERE match_id = ?")
    .get(matchId);
  return row ? mapMatchRow(row) : null;
}

export function getMatchVodLinkById(
  linkId: number,
  targetDb?: Database.Database,
): (PovMatchVodLink & { vod: PovTwitchVod; match: PovMatchRecord }) | null {
  const db = getPovDb(targetDb);
  const row = db
    .prepare<[number], Record<string, unknown>>(
      "SELECT * FROM pov_match_vod_links WHERE id = ?",
    )
    .get(linkId);
  if (!row) return null;
  const link = mapLinkRow(row);
  const vodRow = db
    .prepare<[string], Record<string, unknown>>("SELECT * FROM pov_twitch_vods WHERE vod_id = ?")
    .get(link.vodId);
  const match = getMatchById(link.matchId, db);
  if (!vodRow || !match) return null;
  return { ...link, vod: mapVodRow(vodRow), match };
}

export function listMatchLibrary(
  playerKey: string,
  targetDb?: Database.Database,
): MatchLibraryItem[] {
  const db = getPovDb(targetDb);
  const rows = db
    .prepare<[string], Record<string, unknown>>(
      `SELECT
         m.*,
         (SELECT COUNT(*) FROM pov_kill_events k WHERE k.match_id = m.match_id AND k.validation_status = 'confirmed') AS qualifying_kills_count,
         (SELECT COUNT(*) FROM pov_match_vod_links l WHERE l.match_id = m.match_id) AS perspectives_count,
         (SELECT COUNT(*) FROM pov_match_vod_links l WHERE l.match_id = m.match_id AND l.sync_status = 'verified') AS verified_perspectives_count,
         (SELECT COUNT(*) FROM pov_match_vod_links l WHERE l.match_id = m.match_id AND l.is_opponent = 1) AS opponent_perspectives_count
       FROM pov_matches m
       WHERE m.player_key = ?
       ORDER BY m.started_at_ms DESC`,
    )
    .all(playerKey);

  return rows.map((row) => ({
    ...mapMatchRow(row),
    qualifyingKillsCount: Number(row.qualifying_kills_count ?? 0),
    perspectivesCount: Number(row.perspectives_count ?? 0),
    verifiedPerspectivesCount: Number(row.verified_perspectives_count ?? 0),
    opponentPerspectivesCount: Number(row.opponent_perspectives_count ?? 0),
  }));
}

export function getConfirmedKillsForMatch(
  matchId: string,
  targetDb?: Database.Database,
): PovKillEvent[] {
  const db = getPovDb(targetDb);
  const rows = db
    .prepare<[string], Record<string, unknown>>(
      `SELECT * FROM pov_kill_events
       WHERE match_id = ? AND validation_status = 'confirmed'
       ORDER BY round_number ASC, COALESCE(time_in_match_ms, time_in_round_ms) ASC`,
    )
    .all(matchId);
  return rows.map(mapKillRow);
}

export function getMatchDetailView(
  matchId: string,
  options: { defaultLeadInSeconds: number; twitchConfigured: boolean },
  targetDb?: Database.Database,
): MatchDetailView | null {
  const db = getPovDb(targetDb);
  const match = getMatchById(matchId, db);
  if (!match) return null;

  const participants = (
    db
      .prepare<[string], Record<string, unknown>>(
        `SELECT * FROM pov_match_participants
         WHERE match_id = ?
         ORDER BY is_opponent DESC, is_me DESC, riot_name ASC`,
      )
      .all(matchId)
  ).map(mapParticipantRow);

  const participantByPuuid = new Map(participants.map((p) => [p.puuid, p]));
  const channelLinks = getChannelsForPuuids(
    participants.map((p) => p.puuid),
    db,
  );

  const linkRows = db
    .prepare<[string], Record<string, unknown>>(
      `SELECT * FROM pov_match_vod_links
       WHERE match_id = ?
       ORDER BY is_opponent DESC, sync_confidence DESC, updated_at DESC`,
    )
    .all(matchId);

  const perspectives: MatchPerspectiveView[] = [];
  for (const row of linkRows) {
    const link = mapLinkRow(row);
    const channelRow = db
      .prepare<[string], Record<string, unknown>>(
        "SELECT * FROM pov_twitch_channels WHERE twitch_user_id = ?",
      )
      .get(link.twitchUserId);
    const vodRow = db
      .prepare<[string], Record<string, unknown>>(
        "SELECT * FROM pov_twitch_vods WHERE vod_id = ?",
      )
      .get(link.vodId);
    if (!channelRow || !vodRow) continue;
    perspectives.push({
      link,
      channel: mapChannelRow(channelRow),
      vod: mapVodRow(vodRow),
      participant: participantByPuuid.get(link.participantPuuid) ?? null,
      anchors: getSyncAnchorsForLink(link.id!, db),
    });
  }

  const confirmedKills = getConfirmedKillsForMatch(matchId, db);

  const timestampRows = db
    .prepare<[string], Record<string, unknown>>(
      `SELECT
         t.*,
         c.login AS channel_login,
         c.display_name AS channel_display_name,
         l.is_opponent AS is_opponent_perspective
       FROM pov_kill_vod_timestamps t
       INNER JOIN pov_match_vod_links l ON l.id = t.match_vod_link_id
       INNER JOIN pov_twitch_channels c ON c.twitch_user_id = l.twitch_user_id
       WHERE l.match_id = ?
       ORDER BY l.is_opponent DESC, t.confidence_score DESC`,
    )
    .all(matchId);

  const mappingsByKill = new Map<number, KillPerspectiveMapping[]>();
  for (const row of timestampRows) {
    const killEventId = Number(row.kill_event_id);
    const list = mappingsByKill.get(killEventId) ?? [];
    list.push({
      killEventId,
      matchVodLinkId: Number(row.match_vod_link_id),
      vodId: String(row.vod_id),
      channelLogin: String(row.channel_login),
      channelDisplayName: String(row.channel_display_name),
      isOpponentPerspective: Boolean(row.is_opponent_perspective),
      vodTimestampMs: Number(row.vod_timestamp_ms),
      leadInSeconds: Number(row.lead_in_seconds),
      seekTimestampSeconds: Number(row.seek_timestamp_seconds),
      confidenceLevel: row.confidence_level as KillPerspectiveMapping["confidenceLevel"],
      confidenceScore: Number(row.confidence_score),
    });
    mappingsByKill.set(killEventId, list);
  }

  const kills: KillEventView[] = confirmedKills.map((kill) => ({
    ...kill,
    perspectives: mappingsByKill.get(kill.id!) ?? [],
  }));

  return {
    match,
    participants,
    channelLinks,
    perspectives,
    kills,
    defaultLeadInSeconds: options.defaultLeadInSeconds,
    twitchConfigured: options.twitchConfigured,
  };
}

export type LiveSnapshotCandidate = {
  twitchUserId: string;
  userLogin: string;
  userName: string;
  language: string | null;
  title: string | null;
  viewerCount: number;
  streamStartedAtMs: number;
  seenAtMs: number;
};

/**
 * Lists distinct live VALORANT streamers from `pov_live_snapshots` whose stream
 * overlapped the given match window. Used for discovering unlinked streamers
 * (both large and small) without guessing Twitch logins from Riot IDs.
 */
export function listLiveSnapshotCandidatesForMatch(
  matchStartMs: number,
  matchDurationMs: number,
  targetDb?: Database.Database,
  options?: { padBeforeMs?: number; padAfterMs?: number; limit?: number },
): LiveSnapshotCandidate[] {
  if (!matchStartMs || matchStartMs <= 0) return [];
  const db = getPovDb(targetDb);
  const padBefore = options?.padBeforeMs ?? 10 * 60_000;
  const padAfter = options?.padAfterMs ?? 5 * 60_000;
  const matchEndMs = matchStartMs + Math.max(matchDurationMs, 30 * 60_000);
  const limit = options?.limit ?? 5000;

  const rows = db
    .prepare(
      `SELECT twitch_user_id, user_login, user_name, language, title,
              MAX(viewer_count) AS viewer_count,
              MIN(stream_started_at_ms) AS stream_started_at_ms,
              MAX(seen_at_ms) AS seen_at_ms
       FROM pov_live_snapshots
       WHERE stream_started_at_ms <= ?
         AND seen_at_ms >= ?
       GROUP BY twitch_user_id
       ORDER BY seen_at_ms DESC
       LIMIT ?`,
    )
    .all(matchEndMs + padAfter, matchStartMs - padBefore, limit) as Record<string, unknown>[];

  return rows.map((row) => ({
    twitchUserId: String(row.twitch_user_id),
    userLogin: String(row.user_login),
    userName: String(row.user_name),
    language: row.language ? String(row.language) : null,
    title: row.title ? String(row.title) : null,
    viewerCount: Number(row.viewer_count ?? 0),
    streamStartedAtMs: Number(row.stream_started_at_ms ?? 0),
    seenAtMs: Number(row.seen_at_ms ?? 0),
  }));
}
