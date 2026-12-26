import crypto from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import {
  attachOwnerCookie,
  generateOwnerToken,
  getOwnerKeyHash,
  hashOwnerToken,
  profileOwnedBy,
} from "@/lib/sensitivity/owner";
import {
  createPlayerProfile,
  createSensitivityConfig,
  describePhysicalConstraints,
} from "@/lib/sensitivity/player-profile";
import { getAimRepository } from "@/lib/sensitivity/repository";
import { validateHardwareConfig, validateRiotLink, validateSensitivityInput } from "@/lib/sensitivity/validation";
import type { HardwareConfig, RiotRegionCode } from "@/lib/sensitivity/types";

export const dynamic = "force-dynamic";

function sanitizeProfile(profile: ReturnType<ReturnType<typeof getAimRepository>["getProfile"]>) {
  if (!profile) return null;
  const { ownerKeyHash: _omit, ...safe } = profile;
  void _omit;
  return safe;
}

export async function GET(request: NextRequest) {
  const ownerHash = getOwnerKeyHash(request);
  if (!ownerHash) {
    return NextResponse.json({ ok: true, profiles: [] });
  }
  const repo = getAimRepository();
  const profiles = repo.listProfilesByOwner(ownerHash).map(sanitizeProfile);
  return NextResponse.json({ ok: true, profiles });
}

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json().catch(() => ({}))) as {
      displayLabel?: string;
      hardware?: HardwareConfig;
      linkedRiotId?: string | null;
      linkedRegion?: RiotRegionCode | null;
      initialSensitivity?: {
        valorantSensitivity: number;
        scopedMultiplier?: number;
        note?: string | null;
      };
    };

    if (!body.displayLabel?.trim()) {
      return NextResponse.json({ ok: false, error: "displayLabel is required." }, { status: 400 });
    }
    const hwCheck = validateHardwareConfig(body.hardware);
    if (!hwCheck.ok) {
      return NextResponse.json({ ok: false, error: hwCheck.errors.join("; ") }, { status: 400 });
    }
    const linkCheck = validateRiotLink({
      linkedRiotId: body.linkedRiotId,
      linkedRegion: body.linkedRegion,
    });
    if (!linkCheck.ok) {
      return NextResponse.json({ ok: false, error: linkCheck.errors.join("; ") }, { status: 400 });
    }

    let initialConfig = null;
    let physicalConstraints: string[] = [];
    if (body.initialSensitivity !== undefined && body.initialSensitivity !== null) {
      if (typeof body.initialSensitivity !== "object") {
        return NextResponse.json(
          { ok: false, error: "initialSensitivity must be an object." },
          { status: 400 },
        );
      }
      const sensCheck = validateSensitivityInput({
        valorantSensitivity: body.initialSensitivity.valorantSensitivity,
        scopedMultiplier: body.initialSensitivity.scopedMultiplier,
        dpi: hwCheck.value.mouseDpi,
        source: "manual",
      });
      if (!sensCheck.ok) {
        return NextResponse.json({ ok: false, error: sensCheck.errors.join("; ") }, { status: 400 });
      }
    }

    const existingOwnerHash = getOwnerKeyHash(request);
    const freshToken = existingOwnerHash ? null : generateOwnerToken();
    const ownerKeyHash = existingOwnerHash ?? hashOwnerToken(freshToken!);

    const profile = createPlayerProfile({
      id: crypto.randomUUID(),
      ownerKeyHash,
      displayLabel: body.displayLabel,
      hardware: hwCheck.value,
      linkedRiotId: linkCheck.value.linkedRiotId,
      linkedRegion: linkCheck.value.linkedRegion,
    });

    if (body.initialSensitivity) {
      initialConfig = createSensitivityConfig({
        id: crypto.randomUUID(),
        profileId: profile.id,
        valorantSensitivity: body.initialSensitivity.valorantSensitivity,
        scopedMultiplier: body.initialSensitivity.scopedMultiplier,
        dpi: profile.hardware.mouseDpi,
        usableWidthCm: profile.hardware.usableWidthCm ?? profile.hardware.mousepadWidthCm,
        source: "manual",
        note: body.initialSensitivity.note ?? "Initial baseline configuration",
      });
      profile.activeSensitivityConfigId = initialConfig.id;
      physicalConstraints = describePhysicalConstraints(profile.hardware, initialConfig.derived);
    }

    const repo = getAimRepository();
    repo.saveProfileWithInitialSensitivity(profile, initialConfig);

    const response = NextResponse.json(
      {
        ok: true,
        profile: sanitizeProfile(profile),
        activeSensitivity: initialConfig,
        physicalConstraints,
      },
      { status: 201 },
    );
    if (freshToken) {
      attachOwnerCookie(response, freshToken);
    }
    return response;
  } catch (error) {
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : "Failed to create profile" },
      { status: 400 },
    );
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const ownerHash = getOwnerKeyHash(request);
    const body = (await request.json().catch(() => ({}))) as {
      profileId?: string;
      displayLabel?: string;
      hardware?: HardwareConfig;
      linkedRiotId?: string | null;
      linkedRegion?: RiotRegionCode | null;
    };

    if (!body.profileId) {
      return NextResponse.json({ ok: false, error: "profileId is required." }, { status: 400 });
    }
    const repo = getAimRepository();
    const existing = repo.getProfile(body.profileId);
    if (!profileOwnedBy(existing, ownerHash)) {
      return NextResponse.json({ ok: false, error: "Profile not found." }, { status: 404 });
    }

    let hardware = existing.hardware;
    if (body.hardware !== undefined) {
      const hwCheck = validateHardwareConfig(body.hardware);
      if (!hwCheck.ok) {
        return NextResponse.json({ ok: false, error: hwCheck.errors.join("; ") }, { status: 400 });
      }
      hardware = hwCheck.value;
    }

    let linkedRiotId = existing.linkedRiotId;
    let linkedRegion = existing.linkedRegion;
    if (body.linkedRiotId !== undefined || body.linkedRegion !== undefined) {
      const linkCheck = validateRiotLink({
        linkedRiotId: body.linkedRiotId === undefined ? existing.linkedRiotId : body.linkedRiotId,
        linkedRegion: body.linkedRegion === undefined ? existing.linkedRegion : body.linkedRegion,
      });
      if (!linkCheck.ok) {
        return NextResponse.json({ ok: false, error: linkCheck.errors.join("; ") }, { status: 400 });
      }
      linkedRiotId = linkCheck.value.linkedRiotId;
      linkedRegion = linkCheck.value.linkedRegion;
    }

    const displayLabel = body.displayLabel?.trim() || existing.displayLabel;
    const updated = {
      ...existing,
      displayLabel,
      hardware,
      linkedRiotId,
      linkedRegion,
      updatedAt: Date.now(),
    };
    repo.saveProfile(updated);

    return NextResponse.json({ ok: true, profile: sanitizeProfile(updated) });
  } catch (error) {
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : "Failed to update profile" },
      { status: 400 },
    );
  }
}
