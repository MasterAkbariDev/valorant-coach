import { NextResponse } from "next/server";
import { redactSecrets } from "@/lib/env";
import {
  deletePlayerChannelLink,
  upsertPlayerChannelLink,
  upsertTwitchChannel,
} from "@/lib/pov/repository";
import { extractTwitchLoginFromInput } from "@/lib/pov/timestamps";
import { getSharedTwitchClient, TwitchApiError } from "@/lib/pov/twitch-client";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const body = (await request.json().catch(() => ({}))) as {
      puuid?: string;
      twitchInput?: string;
      notes?: string;
    };

    const puuid = body.puuid?.trim();
    const login = extractTwitchLoginFromInput(body.twitchInput ?? "");

    if (!puuid) {
      return NextResponse.json({ ok: false, error: "Missing player PUUID." }, { status: 400 });
    }
    if (!login) {
      return NextResponse.json(
        { ok: false, error: "Enter a valid Twitch channel login or twitch.tv URL." },
        { status: 400 },
      );
    }

    const twitch = getSharedTwitchClient();
    if (!twitch.isConfigured) {
      return NextResponse.json(
        {
          ok: false,
          error:
            "TWITCH_CLIENT_ID and TWITCH_CLIENT_SECRET are not configured. Set them in .env.local to verify and link Twitch channels.",
        },
        { status: 503 },
      );
    }

    const [channel] = await twitch.getUsersByLogin([login]);
    if (!channel) {
      return NextResponse.json(
        { ok: false, error: `Twitch channel "${login}" was not found.` },
        { status: 404 },
      );
    }

    const now = Date.now();
    upsertTwitchChannel(channel);
    upsertPlayerChannelLink({
      puuid,
      twitchUserId: channel.twitchUserId,
      source: "manual",
      confidence: "verified",
      verifiedAt: now,
      notes: body.notes?.trim() || null,
      createdAt: now,
    });

    return NextResponse.json({
      ok: true,
      channel,
      puuid,
    });
  } catch (error) {
    const status = error instanceof TwitchApiError ? error.status : 500;
    return NextResponse.json(
      {
        ok: false,
        error: error instanceof Error ? redactSecrets(error.message) : "Failed to link Twitch channel.",
      },
      { status },
    );
  }
}

export async function DELETE(request: Request) {
  try {
    const body = (await request.json().catch(() => ({}))) as {
      puuid?: string;
      twitchUserId?: string;
    };
    const puuid = body.puuid?.trim();
    const twitchUserId = body.twitchUserId?.trim();
    if (!puuid || !twitchUserId) {
      return NextResponse.json(
        { ok: false, error: "Missing puuid or twitchUserId." },
        { status: 400 },
      );
    }
    deletePlayerChannelLink(puuid, twitchUserId);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json(
      {
        ok: false,
        error: error instanceof Error ? redactSecrets(error.message) : "Failed to unlink channel.",
      },
      { status: 500 },
    );
  }
}
