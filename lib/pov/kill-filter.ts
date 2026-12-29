import type {
  KillExclusionReason,
  KillValidationStatus,
  PovKillEvent,
  PovParticipant,
} from "./types";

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

function num(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function namedField(value: unknown, fallback = "Unknown"): string {
  if (typeof value === "string" && value.trim()) return value.trim();
  const obj = asObj(value);
  const name = str(obj.name).trim();
  if (name) return name;
  const type = str(obj.type).trim();
  if (type) return type;
  const id = str(obj.id).trim();
  if (id) return id;
  return fallback;
}

function isAbilityOrUltimateWeapon(weaponObj: Json): boolean {
  const type = str(weaponObj.type).toLowerCase();
  if (type === "ability" || type === "ultimate") return true;
  const name = str(weaponObj.name).toLowerCase();
  return (
    name.includes("ultimate") ||
    name.includes("bladestorm") ||
    name.includes("showstopper") ||
    name.includes("hunters fury") ||
    name.includes("hunter's fury") ||
    name.includes("orbital strike") ||
    name.includes("tour de force")
  );
}

/**
 * Extracts authoritative match participants from a raw HenrikDev v4 match payload.
 * Preserves team_id, puuid, Riot name/tag, and agent for all players.
 */
export function extractParticipantsFromRawMatch(
  rawMatch: unknown,
  matchId: string,
  myPuuid: string,
): { participants: PovParticipant[]; myTeamId: string | null } {
  const match = asObj(rawMatch);
  const rawPlayers = asArr(match.players);

  const normalized = rawPlayers
    .map(asObj)
    .map((player) => {
      const puuid = str(player.puuid).trim();
      const teamId = str(player.team_id || player.team).trim();
      if (!puuid) return null;
      return {
        puuid,
        riotName: str(player.name).trim(),
        riotTag: str(player.tag).trim(),
        teamId,
        agent: namedField(player.agent, "Unknown"),
        agentId: str(asObj(player.agent).id).trim() || null,
      };
    })
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null);

  const me = normalized.find((player) => player.puuid === myPuuid);
  const myTeamId = me?.teamId || null;

  const participants: PovParticipant[] = normalized.map((player) => {
    const isMe = player.puuid === myPuuid;
    const isOpponent =
      Boolean(myTeamId) &&
      Boolean(player.teamId) &&
      player.teamId.toLowerCase() !== myTeamId!.toLowerCase();
    return {
      matchId,
      puuid: player.puuid,
      riotName: player.riotName,
      riotTag: player.riotTag,
      teamId: player.teamId,
      isMe,
      isOpponent,
      agent: player.agent,
      agentId: player.agentId,
    };
  });

  return { participants, myTeamId };
}

/**
 * Deterministic deduplication key for a kill event within a match.
 */
export function buildKillEventKey(params: {
  matchId: string;
  roundNumber: number;
  timeInMatchMs: number | null;
  timeInRoundMs: number;
  killerPuuid: string;
  victimPuuid: string;
}): string {
  const timePart =
    params.timeInMatchMs !== null ? `m${Math.round(params.timeInMatchMs)}` : `r${Math.round(params.timeInRoundMs)}`;
  return `${params.matchId}:R${params.roundNumber}:${timePart}:${params.killerPuuid}:${params.victimPuuid}`;
}

export type KillEvaluationInput = {
  matchId: string;
  myPuuid: string;
  myTeamId: string;
  participants: PovParticipant[];
  rawKills: unknown[];
  now?: number;
};

export type KillEvaluationResult = {
  confirmed: PovKillEvent[];
  excluded: PovKillEvent[];
  uncertain: PovKillEvent[];
};

function normalizeTeam(teamId: string): string {
  return teamId.trim().toLowerCase();
}

/**
 * Strictly validates every kill event in a match.
 *
 * ONLY kills where:
 *  - killer.puuid === myPuuid (authoritative PUUID, never display name)
 *  - killer's resolved team matches myTeamId
 *  - victim.puuid !== myPuuid
 *  - victim's resolved team exists AND differs from myTeamId
 *
 * Any ambiguous or incomplete attribution is placed in `uncertain` (never silently confirmed).
 */
export function evaluateMatchKills(input: KillEvaluationInput): KillEvaluationResult {
  const now = input.now ?? Date.now();
  const confirmed: PovKillEvent[] = [];
  const excluded: PovKillEvent[] = [];
  const uncertain: PovKillEvent[] = [];

  const myPuuid = input.myPuuid.trim();
  const myTeamNorm = normalizeTeam(input.myTeamId);

  const byPuuid = new Map<string, PovParticipant>();
  for (const participant of input.participants) {
    if (participant.puuid) {
      byPuuid.set(participant.puuid, participant);
    }
  }

  const seenKeys = new Set<string>();

  for (const rawEntry of input.rawKills) {
    const kill = asObj(rawEntry);
    const killerObj = asObj(kill.killer);
    const victimObj = asObj(kill.victim);
    const weaponObj = asObj(kill.weapon);

    const killerPuuid = str(killerObj.puuid).trim();
    const victimPuuid = str(victimObj.puuid).trim();

    const roundRaw = num(kill.round);
    const roundNumber = roundRaw !== null && roundRaw >= 0 ? Math.floor(roundRaw) + 1 : 0;
    const timeInRoundMs = Math.max(0, Math.round(num(kill.time_in_round_in_ms) ?? 0));
    const timeInMatchRaw = num(kill.time_in_match_in_ms);
    const timeInMatchMs = timeInMatchRaw !== null && timeInMatchRaw >= 0 ? Math.round(timeInMatchRaw) : null;

    const killerParticipant = killerPuuid ? byPuuid.get(killerPuuid) : undefined;
    const victimParticipant = victimPuuid ? byPuuid.get(victimPuuid) : undefined;

    const killerTeamId =
      killerParticipant?.teamId || str(killerObj.team || killerObj.team_id).trim();
    const victimTeamId =
      victimParticipant?.teamId || str(victimObj.team || victimObj.team_id).trim();

    const killerAgent =
      killerParticipant?.agent || namedField(killerObj.agent, "Unknown");
    const victimAgent =
      victimParticipant?.agent || namedField(victimObj.agent, "Unknown");
    const victimRiotId = victimParticipant
      ? victimParticipant.riotTag
        ? `${victimParticipant.riotName}#${victimParticipant.riotTag}`
        : victimParticipant.riotName || "Unknown"
      : str(victimObj.name).trim()
        ? str(victimObj.tag).trim()
          ? `${str(victimObj.name).trim()}#${str(victimObj.tag).trim()}`
          : str(victimObj.name).trim()
        : "Unknown";

    const weaponName = namedField(kill.weapon, "Unknown");
    const isUltimateOrAbility = isAbilityOrUltimateWeapon(weaponObj);

    const eventKey = buildKillEventKey({
      matchId: input.matchId,
      roundNumber,
      timeInMatchMs,
      timeInRoundMs,
      killerPuuid: killerPuuid || "missing_killer",
      victimPuuid: victimPuuid || "missing_victim",
    });

    if (seenKeys.has(eventKey)) {
      continue;
    }
    seenKeys.add(eventKey);

    let validationStatus: KillValidationStatus;
    let validationReason: KillExclusionReason;

    if (!killerPuuid) {
      validationStatus = "uncertain";
      validationReason = "missing_killer_identity";
    } else if (!victimPuuid) {
      validationStatus = "uncertain";
      validationReason = "missing_victim_identity";
    } else if (!myPuuid || !myTeamNorm) {
      validationStatus = "uncertain";
      validationReason = "missing_team_assignment";
    } else if (killerPuuid === myPuuid) {
      if (victimPuuid === myPuuid) {
        validationStatus = "excluded";
        validationReason = "self_kill";
      } else if (!killerTeamId || !victimTeamId) {
        validationStatus = "uncertain";
        validationReason = "missing_team_assignment";
      } else if (normalizeTeam(killerTeamId) !== myTeamNorm) {
        validationStatus = "uncertain";
        validationReason = "ambiguous_team";
      } else if (normalizeTeam(victimTeamId) === myTeamNorm) {
        validationStatus = "excluded";
        validationReason = "team_kill";
      } else {
        validationStatus = "confirmed";
        validationReason = "confirmed_opponent_kill";
      }
    } else if (victimPuuid === myPuuid) {
      validationStatus = "excluded";
      validationReason = "player_death";
    } else if (killerTeamId && normalizeTeam(killerTeamId) === myTeamNorm) {
      validationStatus = "excluded";
      validationReason = "teammate_kill";
    } else if (
      killerTeamId &&
      victimTeamId &&
      normalizeTeam(killerTeamId) !== myTeamNorm &&
      normalizeTeam(victimTeamId) !== myTeamNorm
    ) {
      validationStatus = "excluded";
      validationReason = "opponent_vs_opponent";
    } else {
      validationStatus = "excluded";
      validationReason = "unrelated";
    }

    const record: PovKillEvent = {
      matchId: input.matchId,
      eventKey,
      roundNumber,
      timeInRoundMs,
      timeInMatchMs,
      killerPuuid,
      killerTeamId,
      killerAgent,
      victimPuuid,
      victimRiotId,
      victimTeamId,
      victimAgent,
      weaponName,
      isUltimateOrAbility,
      validationStatus,
      validationReason,
      createdAt: now,
    };

    if (validationStatus === "confirmed") confirmed.push(record);
    else if (validationStatus === "uncertain") uncertain.push(record);
    else excluded.push(record);
  }

  // Chronological sort: round, then timeInMatchMs (if present) or timeInRoundMs
  const sortEvents = (list: PovKillEvent[]) =>
    list.sort((a, b) => {
      if (a.roundNumber !== b.roundNumber) return a.roundNumber - b.roundNumber;
      if (a.timeInMatchMs !== null && b.timeInMatchMs !== null) {
        return a.timeInMatchMs - b.timeInMatchMs;
      }
      return a.timeInRoundMs - b.timeInRoundMs;
    });

  return {
    confirmed: sortEvents(confirmed),
    excluded: sortEvents(excluded),
    uncertain: sortEvents(uncertain),
  };
}
