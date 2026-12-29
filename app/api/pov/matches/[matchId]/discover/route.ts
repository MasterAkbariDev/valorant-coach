import { NextResponse } from "next/server";
import { getPovLeadInSeconds, getTwitchConfig, redactSecrets } from "@/lib/env";
import { discoverVodsForMatch } from "@/lib/pov/discovery";
import { getMatchDetailView } from "@/lib/pov/repository";

export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ matchId: string }> },
) {
  try {
    const { matchId } = await context.params;
    if (!matchId) {
      return NextResponse.json({ ok: false, error: "Missing matchId." }, { status: 400 });
    }

    const body = (await request.json().catch(() => ({}))) as { leadInSeconds?: number };
    const leadInSeconds =
      typeof body.leadInSeconds === "number" && Number.isFinite(body.leadInSeconds)
        ? Math.min(30, Math.max(0, Math.round(body.leadInSeconds)))
        : getPovLeadInSeconds();

    const result = await discoverVodsForMatch(matchId, { leadInSeconds });
    const detail = getMatchDetailView(matchId, {
      defaultLeadInSeconds: leadInSeconds,
      twitchConfigured: getTwitchConfig().configured,
    });

    return NextResponse.json({
      ok: result.status !== "error",
      result,
      detail,
    });
  } catch (error) {
    return NextResponse.json(
      {
        ok: false,
        error: error instanceof Error ? redactSecrets(error.message) : "VOD discovery failed.",
      },
      { status: 500 },
    );
  }
}
