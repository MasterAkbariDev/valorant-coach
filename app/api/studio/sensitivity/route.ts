import crypto from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { getOwnerKeyHash, profileOwnedBy } from "@/lib/sensitivity/owner";
import {
  createSensitivityConfig,
  describePhysicalConstraints,
} from "@/lib/sensitivity/player-profile";
import { getAimRepository } from "@/lib/sensitivity/repository";
import { validateSensitivityInput } from "@/lib/sensitivity/validation";
import type { SensitivitySource } from "@/lib/sensitivity/types";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const profileId = request.nextUrl.searchParams.get("profileId")?.trim();
  if (!profileId) {
    return NextResponse.json({ ok: false, error: "profileId query parameter is required." }, { status: 400 });
  }
  const ownerHash = getOwnerKeyHash(request);
  const repo = getAimRepository();
  const profile = repo.getProfile(profileId);
  if (!profileOwnedBy(profile, ownerHash)) {
    return NextResponse.json({ ok: false, error: "Profile not found." }, { status: 404 });
  }

  const history = repo.listSensitivityConfigs(profile.id);
  const active = history.find((cfg) => cfg.id === profile.activeSensitivityConfigId) ?? history[0] ?? null;
  const physicalConstraints = active ? describePhysicalConstraints(profile.hardware, active.derived) : [];

  return NextResponse.json({
    ok: true,
    activeSensitivityConfigId: profile.activeSensitivityConfigId,
    history,
    physicalConstraints,
  });
}

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json().catch(() => ({}))) as {
      profileId?: string;
      valorantSensitivity?: number;
      scopedMultiplier?: number;
      dpi?: number;
      source?: SensitivitySource;
      note?: string | null;
      setActive?: boolean;
    };

    if (!body.profileId) {
      return NextResponse.json({ ok: false, error: "profileId is required." }, { status: 400 });
    }
    const ownerHash = getOwnerKeyHash(request);
    const repo = getAimRepository();
    const profile = repo.getProfile(body.profileId);
    if (!profileOwnedBy(profile, ownerHash)) {
      return NextResponse.json({ ok: false, error: "Profile not found." }, { status: 404 });
    }

    const dpi = body.dpi ?? profile.hardware.mouseDpi;
    const check = validateSensitivityInput({
      valorantSensitivity: body.valorantSensitivity as number,
      scopedMultiplier: body.scopedMultiplier,
      dpi,
      source: body.source,
    });
    if (!check.ok) {
      return NextResponse.json({ ok: false, error: check.errors.join("; ") }, { status: 400 });
    }

    const config = createSensitivityConfig({
      id: crypto.randomUUID(),
      profileId: profile.id,
      valorantSensitivity: check.value.valorantSensitivity,
      scopedMultiplier: check.value.scopedMultiplier,
      dpi: check.value.dpi,
      usableWidthCm: profile.hardware.usableWidthCm ?? profile.hardware.mousepadWidthCm,
      source: check.value.source,
      note: body.note,
    });
    const setActive = body.setActive ?? true;
    repo.insertSensitivityConfig(config, setActive);

    return NextResponse.json(
      {
        ok: true,
        config,
        setActive,
        physicalConstraints: describePhysicalConstraints(profile.hardware, config.derived),
      },
      { status: 201 },
    );
  } catch (error) {
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : "Failed to save sensitivity config" },
      { status: 400 },
    );
  }
}
