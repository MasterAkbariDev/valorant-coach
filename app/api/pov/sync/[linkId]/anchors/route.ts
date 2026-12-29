import { NextResponse } from "next/server";
import { getPovLeadInSeconds, getTwitchConfig, redactSecrets } from "@/lib/env";
import { recomputeLinkSync } from "@/lib/pov/discovery";
import {
  getMatchDetailView,
  getMatchVodLinkById,
  insertSyncAnchor,
} from "@/lib/pov/repository";
import { parseVodTimestampToMs } from "@/lib/pov/timestamps";
import type { AnchorType } from "@/lib/pov/types";

export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ linkId: string }> },
) {
  try {
    const { linkId: rawLinkId } = await context.params;
    const linkId = Number(rawLinkId);
    if (!Number.isInteger(linkId) || linkId <= 0) {
      return NextResponse.json({ ok: false, error: "Invalid linkId." }, { status: 400 });
    }

    const link = getMatchVodLinkById(linkId);
    if (!link) {
      return NextResponse.json({ ok: false, error: "VOD link not found." }, { status: 404 });
    }

    const body = (await request.json().catch(() => ({}))) as {
      anchorType?: AnchorType;
      matchElapsedMs?: number;
      vodTimestamp?: string;
      notes?: string;
      leadInSeconds?: number;
    };

    const vodElapsedMs = parseVodTimestampToMs(body.vodTimestamp ?? "");
    if (vodElapsedMs === null) {
      return NextResponse.json(
        {
          ok: false,
          error: "Enter a valid VOD timestamp such as 01:24:35, 24:35, or 1h24m35s.",
        },
        { status: 400 },
      );
    }

    const matchElapsedMs =
      typeof body.matchElapsedMs === "number" && Number.isFinite(body.matchElapsedMs) && body.matchElapsedMs >= 0
        ? Math.round(body.matchElapsedMs)
        : 0;

    insertSyncAnchor({
      matchVodLinkId: linkId,
      anchorType: body.anchorType ?? "manual",
      matchElapsedMs,
      vodElapsedMs,
      confidence: 1,
      source: "manual",
      notes: body.notes?.trim() || `Manual calibration at ${body.vodTimestamp?.trim()}`,
      createdAt: Date.now(),
    });

    const leadInSeconds =
      typeof body.leadInSeconds === "number" && Number.isFinite(body.leadInSeconds)
        ? Math.min(30, Math.max(0, Math.round(body.leadInSeconds)))
        : getPovLeadInSeconds();

    const recomputed = recomputeLinkSync(linkId, { leadInSeconds });
    const detail = getMatchDetailView(link.matchId, {
      defaultLeadInSeconds: leadInSeconds,
      twitchConfigured: getTwitchConfig().configured,
    });

    return NextResponse.json({
      ok: true,
      recomputed,
      detail,
    });
  } catch (error) {
    return NextResponse.json(
      {
        ok: false,
        error: error instanceof Error ? redactSecrets(error.message) : "Failed to save sync anchor.",
      },
      { status: 500 },
    );
  }
}
