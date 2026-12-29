import { NextResponse } from "next/server";
import { redactSecrets } from "@/lib/env";
import { refreshVodAvailability } from "@/lib/pov/discovery";
import { TwitchApiError } from "@/lib/pov/twitch-client";

export const dynamic = "force-dynamic";

export async function PATCH(
  _request: Request,
  context: { params: Promise<{ vodId: string }> },
) {
  try {
    const { vodId } = await context.params;
    if (!vodId) {
      return NextResponse.json({ ok: false, error: "Missing vodId." }, { status: 400 });
    }
    const result = await refreshVodAvailability(vodId);
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    const status = error instanceof TwitchApiError ? error.status : 500;
    return NextResponse.json(
      {
        ok: false,
        error: error instanceof Error ? redactSecrets(error.message) : "Failed to check VOD availability.",
      },
      { status },
    );
  }
}
