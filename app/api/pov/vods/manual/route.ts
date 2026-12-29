import { NextResponse } from "next/server";
import { getPovLeadInSeconds, getTwitchConfig, redactSecrets } from "@/lib/env";
import { recomputeLinkSync } from "@/lib/pov/discovery";
import {
  getMatchDetailView,
  getSyncAnchorsForLink,
  insertSyncAnchor,
  upsertMatchVodLink,
  upsertPlayerChannelLink,
  upsertTwitchChannel,
  upsertTwitchVod,
} from "@/lib/pov/repository";
import { parseVodTimestampToMs, parseVodUrl } from "@/lib/pov/timestamps";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const body = (await request.json().catch(() => ({}))) as {
      matchId?: string;
      participantPuuid?: string;
      vodUrl?: string;
      channelName?: string;
      title?: string;
      vodMatchStartTimestamp?: string;
      durationSeconds?: number;
      leadInSeconds?: number;
    };

    const matchId = body.matchId?.trim();
    const participantPuuid = body.participantPuuid?.trim();
    const parsed = parseVodUrl(body.vodUrl ?? "");

    if (!matchId || !participantPuuid) {
      return NextResponse.json(
        { ok: false, error: "Select a match and participant first." },
        { status: 400 },
      );
    }

    if (!parsed) {
      return NextResponse.json(
        {
          ok: false,
          error:
            "Enter a valid Twitch VOD URL (twitch.tv/videos/...) or YouTube URL (youtube.com/watch?v=... / youtu.be/...).",
        },
        { status: 400 },
      );
    }

    const leadInSeconds =
      typeof body.leadInSeconds === "number" && Number.isFinite(body.leadInSeconds)
        ? Math.min(30, Math.max(0, Math.round(body.leadInSeconds)))
        : getPovLeadInSeconds();

    const detailBefore = getMatchDetailView(matchId, {
      defaultLeadInSeconds: leadInSeconds,
      twitchConfigured: getTwitchConfig().configured,
    });
    if (!detailBefore) {
      return NextResponse.json(
        { ok: false, error: "Match not found in Community POV library." },
        { status: 404 },
      );
    }

    const participant = detailBefore.participants.find((p) => p.puuid === participantPuuid);
    if (!participant) {
      return NextResponse.json(
        { ok: false, error: "Selected participant was not found in this match." },
        { status: 404 },
      );
    }

    const now = Date.now();
    const label =
      body.channelName?.trim() ||
      (participant.riotTag
        ? `${participant.riotName}#${participant.riotTag}`
        : participant.riotName) ||
      (parsed.provider === "youtube" ? "YouTube VOD" : "Twitch VOD");

    const syntheticUserId = `manual:${parsed.provider}:${participant.puuid.slice(0, 12)}:${parsed.rawId}`;
    const syntheticLogin = `${parsed.provider}_${parsed.rawId}`.toLowerCase();

    upsertTwitchChannel({
      twitchUserId: syntheticUserId,
      login: syntheticLogin,
      displayName: label,
      profileImageUrl: null,
      broadcasterType: parsed.provider,
      lastFetchedAt: now,
      createdAt: now,
    });

    upsertPlayerChannelLink({
      puuid: participant.puuid,
      twitchUserId: syntheticUserId,
      source: "manual",
      confidence: "verified",
      verifiedAt: now,
      notes: `Direct ${parsed.provider} VOD URL (no API key required)`,
      createdAt: now,
    });

    // Optional duration (0 means unknown / do not clip upper bound)
    const durationSeconds =
      typeof body.durationSeconds === "number" && Number.isFinite(body.durationSeconds) && body.durationSeconds > 0
        ? Math.round(body.durationSeconds)
        : 0;

    // Anchor match start timestamp inside the VOD if the user gave it (e.g. "01:12:00")
    const optionalMatchStartMs = body.vodMatchStartTimestamp?.trim()
      ? parseVodTimestampToMs(body.vodMatchStartTimestamp)
      : null;

    const matchStartInVodMs = optionalMatchStartMs ?? 0;
    const syntheticVodStartMs =
      detailBefore.match.startedAtMs > 0
        ? detailBefore.match.startedAtMs - matchStartInVodMs
        : now;
    const syntheticVodEndMs =
      durationSeconds > 0
        ? syntheticVodStartMs + durationSeconds * 1000
        : syntheticVodStartMs + Math.max(detailBefore.match.durationMs, 4 * 3600 * 1000);

    upsertTwitchVod({
      vodId: parsed.vodId,
      twitchUserId: syntheticUserId,
      title:
        body.title?.trim() ||
        `${label} — ${parsed.provider === "youtube" ? "YouTube" : "Twitch"} VOD`,
      url: parsed.canonicalUrl,
      durationSeconds,
      createdAtMs: syntheticVodStartMs,
      endedAtMs: syntheticVodEndMs,
      viewable: "public",
      thumbnailUrl: null,
      language: null,
      availabilityStatus: "available",
      lastCheckedAt: now,
      fetchedAt: now,
    });

    const linkId = upsertMatchVodLink({
      matchId,
      vodId: parsed.vodId,
      twitchUserId: syntheticUserId,
      participantPuuid: participant.puuid,
      isOpponent: participant.isOpponent,
      discoverySource: "manual",
      syncStatus: "pending",
      syncConfidence: 0,
      offsetMs: null,
      driftRate: 1,
      syncMethod: null,
      syncNotes: null,
      createdAt: now,
      updatedAt: now,
    });

    const existingAnchors = getSyncAnchorsForLink(linkId);
    if (existingAnchors.length === 0 || optionalMatchStartMs !== null) {
      insertSyncAnchor({
        matchVodLinkId: linkId,
        anchorType: optionalMatchStartMs !== null ? "manual" : "match_start",
        matchElapsedMs: 0,
        vodElapsedMs: matchStartInVodMs,
        confidence: optionalMatchStartMs !== null ? 1 : 0.4,
        source: optionalMatchStartMs !== null ? "manual" : "wall_clock",
        notes:
          optionalMatchStartMs !== null
            ? `Match start set manually to ${body.vodMatchStartTimestamp?.trim()}`
            : "Default start at 00:00:00 — calibrate with a round/kill timestamp to verify exact timing.",
        createdAt: now,
      });
    }

    const recomputed = recomputeLinkSync(linkId, { leadInSeconds });
    const detail = getMatchDetailView(matchId, {
      defaultLeadInSeconds: leadInSeconds,
      twitchConfigured: getTwitchConfig().configured,
    });

    return NextResponse.json({
      ok: true,
      linkId,
      recomputed,
      detail,
    });
  } catch (error) {
    return NextResponse.json(
      {
        ok: false,
        error: error instanceof Error ? redactSecrets(error.message) : "Failed to add VOD URL.",
      },
      { status: 500 },
    );
  }
}
