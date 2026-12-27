import crypto from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import {
  planAiSensFinderRound,
  type SensFinderCandidateSummary,
} from "@/lib/sensitivity/ai-sens-finder";
import { summarizeScenarioCells } from "@/lib/sensitivity/metrics";
import { getOwnerKeyHash, profileOwnedBy } from "@/lib/sensitivity/owner";
import { createSensitivityConfig } from "@/lib/sensitivity/player-profile";
import { getAimRepository } from "@/lib/sensitivity/repository";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json().catch(() => ({}))) as {
      profileId?: string;
      goalNote?: string | null;
    };
    const profileId = body.profileId?.trim();
    if (!profileId) {
      return NextResponse.json({ ok: false, error: "profileId is required." }, { status: 400 });
    }

    const ownerHash = getOwnerKeyHash(request);
    const repo = getAimRepository();
    const profile = repo.getProfile(profileId);
    if (!profileOwnedBy(profile, ownerHash)) {
      return NextResponse.json({ ok: false, error: "Profile not found." }, { status: 404 });
    }

    const configs = repo.listSensitivityConfigs(profile.id);
    const activeConfig =
      configs.find((c) => c.id === profile.activeSensitivityConfigId) ?? configs[0] ?? null;
    if (!activeConfig) {
      return NextResponse.json(
        { ok: false, error: "Add a baseline sensitivity before running AI Sens Finder." },
        { status: 400 },
      );
    }

    const sessions = repo.listSessions(profile.id);
    const allTrials = sessions.flatMap((s) => repo.listTrialsForSession(s.id));
    const latestSubjective = repo.listSubjectiveReports(profile.id)[0] ?? null;
    const hasIndependentFatigueEvidence =
      latestSubjective?.fatigue !== null &&
      latestSubjective?.fatigue !== undefined &&
      latestSubjective.fatigue >= 6;

    const candidates: SensFinderCandidateSummary[] = configs.map((cfg) => {
      const cfgTrials = allTrials.filter((t) => t.sensitivityConfigId === cfg.id && !t.isCarryoverWindow);
      return {
        configId: cfg.id,
        valorantSensitivity: cfg.valorantSensitivity,
        edpi: cfg.derived.edpi,
        cmPer360: cfg.derived.cmPer360,
        totalTrials: cfgTrials.length,
        cells: summarizeScenarioCells(cfgTrials, { hasIndependentFatigueEvidence }),
      };
    });

    const plan = await planAiSensFinderRound({
      hardware: profile.hardware,
      activeConfig,
      candidates,
      latestSubjective,
      goalNote: typeof body.goalNote === "string" ? body.goalNote.slice(0, 300) : null,
    });

    // Find existing sensitivity within 0.001 or save the new AI-proposed variant (never overwriting active sens!)
    let targetConfig =
      configs.find(
        (c) =>
          Math.abs(c.valorantSensitivity - plan.nextSensitivity) <= 0.001 &&
          c.dpi === profile.hardware.mouseDpi,
      ) ?? null;

    let createdNewConfig = false;
    if (!targetConfig) {
      targetConfig = createSensitivityConfig({
        id: crypto.randomUUID(),
        profileId: profile.id,
        valorantSensitivity: plan.nextSensitivity,
        scopedMultiplier: activeConfig.scopedMultiplier,
        dpi: profile.hardware.mouseDpi,
        source: "experiment_variant",
        note: `AI Sens Finder (${plan.status}) — ${plan.reasoning.slice(0, 140)}`,
      });
      repo.insertSensitivityConfig(targetConfig, false);
      createdNewConfig = true;
    }

    return NextResponse.json({
      ok: true,
      plan,
      targetConfig,
      createdNewConfig,
      candidates,
    });
  } catch (error) {
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : "AI Sens Finder failed." },
      { status: 500 },
    );
  }
}
