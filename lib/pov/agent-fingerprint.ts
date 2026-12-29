export type AgentKillEvent = {
  /** "my_kill" or "my_death" — purely agent-pair based, ZERO Riot IDs used. */
  role: "my_kill" | "my_death";
  killerAgent: string;
  victimAgent: string;
  roundNumber: number;
  timeInRoundMs: number;
  /** Elapsed ms from match start (used for relative Δt checking across VOD frames). */
  timeInMatchMs: number | null;
};

export type DetectedFeedEvent = {
  killerAgent: string;
  victimAgent: string;
  /** Frame timestamp inside the VOD (ms). */
  vodTimestampMs: number;
  confidence: number;
  readable: boolean;
  occluded: boolean;
};

export type EventPairResult = {
  expected: AgentKillEvent;
  status: "match" | "contradiction" | "unreadable";
  matchedFrameTsMs: number | null;
  observedKiller?: string;
  observedVictim?: string;
  confidence?: number;
};

export type FingerprintMatchResult = {
  verdict: "verified" | "likely" | "rejected" | "insufficient_evidence";
  matches: number;
  killMatches: number;
  deathMatches: number;
  contradictions: number;
  unreadable: number;
  estimatedOffsetMs: number | null;
  relativeDriftMs: number | null;
  details: EventPairResult[];
};

const norm = (s: string) => s.trim().toLowerCase().replace(/[^a-z0-9]/g, "");

/**
 * Selects an adaptive agent-only verification signature strictly from events that fall
 * inside a candidate VOD's recording window (supports short clipped VODs and highlights).
 *
 * Spreads selected kills/deaths across the covered window and prioritizes distinct enemy
 * agents to minimize accidental collisions.
 */
export function selectAdaptiveVerificationSignature(params: {
  matchStartMs: number;
  vodStartMs: number;
  vodDurationSeconds: number;
  events: AgentKillEvent[];
  maxKills?: number;
  maxDeaths?: number;
  paddingMs?: number;
}): { kills: AgentKillEvent[]; deaths: AgentKillEvent[]; all: AgentKillEvent[] } {
  const maxKills = params.maxKills ?? 3;
  const maxDeaths = params.maxDeaths ?? 2;
  // Calibrated from real Klips ground truth (observed ±25s wall-clock offset)
  const paddingMs = params.paddingMs ?? 60_000;
  const winStart = params.vodStartMs - paddingMs;
  const winEnd = params.vodStartMs + Math.max(0, params.vodDurationSeconds * 1000) + paddingMs;

  const covered = params.events.filter((ev) => {
    const elapsedMs =
      ev.timeInMatchMs !== null && ev.timeInMatchMs >= 0
        ? ev.timeInMatchMs
        : Math.max(0, (ev.roundNumber - 1) * 100_000 + ev.timeInRoundMs);
    const utcMs = params.matchStartMs + elapsedMs;
    return utcMs >= winStart && utcMs <= winEnd;
  });

  const pickDiverse = (list: AgentKillEvent[], limit: number): AgentKillEvent[] => {
    if (list.length <= limit) return [...list];
    const sorted = [...list].sort((a, b) => {
      if (a.roundNumber !== b.roundNumber) return a.roundNumber - b.roundNumber;
      return a.timeInRoundMs - b.timeInRoundMs;
    });
    const picked: AgentKillEvent[] = [];
    const seenPairs = new Set<string>();
    for (const ev of sorted) {
      if (picked.length >= limit) break;
      const key = `${norm(ev.killerAgent)}>${norm(ev.victimAgent)}`;
      if (!seenPairs.has(key)) {
        seenPairs.add(key);
        picked.push(ev);
      }
    }
    if (picked.length < limit) {
      for (const ev of sorted) {
        if (picked.length >= limit) break;
        if (!picked.includes(ev)) picked.push(ev);
      }
    }
    return picked;
  };

  const kills = pickDiverse(
    covered.filter((e) => e.role === "my_kill"),
    maxKills,
  );
  const deaths = pickDiverse(
    covered.filter((e) => e.role === "my_death"),
    maxDeaths,
  );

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
 * Pure agent-pair comparison (NEVER compares Riot IDs or player names).
 * Checks whether a single TinyVision-detected kill-feed row matches an expected event.
 */
export function agentPairMatches(expected: AgentKillEvent, observed: DetectedFeedEvent): boolean {
  if (!observed.readable || observed.occluded) return false;
  if (observed.killerAgent === "unknown" || observed.victimAgent === "unknown") return false;
  return (
    norm(expected.killerAgent) === norm(observed.killerAgent) &&
    norm(expected.victimAgent) === norm(observed.victimAgent)
  );
}

/**
 * Matches a match's pure agent signature (typically 3 kills + 2 deaths) against
 * TinyVision-detected events extracted from a candidate Twitch VOD.
 *
 * Uses relative timestamp consistency (Δt between events) so pre-match stream
 * delays, loading screens, and arbitrary VOD start offsets do NOT break matching.
 */
export function matchAgentFingerprint(params: {
  signature: AgentKillEvent[];
  observedByEventIndex: DetectedFeedEvent[][];
  maxDeltaDriftMs?: number;
}): FingerprintMatchResult {
  const maxDrift = params.maxDeltaDriftMs ?? 12_000;
  const details: EventPairResult[] = [];
  const offsets: number[] = [];

  let matches = 0;
  let killMatches = 0;
  let deathMatches = 0;
  let contradictions = 0;
  let unreadable = 0;

  for (let i = 0; i < params.signature.length; i += 1) {
    const expected = params.signature[i];
    const frames = params.observedByEventIndex[i] ?? [];
    const readableFrames = frames.filter(
      (f) => f.readable && !f.occluded && f.killerAgent !== "unknown" && f.victimAgent !== "unknown",
    );

    const hit = readableFrames.find((f) => agentPairMatches(expected, f));
    if (hit) {
      matches += 1;
      if (expected.role === "my_kill") killMatches += 1;
      else deathMatches += 1;
      if (expected.timeInMatchMs !== null) {
        offsets.push(hit.vodTimestampMs - expected.timeInMatchMs);
      }
      details.push({
        expected,
        status: "match",
        matchedFrameTsMs: hit.vodTimestampMs,
        observedKiller: hit.killerAgent,
        observedVictim: hit.victimAgent,
        confidence: hit.confidence,
      });
    } else if (readableFrames.length === 0) {
      unreadable += 1;
      details.push({
        expected,
        status: "unreadable",
        matchedFrameTsMs: null,
      });
    } else {
      contradictions += 1;
      const sample = readableFrames[0];
      details.push({
        expected,
        status: "contradiction",
        matchedFrameTsMs: sample.vodTimestampMs,
        observedKiller: sample.killerAgent,
        observedVictim: sample.victimAgent,
        confidence: sample.confidence,
      });
    }
  }

  // Check relative Δt consistency across matched events
  let estimatedOffsetMs: number | null = null;
  let relativeDriftMs: number | null = null;
  if (offsets.length > 0) {
    const sorted = [...offsets].sort((a, b) => a - b);
    estimatedOffsetMs = sorted[Math.floor(sorted.length / 2)];
    if (sorted.length >= 2) {
      relativeDriftMs = sorted[sorted.length - 1] - sorted[0];
    }
  }

  const timingConsistent = relativeDriftMs === null || relativeDriftMs <= maxDrift;

  if (contradictions >= 2 || (contradictions >= 1 && matches === 0)) {
    return {
      verdict: "rejected",
      matches,
      killMatches,
      deathMatches,
      contradictions,
      unreadable,
      estimatedOffsetMs,
      relativeDriftMs,
      details,
    };
  }

  if (!timingConsistent) {
    return {
      verdict: "rejected",
      matches,
      killMatches,
      deathMatches,
      contradictions: contradictions + 1,
      unreadable,
      estimatedOffsetMs,
      relativeDriftMs,
      details,
    };
  }

  if (matches >= 2 && contradictions === 0 && (killMatches >= 1 && deathMatches >= 1 || matches >= 3)) {
    return {
      verdict: "verified",
      matches,
      killMatches,
      deathMatches,
      contradictions,
      unreadable,
      estimatedOffsetMs,
      relativeDriftMs,
      details,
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
      estimatedOffsetMs,
      relativeDriftMs,
      details,
    };
  }

  return {
    verdict: "insufficient_evidence",
    matches,
    killMatches,
    deathMatches,
    contradictions,
    unreadable,
    estimatedOffsetMs,
    relativeDriftMs,
    details,
  };
}
