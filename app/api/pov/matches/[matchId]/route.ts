import { NextResponse } from "next/server";
import { getPovLeadInSeconds, getTwitchConfig, redactSecrets } from "@/lib/env";
import { refreshVodAvailability } from "@/lib/pov/discovery";
import { getMatchDetailView } from "@/lib/pov/repository";
import { isYouTubeVodId } from "@/lib/pov/timestamps";

export const dynamic = "force-dynamic";

const VOD_VERIFY_TTL_MS = 15 * 60 * 1000;

export async function GET(
  _request: Request,
  context: { params: Promise<{ matchId: string }> },
) {
  try {
    const { matchId } = await context.params;
    if (!matchId) {
      return NextResponse.json({ ok: false, error: "Missing matchId." }, { status: 400 });
    }

    const twitchConfigured = getTwitchConfig().configured;
    let detail = getMatchDetailView(matchId, {
      defaultLeadInSeconds: getPovLeadInSeconds(),
      twitchConfigured,
    });

    if (!detail) {
      return NextResponse.json(
        { ok: false, error: "Match not found in Community POV library." },
        { status: 404 },
      );
    }

    // Verify Twitch VODs still exist before returning (cached for 15 minutes)
    if (twitchConfigured && detail.perspectives.length > 0) {
      const now = Date.now();
      const stale = detail.perspectives.filter(
        (p) => !isYouTubeVodId(p.vod.vodId) && now - p.vod.lastCheckedAt > VOD_VERIFY_TTL_MS,
      );
      if (stale.length > 0) {
        await Promise.allSettled(stale.map((p) => refreshVodAvailability(p.vod.vodId)));
        detail = getMatchDetailView(matchId, {
          defaultLeadInSeconds: getPovLeadInSeconds(),
          twitchConfigured,
        });
      }
    }

    if (!detail) {
      return NextResponse.json({ ok: false, error: "Match not found." }, { status: 404 });
    }

    // Exclude deleted/restricted VODs from playable response
    const validLinkIds = new Set(
      detail.perspectives
        .filter((p) => p.vod.availabilityStatus !== "deleted" && p.vod.availabilityStatus !== "restricted")
        .map((p) => p.link.id),
    );
    detail = {
      ...detail,
      perspectives: detail.perspectives.filter((p) => validLinkIds.has(p.link.id)),
      kills: detail.kills.map((k) => ({
        ...k,
        perspectives: k.perspectives.filter((m) => validLinkIds.has(m.matchVodLinkId)),
      })),
    };

    return NextResponse.json({ ok: true, detail });
  } catch (error) {
    return NextResponse.json(
      {
        ok: false,
        error: error instanceof Error ? redactSecrets(error.message) : "Failed to load match details.",
      },
      { status: 500 },
    );
  }
}
