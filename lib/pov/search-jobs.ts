import { playerKey } from "@/lib/db";
import { getPovLeadInSeconds, redactSecrets } from "@/lib/env";
import { discoverVodsForMatch, ingestRawMatchesForPlayer } from "@/lib/pov/discovery";
import { listMatchLibrary } from "@/lib/pov/repository";
import { getAccount, getRawRecentMatches } from "@/lib/valorant/client";
import type { PlayerIdentity } from "@/types/valorant";

export type PovSearchJobStatus = "idle" | "running" | "completed" | "error";

export type PovSearchJob = {
  playerKey: string;
  status: PovSearchJobStatus;
  phase: string;
  checked: number;
  total: number;
  newVodsFound: number;
  startedAt: number;
  finishedAt: number | null;
  error: string | null;
};

const jobs = new Map<string, PovSearchJob>();

export function getSearchJob(key: string): PovSearchJob | null {
  return jobs.get(key) ?? null;
}

export function isSearchRunning(key: string): boolean {
  return jobs.get(key)?.status === "running";
}

/**
 * Fetches up to 20 recent COMPETITIVE matches (strictly competitive — no TDM/Unrated fallback).
 */
async function fetchRecentCompetitive20(identity: PlayerIdentity): Promise<unknown[]> {
  const byId = new Map<string, unknown>();

  const first = await getRawRecentMatches(identity, { mode: "competitive", size: 10 });
  for (const m of first) {
    const mid = (m as { metadata?: { match_id?: string } })?.metadata?.match_id;
    if (mid) byId.set(mid, m);
  }

  // Fetch older competitive page (matches 11-20) via HenrikDev start=10
  try {
    const platform = process.env.RIOT_PLATFORM === "console" ? "console" : "pc";
    const key = process.env.HENRIK_DEV_API_KEY?.trim() || "";
    if (key && identity.puuid) {
      const url = `https://api.henrikdev.xyz/valorant/v4/by-puuid/matches/${encodeURIComponent(
        identity.region,
      )}/${platform}/${encodeURIComponent(identity.puuid)}?mode=competitive&size=10&start=10`;
      const resp = await fetch(url, {
        headers: { Authorization: key, Accept: "application/json" },
        cache: "no-store",
      });
      if (resp.ok) {
        const json = (await resp.json().catch(() => ({}))) as { data?: unknown[] };
        for (const m of json.data ?? []) {
          const mid = (m as { metadata?: { match_id?: string } })?.metadata?.match_id;
          if (mid && !byId.has(mid)) byId.set(mid, m);
        }
      }
    }
  } catch {
    // Keep the first page cleanly if the second page rate-limits
  }

  return [...byId.values()];
}

/**
 * Starts a background backend search job for a player.
 * Idempotent: if a job is already running for this playerKey, returns it without duplicating work.
 */
export function startBackgroundSearch(identity: PlayerIdentity): {
  started: boolean;
  job: PovSearchJob;
} {
  const key = playerKey(identity.name, identity.tag, identity.region);
  const existing = jobs.get(key);
  if (existing && existing.status === "running") {
    return { started: false, job: existing };
  }

  const job: PovSearchJob = {
    playerKey: key,
    status: "running",
    phase: "Fetching up to 20 competitive matches…",
    checked: 0,
    total: 0,
    newVodsFound: 0,
    startedAt: Date.now(),
    finishedAt: null,
    error: null,
  };
  jobs.set(key, job);

  // Fire-and-forget on the Node.js server event loop — survives browser refreshes!
  void (async () => {
    try {
      const account = await getAccount(identity);
      const resolved: PlayerIdentity = account
        ? {
            ...identity,
            puuid: account.puuid,
            name: account.name || identity.name,
            tag: account.tag || identity.tag,
            region: (account.region as typeof identity.region) || identity.region,
          }
        : identity;

      if (!resolved.puuid) {
        job.status = "error";
        job.error = "Could not resolve PUUID for this Riot ID.";
        job.finishedAt = Date.now();
        return;
      }

      const rawMatches = await fetchRecentCompetitive20(resolved);
      ingestRawMatchesForPlayer({
        playerKey: key,
        myPuuid: resolved.puuid,
        rawMatches,
      });

      const library = listMatchLibrary(key);
      const unsearched = library.filter((m) => m.discoveryStatus === "pending");
      job.total = unsearched.length;

      if (unsearched.length === 0) {
        job.phase = "All recent competitive matches are already checked.";
        job.status = "completed";
        job.finishedAt = Date.now();
        return;
      }

      const leadInSeconds = getPovLeadInSeconds();
      for (let i = 0; i < unsearched.length; i += 1) {
        const match = unsearched[i];
        job.phase = `Checking ${match.map} (${i + 1}/${unsearched.length})…`;
        const result = await discoverVodsForMatch(match.matchId, { leadInSeconds });
        job.checked = i + 1;
        job.newVodsFound += result.vodsMatched;
      }

      job.phase = `Checked ${unsearched.length} competitive match(es).`;
      job.status = "completed";
      job.finishedAt = Date.now();
    } catch (err) {
      job.status = "error";
      job.error = err instanceof Error ? redactSecrets(err.message) : "Background search failed.";
      job.finishedAt = Date.now();
    }
  })();

  return { started: true, job };
}
