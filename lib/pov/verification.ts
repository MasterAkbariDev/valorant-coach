export type VerificationEventRole = "my_kill" | "my_death";

export type VerificationAnchorEvent = {
  role: VerificationEventRole;
  roundNumber: number;
  timeInRoundMs: number;
  timeInMatchMs: number | null;
  killerPuuid: string;
  killerAgent: string;
  victimPuuid: string;
  victimAgent: string;
  /** In the streamer's POV kill feed, we match by killer/victim agent pair (never by name). */
  priority: "target_agent" | "other_opponent";
};

export type EventVerificationOutcome = "match" | "contradiction" | "unreadable";

export type CheckedVerificationEvent = {
  event: VerificationAnchorEvent;
  outcome: EventVerificationOutcome;
  observedKiller?: string;
  observedVictim?: string;
  confidence?: number;
  reason?: string;
};

export type CandidateVerificationSummary = {
  verdict: "verified" | "likely" | "rejected" | "insufficient_evidence";
  matches: number;
  killMatches: number;
  deathMatches: number;
  contradictions: number;
  unreadable: number;
  score: number;
  notes: string;
};

type RawEventInput = {
  roundNumber: number;
  timeInRoundMs: number;
  timeInMatchMs: number | null;
  killerPuuid: string;
  killerTeamId: string;
  killerAgent: string;
  victimPuuid: string;
  victimTeamId: string;
  victimAgent: string;
};

const norm = (s: string) => s.trim().toLowerCase();

/**
 * Selects a balanced verification signature for a candidate streamer in a match:
 * - Up to `maxKills` (default 3) of MY confirmed kills against opposing players
 *   (prioritizing kills against the candidate streamer's agent).
 * - Up to `maxDeaths` (default 2) of MY confirmed deaths to opposing players
 *   (prioritizing deaths BY the candidate streamer's agent).
 */
export function selectVerificationEvents(params: {
  myPuuid: string;
  myTeamId: string;
  events: RawEventInput[];
  candidateAgent?: string | null;
  maxKills?: number;
  maxDeaths?: number;
}): { kills: VerificationAnchorEvent[]; deaths: VerificationAnchorEvent[]; all: VerificationAnchorEvent[] } {
  const maxKills = params.maxKills ?? 3;
  const maxDeaths = params.maxDeaths ?? 2;
  const myTeam = norm(params.myTeamId);
  const targetAgent = params.candidateAgent ? norm(params.candidateAgent) : "";

  const myKills: VerificationAnchorEvent[] = [];
  const myDeaths: VerificationAnchorEvent[] = [];

  for (const ev of params.events) {
    if (!ev.killerPuuid || !ev.victimPuuid || !ev.killerTeamId || !ev.victimTeamId) continue;
    const killerIsEnemy = norm(ev.killerTeamId) !== myTeam;
    const victimIsEnemy = norm(ev.victimTeamId) !== myTeam;

    if (ev.killerPuuid === params.myPuuid && ev.victimPuuid !== params.myPuuid && victimIsEnemy) {
      myKills.push({
        role: "my_kill",
        roundNumber: ev.roundNumber,
        timeInRoundMs: ev.timeInRoundMs,
        timeInMatchMs: ev.timeInMatchMs,
        killerPuuid: ev.killerPuuid,
        killerAgent: norm(ev.killerAgent),
        victimPuuid: ev.victimPuuid,
        victimAgent: norm(ev.victimAgent),
        priority: targetAgent && norm(ev.victimAgent) === targetAgent ? "target_agent" : "other_opponent",
      });
    } else if (ev.victimPuuid === params.myPuuid && ev.killerPuuid !== params.myPuuid && killerIsEnemy) {
      myDeaths.push({
        role: "my_death",
        roundNumber: ev.roundNumber,
        timeInRoundMs: ev.timeInRoundMs,
        timeInMatchMs: ev.timeInMatchMs,
        killerPuuid: ev.killerPuuid,
        killerAgent: norm(ev.killerAgent),
        victimPuuid: ev.victimPuuid,
        victimAgent: norm(ev.victimAgent),
        priority: targetAgent && norm(ev.killerAgent) === targetAgent ? "target_agent" : "other_opponent",
      });
    }
  }

  const prioritize = (list: VerificationAnchorEvent[]) =>
    list.sort((a, b) => {
      if (a.priority !== b.priority) return a.priority === "target_agent" ? -1 : 1;
      if (a.roundNumber !== b.roundNumber) return a.roundNumber - b.roundNumber;
      return a.timeInRoundMs - b.timeInRoundMs;
    });

  const kills = prioritize(myKills).slice(0, Math.max(0, maxKills));
  const deaths = prioritize(myDeaths).slice(0, Math.max(0, maxDeaths));

  return {
    kills,
    deaths,
    all: [...kills, ...deaths].sort((a, b) => {
      if (a.roundNumber !== b.roundNumber) return a.roundNumber - b.roundNumber;
      return a.timeInRoundMs - b.timeInRoundMs;
    }),
  };
}

/**
 * Evaluates a candidate streamer VOD using kill + death visual verification evidence.
 *
 * Rules:
 * - Unreadable/occluded frames NEVER count as contradictions.
 * - Any contradiction weakens/rejects the candidate.
 * - Verified requires >= 2 matching events including at least 1 kill OR death corroborated
 *   with zero contradictions (strongest when BOTH kills and deaths match).
 */
export function summarizeCandidateVerification(
  checked: CheckedVerificationEvent[],
): CandidateVerificationSummary {
  let matches = 0;
  let killMatches = 0;
  let deathMatches = 0;
  let contradictions = 0;
  let unreadable = 0;

  for (const item of checked) {
    if (item.outcome === "match") {
      matches += 1;
      if (item.event.role === "my_kill") killMatches += 1;
      else deathMatches += 1;
    } else if (item.outcome === "contradiction") {
      contradictions += 1;
    } else {
      unreadable += 1;
    }
  }

  const score = Math.max(0, matches * 1.0 - contradictions * 1.5);

  if (contradictions >= 1 && matches === 0) {
    return {
      verdict: "rejected",
      matches,
      killMatches,
      deathMatches,
      contradictions,
      unreadable,
      score,
      notes: "Contradicting kill-feed events observed; likely wrong streamer/name collision.",
    };
  }

  if (contradictions >= 2) {
    return {
      verdict: "rejected",
      matches,
      killMatches,
      deathMatches,
      contradictions,
      unreadable,
      score,
      notes: "Multiple contradicting events observed; rejecting candidate VOD.",
    };
  }

  if (matches >= 2 && contradictions === 0 && (killMatches >= 1 && deathMatches >= 1)) {
    return {
      verdict: "verified",
      matches,
      killMatches,
      deathMatches,
      contradictions,
      unreadable,
      score,
      notes: `Verified with ${killMatches} matching kill(s) and ${deathMatches} matching death(s).`,
    };
  }

  if (matches >= 3 && contradictions === 0) {
    return {
      verdict: "verified",
      matches,
      killMatches,
      deathMatches,
      contradictions,
      unreadable,
      score,
      notes: `Verified with ${matches} matching event(s) and zero contradictions.`,
    };
  }

  if (matches >= 1 && contradictions === 0) {
    return {
      verdict: "likely",
      matches,
      killMatches,
      deathMatches,
      contradictions,
      unreadable,
      score,
      notes: `Partial match (${matches} matched, ${unreadable} unreadable). Needs more readable events before confirming.`,
    };
  }

  return {
    verdict: "insufficient_evidence",
    matches,
    killMatches,
    deathMatches,
    contradictions,
    unreadable,
    score,
    notes: "Not enough readable kill/death frames to verify this streamer. Never assume name match = same player.",
  };
}
