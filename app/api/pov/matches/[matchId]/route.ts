import { NextResponse } from "next/server";
import { getPovLeadInSeconds, getTwitchConfig, redactSecrets } from "@/lib/env";
import { getMatchDetailView } from "@/lib/pov/repository";

export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  context: { params: Promise<{ matchId: string }> },
) {
  try {
    const { matchId } = await context.params;
    if (!matchId) {
      return NextResponse.json({ ok: false, error: "Missing matchId." }, { status: 400 });
    }

    const detail = getMatchDetailView(matchId, {
      defaultLeadInSeconds: getPovLeadInSeconds(),
      twitchConfigured: getTwitchConfig().configured,
    });

    if (!detail) {
      return NextResponse.json(
        { ok: false, error: "Match not found in Community POV library." },
        { status: 404 },
      );
    }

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
