import crypto from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { redactSecrets } from "@/lib/env";
import { getOwnerKeyHash, profileOwnedBy } from "@/lib/sensitivity/owner";
import { getAimRepository } from "@/lib/sensitivity/repository";
import {
  NON_CAUSAL_VALIDATION_DISCLAIMER,
  summarizeMatchContext,
} from "@/lib/sensitivity/validation-context";
import type { ValidationPeriod, ValidationPeriodStatus } from "@/lib/sensitivity/types";
import { loadPlayerBundle } from "@/lib/valorant/client";
import type { RiotRegion } from "@/types/valorant";

export const dynamic = "force-dynamic";

function parseLinkedRiot(linkedRiotId: string | null, linkedRegion: string | null) {
  if (!linkedRiotId || !linkedRegion) return null;
  const hash = linkedRiotId.lastIndexOf("#");
  if (hash <= 0 || hash >= linkedRiotId.length - 1) return null;
  return {
    name: linkedRiotId.slice(0, hash).trim(),
    tag: linkedRiotId.slice(hash + 1).trim(),
    region: linkedRegion as RiotRegion,
  };
}

export async function GET(request: NextRequest) {
  const profileId = request.nextUrl.searchParams.get("profileId")?.trim();
  if (!profileId) {
    return NextResponse.json(
      { ok: false, error: "profileId query parameter is required." },
      { status: 400 },
    );
  }
  const ownerHash = getOwnerKeyHash(request);
  const repo = getAimRepository();
  const profile = repo.getProfile(profileId);
  if (!profileOwnedBy(profile, ownerHash)) {
    return NextResponse.json({ ok: false, error: "Profile not found." }, { status: 404 });
  }

  return NextResponse.json({
    ok: true,
    linkedRiotId: profile.linkedRiotId,
    linkedRegion: profile.linkedRegion,
    periods: repo.listValidationPeriods(profile.id),
  });
}

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json().catch(() => ({}))) as {
      profileId?: string;
      sensitivityConfigId?: string | null;
      recommendationId?: string | null;
      postMatchNotes?: string | null;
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

    const configs = repo.listSensitivityConfigs(profile.id);
    const configId = body.sensitivityConfigId || profile.activeSensitivityConfigId || configs[0]?.id;
    if (!configId || !configs.some((c) => c.id === configId)) {
      return NextResponse.json(
        { ok: false, error: "A valid sensitivityConfigId belonging to this profile is required." },
        { status: 400 },
      );
    }

    let recommendationId: string | null = null;
    if (body.recommendationId) {
      const ownedRecs = new Set(repo.listRecommendations(profile.id).map((r) => r.id));
      if (!ownedRecs.has(body.recommendationId)) {
        return NextResponse.json(
          { ok: false, error: "recommendationId not found for this profile." },
          { status: 400 },
        );
      }
      recommendationId = body.recommendationId;
    }

    const period: ValidationPeriod = {
      id: crypto.randomUUID(),
      profileId: profile.id,
      recommendationId,
      sensitivityConfigId: configId,
      status: "active",
      startedAt: Date.now(),
      endedAt: null,
      matchIds: [],
      contextSummary: {
        matchesSampled: 0,
        headshotPercentMean: null,
        adrMean: null,
        kdMean: null,
        acsMean: null,
        netRr: null,
        causalClaimAllowed: false,
        disclaimer: NON_CAUSAL_VALIDATION_DISCLAIMER,
      },
      postMatchNotes: body.postMatchNotes?.trim() || null,
    };
    repo.saveValidationPeriod(period);
    return NextResponse.json({ ok: true, period }, { status: 201 });
  } catch (error) {
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? redactSecrets(error.message) : "Failed to start validation period." },
      { status: 400 },
    );
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const body = (await request.json().catch(() => ({}))) as {
      profileId?: string;
      periodId?: string;
      action?: "sync_matches" | "update_notes" | "complete" | "cancel";
      postMatchNotes?: string | null;
      includePriorRecent?: boolean;
    };
    if (!body.profileId || !body.periodId || !body.action) {
      return NextResponse.json(
        { ok: false, error: "profileId, periodId, and action are required." },
        { status: 400 },
      );
    }

    const ownerHash = getOwnerKeyHash(request);
    const repo = getAimRepository();
    const profile = repo.getProfile(body.profileId);
    if (!profileOwnedBy(profile, ownerHash)) {
      return NextResponse.json({ ok: false, error: "Profile not found." }, { status: 404 });
    }

    const existing = repo.listValidationPeriods(profile.id).find((p) => p.id === body.periodId);
    if (!existing) {
      return NextResponse.json({ ok: false, error: "Validation period not found." }, { status: 404 });
    }

    if (body.action === "update_notes") {
      const updated: ValidationPeriod = {
        ...existing,
        postMatchNotes: body.postMatchNotes?.trim() || null,
      };
      repo.saveValidationPeriod(updated);
      return NextResponse.json({ ok: true, period: updated });
    }

    if (body.action === "complete" || body.action === "cancel") {
      const status: ValidationPeriodStatus = body.action === "complete" ? "completed" : "cancelled";
      const updated: ValidationPeriod = {
        ...existing,
        status,
        endedAt: Date.now(),
        postMatchNotes:
          body.postMatchNotes !== undefined
            ? body.postMatchNotes?.trim() || null
            : existing.postMatchNotes,
      };
      repo.saveValidationPeriod(updated);
      return NextResponse.json({ ok: true, period: updated });
    }

    if (body.action === "sync_matches") {
      const identity = parseLinkedRiot(profile.linkedRiotId, profile.linkedRegion);
      if (!identity) {
        return NextResponse.json(
          {
            ok: false,
            error: "Link an optional Riot ID and region under Profile & hardware to pull contextual HenrikDev matches.",
          },
          { status: 400 },
        );
      }

      const bundle = await loadPlayerBundle(identity, { refresh: true });
      const eligible = bundle.matches.filter((match) => {
        if (body.includePriorRecent) return true;
        const parsed = Date.parse(match.startedAt);
        return Number.isFinite(parsed) && parsed >= existing.startedAt;
      });
      const updated: ValidationPeriod = {
        ...existing,
        matchIds: eligible.map((m) => m.matchId),
        contextSummary: summarizeMatchContext(eligible),
      };
      repo.saveValidationPeriod(updated);
      return NextResponse.json({
        ok: true,
        period: updated,
        warnings: bundle.warnings,
      });
    }

    return NextResponse.json({ ok: false, error: "Unsupported action." }, { status: 400 });
  } catch (error) {
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? redactSecrets(error.message) : "Validation update failed." },
      { status: 500 },
    );
  }
}
