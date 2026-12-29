import { NextResponse } from "next/server";
import { playerKey } from "@/lib/db";
import { getPovLeadInSeconds, getTwitchConfig, redactSecrets } from "@/lib/env";
import { ingestRawMatchesForPlayer } from "@/lib/pov/discovery";
import { listMatchLibrary } from "@/lib/pov/repository";
import { parseIdentity } from "@/lib/riot-id";
import { getAccount, getRawRecentMatches } from "@/lib/valorant/client";
import { HenrikError } from "@/lib/valorant/errors";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const identity = parseIdentity({
    name: url.searchParams.get("name"),
    tag: url.searchParams.get("tag"),
    region: url.searchParams.get("region"),
  });

  if (!identity) {
    return NextResponse.json(
      { ok: false, error: "Provide Riot ID as name, tag, and region." },
      { status: 400 },
    );
  }

  const key = playerKey(identity.name, identity.tag, identity.region);
  const shouldSync = url.searchParams.get("sync") === "1";
  const warnings: string[] = [];
  let synced = false;

  try {
    if (shouldSync) {
      const account = await getAccount(identity);
      const resolved = account
        ? {
            ...identity,
            puuid: account.puuid,
            name: account.name || identity.name,
            tag: account.tag || identity.tag,
            region: (account.region as typeof identity.region) || identity.region,
          }
        : identity;

      if (!resolved.puuid) {
        warnings.push("Could not resolve PUUID for this Riot ID. Verify name, tag, and region.");
      } else {
        let rawMatches = await getRawRecentMatches(resolved, { mode: "competitive", size: 10 });
        if (!rawMatches.length) {
          rawMatches = await getRawRecentMatches(resolved, { size: 10 });
          if (rawMatches.length) {
            warnings.push("No recent competitive games found; loaded recent matches from other modes.");
          }
        }
        const ingested = ingestRawMatchesForPlayer({
          playerKey: key,
          myPuuid: resolved.puuid,
          rawMatches,
        });
        synced = true;
        if (ingested.uncertainKills > 0) {
          warnings.push(
            `${ingested.uncertainKills} kill event(s) had incomplete attribution and were excluded from confirmed kills.`,
          );
        }
      }
    }

    const matches = listMatchLibrary(key);
    return NextResponse.json({
      ok: true,
      playerKey: key,
      synced,
      matches,
      warnings,
      twitchConfigured: getTwitchConfig().configured,
      defaultLeadInSeconds: getPovLeadInSeconds(),
    });
  } catch (error) {
    const status = error instanceof HenrikError ? error.status : 500;
    return NextResponse.json(
      {
        ok: false,
        error: error instanceof Error ? redactSecrets(error.message) : "Failed to load POV match library.",
      },
      { status: status === 401 || status === 404 || status === 429 ? 200 : status },
    );
  }
}
