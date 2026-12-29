import { NextResponse } from "next/server";
import { playerKey } from "@/lib/db";
import { getPovLeadInSeconds, getTwitchConfig } from "@/lib/env";
import { listMatchLibrary } from "@/lib/pov/repository";
import { getSearchJob, startBackgroundSearch } from "@/lib/pov/search-jobs";
import { parseIdentity } from "@/lib/riot-id";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const identity = parseIdentity({
    name: url.searchParams.get("name"),
    tag: url.searchParams.get("tag"),
    region: url.searchParams.get("region"),
  });

  if (!identity) {
    return NextResponse.json({ ok: false, error: "Provide name, tag, and region." }, { status: 400 });
  }

  const key = playerKey(identity.name, identity.tag, identity.region);
  const job = getSearchJob(key);
  const matches = listMatchLibrary(key).filter((m) => m.queue === "competitive" || m.mode.toLowerCase() === "competitive");

  return NextResponse.json({
    ok: true,
    playerKey: key,
    job,
    matches,
    twitchConfigured: getTwitchConfig().configured,
    defaultLeadInSeconds: getPovLeadInSeconds(),
  });
}

export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as {
    name?: string;
    tag?: string;
    region?: string;
  };
  const identity = parseIdentity(body);
  if (!identity) {
    return NextResponse.json({ ok: false, error: "Provide name, tag, and region." }, { status: 400 });
  }

  const key = playerKey(identity.name, identity.tag, identity.region);
  const { started, job } = startBackgroundSearch(identity);
  const matches = listMatchLibrary(key).filter((m) => m.queue === "competitive" || m.mode.toLowerCase() === "competitive");

  return NextResponse.json({
    ok: true,
    started,
    job,
    matches,
    twitchConfigured: getTwitchConfig().configured,
    defaultLeadInSeconds: getPovLeadInSeconds(),
  });
}
