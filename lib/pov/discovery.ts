import type Database from "better-sqlite3";
import { getPovLeadInSeconds } from "@/lib/env";
import {
  evaluateMatchKills,
  extractParticipantsFromRawMatch,
} from "./kill-filter";
import {
  getConfirmedKillsForMatch,
  getMatchById,
  getMatchVodLinkById,
  getSyncAnchorsForLink,
  insertSyncAnchor,
  listLiveSnapshotCandidatesForMatch,
  updateMatchDiscoveryStatus,
  updateVodAvailability,
  upsertKillEvents,
  upsertKillVodTimestamps,
  upsertMatchParticipants,
  upsertMatchVodLink,
  upsertPovMatch,
  upsertTwitchChannel,
  upsertTwitchVod,
} from "./repository";
import {
  buildWallClockAnchor,
  computeKillWindowCoverage,
  computeSyncFromAnchors,
  computeVodCoverage,
  mapKillToVodTimestamp,
} from "./sync";
import { getSharedTwitchClient, TwitchApiError, type TwitchClient } from "./twitch-client";
import type { DiscoveryStatus, PovMatchRecord } from "./types";

type Json = Record<string, unknown>;

function asObj(value: unknown): Json {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Json)
    : {};
}

function asArr(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function str(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function num(value: unknown, fallback = 0): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function computeResult(match: Json, teamId: string): PovMatchRecord["result"] {
  const teams = asArr(match.teams).map(asObj);
  const myTeam = teams.find(
    (team) => str(team.team_id).toLowerCase() === teamId.toLowerCase(),
  );
  if (!myTeam) return "unknown";
  if (myTeam.won === true) return "win";
  if (myTeam.won === false) {
    const otherWon = teams.some((team) => team !== myTeam && team.won === true);
    return otherWon ? "loss" : "draw";
  }
  return "unknown";
}

/**
 * Ingests raw HenrikDev v4 matches into the isolated `pov_*` tables.
 * Preserves full participant rosters and strictly validates kill events.
 */
export function ingestRawMatchesForPlayer(params: {
  playerKey: string;
  myPuuid: string;
  rawMatches: unknown[];
  db?: Database.Database;
}): { ingestedMatches: number; confirmedKills: number; uncertainKills: number } {
  let ingestedMatches = 0;
  let confirmedKills = 0;
  let uncertainKills = 0;
  const now = Date.now();

  for (const rawEntry of params.rawMatches) {
    const match = asObj(rawEntry);
    const metadata = asObj(match.metadata);
    const matchId = str(metadata.match_id).trim();
    if (!matchId) continue;

    const { participants, myTeamId } = extractParticipantsFromRawMatch(
      match,
      matchId,
      params.myPuuid,
    );
    if (!myTeamId) continue;

    const me = participants.find((p) => p.isMe);
    const startedAt = str(metadata.started_at);
    const startedAtMs = startedAt ? Date.parse(startedAt) || 0 : 0;
    const durationMs = num(metadata.game_length_in_ms, 0);
    const roundsCount = asArr(match.rounds).length;
    const mapName = str(asObj(metadata.map).name) || str(metadata.map) || "Unknown";
    const queueObj = asObj(metadata.queue);

    upsertPovMatch(
      {
        matchId,
        playerKey: params.playerKey,
        myPuuid: params.myPuuid,
        myTeamId,
        myAgent: me?.agent ?? "Unknown",
        map: mapName,
        mode: str(queueObj.name) || str(queueObj.id) || "unknown",
        queue: str(queueObj.id) || "unknown",
        result: computeResult(match, myTeamId),
        startedAt,
        startedAtMs,
        durationMs,
        roundsCount,
        discoveryStatus: "pending",
        discoveryError: null,
        lastDiscoveredAt: null,
        createdAt: now,
      },
      params.db,
    );

    upsertMatchParticipants(participants, params.db);

    const evaluation = evaluateMatchKills({
      matchId,
      myPuuid: params.myPuuid,
      myTeamId,
      participants,
      rawKills: asArr(match.kills),
      now,
    });

    upsertKillEvents(
      [...evaluation.confirmed, ...evaluation.excluded, ...evaluation.uncertain],
      params.db,
    );

    ingestedMatches += 1;
    confirmedKills += evaluation.confirmed.length;
    uncertainKills += evaluation.uncertain.length;
  }

  return { ingestedMatches, confirmedKills, uncertainKills };
}

/**
 * Recomputes sync status and re-maps all confirmed kill events for a single match-to-VOD link.
 */
export function recomputeLinkSync(
  linkId: number,
  options?: { leadInSeconds?: number; db?: Database.Database },
) {
  const full = getMatchVodLinkById(linkId, options?.db);
  if (!full) return null;

  const leadInSeconds = options?.leadInSeconds ?? getPovLeadInSeconds();
  const anchors = getSyncAnchorsForLink(linkId, options?.db);
  const coverage = computeVodCoverage({
    matchStartMs: full.match.startedAtMs,
    matchDurationMs: full.match.durationMs,
    vodStartMs: full.vod.createdAtMs,
    vodDurationSeconds: full.vod.durationSeconds,
  });
  const sync = computeSyncFromAnchors(anchors, coverage);

  upsertMatchVodLink(
    {
      matchId: full.matchId,
      vodId: full.vodId,
      twitchUserId: full.twitchUserId,
      participantPuuid: full.participantPuuid,
      isOpponent: full.isOpponent,
      discoverySource: full.discoverySource,
      syncStatus: sync.syncStatus,
      syncConfidence: sync.syncConfidence,
      offsetMs: sync.offsetMs,
      driftRate: sync.driftRate,
      syncMethod: sync.syncMethod,
      syncNotes: sync.syncNotes,
      createdAt: full.createdAt,
      updatedAt: Date.now(),
    },
    options?.db,
  );

  const confirmedKills = getConfirmedKillsForMatch(full.matchId, options?.db);
  const mappings = confirmedKills
    .map((kill) => {
      const mapped = mapKillToVodTimestamp({
        kill,
        sync,
        vodDurationSeconds: full.vod.durationSeconds,
        leadInSeconds,
      });
      if (!mapped || !kill.id) return null;
      return {
        killEventId: kill.id,
        matchVodLinkId: linkId,
        vodId: full.vodId,
        vodTimestampMs: mapped.vodTimestampMs,
        leadInSeconds: mapped.leadInSeconds,
        seekTimestampSeconds: mapped.seekTimestampSeconds,
        confidenceLevel: mapped.confidenceLevel,
        confidenceScore: mapped.confidenceScore,
      };
    })
    .filter((m): m is NonNullable<typeof m> => m !== null);

  upsertKillVodTimestamps(mappings, options?.db);
  return { sync, mappedKillsCount: mappings.length };
}

export type DiscoverMatchResult = {
  matchId: string;
  status: DiscoveryStatus;
  linkedChannelsChecked: number;
  liveSnapshotCandidates: number;
  vodsMatched: number;
  mappedKills: number;
  warnings: string[];
};

const normId = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

/**
 * Discovers relevant Twitch VODs for a match from known/linked participant channels
 * AND checks indexed live VALORANT streamers (`pov_live_snapshots`) overlapping the match window.
 * Prioritizes opposing team players first.
 * Never fabricates Twitch logins from Riot IDs.
 */
export async function discoverVodsForMatch(
  matchId: string,
  options?: {
    twitchClient?: TwitchClient;
    leadInSeconds?: number;
    db?: Database.Database;
  },
): Promise<DiscoverMatchResult> {
  const db = options?.db;
  const match = getMatchById(matchId, db);
  if (!match) {
    return {
      matchId,
      status: "error",
      linkedChannelsChecked: 0,
      liveSnapshotCandidates: 0,
      vodsMatched: 0,
      mappedKills: 0,
      warnings: ["Match not found in Community POV library."],
    };
  }

  const twitch = options?.twitchClient ?? getSharedTwitchClient();
  const leadInSeconds = options?.leadInSeconds ?? getPovLeadInSeconds();
  const warnings: string[] = [];

  if (!twitch.isConfigured) {
    updateMatchDiscoveryStatus(matchId, "partial", "Twitch API credentials not configured.", db);
    return {
      matchId,
      status: "partial",
      linkedChannelsChecked: 0,
      liveSnapshotCandidates: 0,
      vodsMatched: 0,
      mappedKills: 0,
      warnings: [
        "TWITCH_CLIENT_ID and TWITCH_CLIENT_SECRET are not configured. Set them in .env.local to discover VODs.",
      ],
    };
  }

  updateMatchDiscoveryStatus(matchId, "running", null, db);

  try {
    // Load participants ordered with opponents first
    const detailDb = db;
    const confirmedKills = getConfirmedKillsForMatch(matchId, detailDb);
    // Get participants via match channel links
    const { getMatchDetailView } = await import("./repository");
    const detail = getMatchDetailView(
      matchId,
      { defaultLeadInSeconds: leadInSeconds, twitchConfigured: true },
      detailDb,
    );
    if (!detail) {
      throw new Error("Unable to load match participants.");
    }

    const participantMap = new Map(detail.participants.map((p) => [p.puuid, p]));
    // Prioritize opponents first
    const sortedLinks = [...detail.channelLinks].sort((a, b) => {
      const aOpp = participantMap.get(a.puuid)?.isOpponent ? 1 : 0;
      const bOpp = participantMap.get(b.puuid)?.isOpponent ? 1 : 0;
      return bOpp - aOpp;
    });

    // Cross-reference indexed live VALORANT streamers whose stream overlapped this match window.
    // Only checks Twitch VODs for exact normalized login matches here (never invents logins);
    // unrelated Riot IDs (like Shotti#000 -> scttino) require TinyVision visual verification.
    const liveCandidates = listLiveSnapshotCandidatesForMatch(
      match.startedAtMs,
      match.durationMs,
      db,
    );
    const linkedUserIds = new Set(sortedLinks.map((l) => l.channel.twitchUserId));
    const snapshotMatches: Array<{
      puuid: string;
      twitchUserId: string;
      login: string;
      displayName: string;
      source: "metadata_match";
    }> = [];

    if (liveCandidates.length > 0) {
      const orderedParticipants = [...detail.participants]
        .filter((p) => !p.isMe)
        .sort((a, b) => (b.isOpponent ? 1 : 0) - (a.isOpponent ? 1 : 0));

      for (const participant of orderedParticipants) {
        const nameNorm = normId(participant.riotName);
        if (nameNorm.length < 4) continue;
        const hit = liveCandidates.find(
          (c) => !linkedUserIds.has(c.twitchUserId) && normId(c.userLogin) === nameNorm,
        );
        if (hit) {
          linkedUserIds.add(hit.twitchUserId);
          snapshotMatches.push({
            puuid: participant.puuid,
            twitchUserId: hit.twitchUserId,
            login: hit.userLogin,
            displayName: hit.userName,
            source: "metadata_match",
          });
        }
      }
    }

    const targets = [
      ...sortedLinks.map((l) => ({
        puuid: l.puuid,
        twitchUserId: l.channel.twitchUserId,
        displayName: l.channel.displayName,
        login: l.channel.login,
        source: l.source,
        needsChannelUpsert: false,
      })),
      ...snapshotMatches.map((m) => ({
        puuid: m.puuid,
        twitchUserId: m.twitchUserId,
        displayName: m.displayName,
        login: m.login,
        source: m.source,
        needsChannelUpsert: true,
      })),
    ];

    if (!targets.length) {
      updateMatchDiscoveryStatus(matchId, "no_vods", null, db);
      return {
        matchId,
        status: "no_vods",
        linkedChannelsChecked: 0,
        liveSnapshotCandidates: liveCandidates.length,
        vodsMatched: 0,
        mappedKills: 0,
        warnings: [
          liveCandidates.length > 0
            ? `Indexed ${liveCandidates.length} live streamer(s) overlapping this match window, with no linked or login-matched VODs yet.`
            : "No Twitch channels are linked to participants in this match yet.",
        ],
      };
    }

    let vodsMatched = 0;
    let totalMappedKills = 0;
    let hadChannelError = false;
    const now = Date.now();

    const killWindowEvents = confirmedKills.map((k) => ({
      role: "my_kill" as const,
      roundNumber: k.roundNumber,
      timeInRoundMs: k.timeInRoundMs,
      timeInMatchMs: k.timeInMatchMs,
    }));

    for (const entry of targets) {
      const participant = participantMap.get(entry.puuid);
      if (!participant) continue;

      try {
        if (entry.needsChannelUpsert) {
          upsertTwitchChannel(
            {
              twitchUserId: entry.twitchUserId,
              login: entry.login,
              displayName: entry.displayName,
              profileImageUrl: null,
              broadcasterType: "",
              lastFetchedAt: now,
              createdAt: now,
            },
            db,
          );
        }

        const vods = await twitch.getArchiveVodsForUser(entry.twitchUserId, { first: 25 });
        // Rank VODs by kill-window overlap (accepts short clipped VODs covering >= 1 kill!)
        const rankedVods = vods
          .map((vod) => {
            upsertTwitchVod(vod, db);
            const kw = computeKillWindowCoverage({
              matchStartMs: match.startedAtMs,
              matchDurationMs: match.durationMs,
              vodStartMs: vod.createdAtMs,
              vodDurationSeconds: vod.durationSeconds,
              events: killWindowEvents,
            });
            return { vod, kw };
          })
          .filter((item) => item.kw.hasOverlap)
          .sort((a, b) => b.kw.relevanceScore - a.kw.relevanceScore);

        for (const { vod, kw } of rankedVods) {
          const linkId = upsertMatchVodLink(
            {
              matchId,
              vodId: vod.vodId,
              twitchUserId: entry.twitchUserId,
              participantPuuid: participant.puuid,
              isOpponent: participant.isOpponent,
              discoverySource: entry.source,
              syncStatus: "pending",
              syncConfidence: 0,
              offsetMs: null,
              driftRate: 1,
              syncMethod: kw.coverage === "partial" ? "kill_window_partial" : "kill_window_full",
              syncNotes: entry.needsChannelUpsert
                ? "Candidate matched via live VALORANT snapshot overlap (unverified login match)."
                : null,
              createdAt: now,
              updatedAt: now,
            },
            db,
          );

          const existingAnchors = getSyncAnchorsForLink(linkId, db);
          if (existingAnchors.length === 0) {
            const wallAnchor = buildWallClockAnchor({
              matchVodLinkId: linkId,
              matchStartMs: match.startedAtMs,
              vodStartMs: vod.createdAtMs,
              now,
            });
            insertSyncAnchor(wallAnchor, db);
          }

          const recomputed = recomputeLinkSync(linkId, { leadInSeconds, db });
          vodsMatched += 1;
          totalMappedKills += recomputed?.mappedKillsCount ?? 0;
        }
      } catch (err) {
        hadChannelError = true;
        const msg =
          err instanceof TwitchApiError || err instanceof Error
            ? err.message
            : "Failed to fetch VODs";
        warnings.push(`${entry.displayName}: ${msg}`);
      }
    }

    const status: DiscoveryStatus =
      vodsMatched > 0
        ? hadChannelError
          ? "partial"
          : "completed"
        : hadChannelError
          ? "error"
          : "no_vods";

    updateMatchDiscoveryStatus(
      matchId,
      status,
      hadChannelError && warnings.length ? warnings.join(" | ") : null,
      db,
    );

    if (vodsMatched > 0 && confirmedKills.length === 0) {
      warnings.push("Matching VODs found, but this match has 0 confirmed qualifying kills by you.");
    }

    return {
      matchId,
      status,
      linkedChannelsChecked: targets.length,
      liveSnapshotCandidates: liveCandidates.length,
      vodsMatched,
      mappedKills: totalMappedKills,
      warnings,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Discovery failed";
    updateMatchDiscoveryStatus(matchId, "error", message, db);
    return {
      matchId,
      status: "error",
      linkedChannelsChecked: 0,
      liveSnapshotCandidates: 0,
      vodsMatched: 0,
      mappedKills: 0,
      warnings: [message],
    };
  }
}

/**
 * Re-checks a VOD against Twitch API to update deleted/restricted/available status.
 */
export async function refreshVodAvailability(
  vodId: string,
  options?: { twitchClient?: TwitchClient; db?: Database.Database },
) {
  const twitch = options?.twitchClient ?? getSharedTwitchClient();
  const vod = await twitch.getVideoById(vodId);
  if (!vod) {
    updateVodAvailability(vodId, "deleted", options?.db);
    return { vodId, availabilityStatus: "deleted" as const };
  }
  upsertTwitchVod(vod, options?.db);
  return { vodId, availabilityStatus: vod.availabilityStatus, vod };
}
