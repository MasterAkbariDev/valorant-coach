import { generateCoachText } from "@/lib/ai/coach";
import { sanitizeDrillSpec, type DrillSpec, type PartialDrillInput } from "./drill-engine";
import { estimatePlaylistMinutes, type AimPlaylist, type PlaylistStage } from "./playlists";
import type {
  HardwareConfig,
  ScenarioCellSummary,
  SensitivityConfig,
  SubjectiveReport,
} from "./types";

export interface SensFinderCandidateSummary {
  configId: string;
  valorantSensitivity: number;
  edpi: number;
  cmPer360: number;
  totalTrials: number;
  cells: ScenarioCellSummary[];
}

export interface SensFinderPlan {
  status: "explore" | "refine" | "confirm" | "converged";
  estimatedRoundsRemaining: number;
  nextSensitivity: number;
  bracketLow: number;
  bracketHigh: number;
  bestSensitivitySoFar: number;
  bestConfidence: "low" | "moderate" | "high";
  reasoning: string;
  tradeoffs: string[];
  model: string;
  playlist: AimPlaylist;
}

export const SENS_FINDER_SCHEMA = {
  type: "object",
  properties: {
    status: { type: "string", enum: ["explore", "refine", "confirm", "converged"] },
    estimatedRoundsRemaining: { type: "number" },
    nextSensitivity: { type: "number" },
    bracketLow: { type: "number" },
    bracketHigh: { type: "number" },
    bestSensitivitySoFar: { type: "number" },
    bestConfidence: { type: "string", enum: ["low", "moderate", "high"] },
    reasoning: { type: "string" },
    tradeoffs: { type: "array", items: { type: "string" } },
    playlistTitle: { type: "string" },
    stages: {
      type: "array",
      items: {
        type: "object",
        properties: {
          focusCue: { type: "string" },
          trials: { type: "number" },
          customDrill: {
            type: "object",
            properties: {
              id: { type: "string" },
              label: { type: "string" },
              description: { type: "string" },
              mode: { type: "string", enum: ["flick", "tracking", "switching", "micro_adjust"] },
              engagementType: {
                type: "string",
                enum: ["close_range", "medium_range", "long_range", "tactical_peek", "unspecified"],
              },
              spawn: {
                type: "object",
                properties: {
                  pattern: {
                    type: "string",
                    enum: [
                      "random_arc",
                      "horizontal_line",
                      "vertical_line",
                      "grid",
                      "ring",
                      "peek_lane",
                      "cluster",
                      "fixed_points",
                    ],
                  },
                  yawMinDeg: { type: "number" },
                  yawMaxDeg: { type: "number" },
                  pitchMinDeg: { type: "number" },
                  pitchMaxDeg: { type: "number" },
                  rangeMinM: { type: "number" },
                  rangeMaxM: { type: "number" },
                  gridCols: { type: "number" },
                  gridRows: { type: "number" },
                  ringRadiusDeg: { type: "number" },
                  ringCount: { type: "number" },
                  mirrorAlternate: { type: "boolean" },
                },
              },
              movement: {
                type: "object",
                properties: {
                  type: {
                    type: "string",
                    enum: [
                      "static",
                      "linear_bounce",
                      "sinusoidal",
                      "strafe_reversal",
                      "vertical_bounce",
                      "circular",
                      "figure8",
                      "jitter",
                      "peek_retreat",
                    ],
                  },
                  speedDegPerSec: { type: "number" },
                  amplitudeYawDeg: { type: "number" },
                  amplitudePitchDeg: { type: "number" },
                  pauseChance: { type: "number" },
                },
              },
              flow: {
                type: "object",
                properties: {
                  simultaneousTargets: { type: "number" },
                  requireRecenter: { type: "boolean" },
                  targetLifetimeMs: { type: "number" },
                  endCondition: { type: "string", enum: ["trial_count", "timed", "both"] },
                  trialCount: { type: "number" },
                  durationSec: { type: "number" },
                },
              },
              scoring: {
                type: "object",
                properties: {
                  interaction: { type: "string", enum: ["click", "track_hover", "track_hold_click"] },
                  targetShape: {
                    type: "string",
                    enum: ["sphere", "head_torso", "capsule", "cylinder", "box"],
                  },
                  targetRadiusM: { type: "number" },
                  targetColor: { type: "string" },
                  standStyle: { type: "string", enum: ["auto", "pedestal", "orb", "none"] },
                },
              },
            },
            required: ["label", "mode"],
          },
        },
        required: ["focusCue", "customDrill"],
      },
    },
  },
  required: [
    "status",
    "estimatedRoundsRemaining",
    "nextSensitivity",
    "bracketLow",
    "bracketHigh",
    "bestSensitivitySoFar",
    "bestConfidence",
    "reasoning",
    "tradeoffs",
    "stages",
  ],
};

function clampSens(val: number): number {
  if (!Number.isFinite(val)) return 0.3;
  return Number(Math.max(0.05, Math.min(3.0, val)).toFixed(3));
}

function extractJson(raw: string): string {
  const cleaned = raw.replace(/^```json\s*/i, "").replace(/```$/i, "").trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  return start >= 0 && end > start ? cleaned.slice(start, end + 1) : cleaned;
}

/** Deterministic fallback round planner when AI is disabled or temporarily unavailable. */
export function buildDeterministicSensRound(args: {
  activeConfig: SensitivityConfig;
  candidates: SensFinderCandidateSummary[];
}): SensFinderPlan {
  const baseSens = args.activeConfig.valorantSensitivity;
  const tested = args.candidates.map((c) => c.valorantSensitivity).sort((a, b) => a - b);
  const current = args.candidates.find((c) => c.configId === args.activeConfig.id);
  const cells = current?.cells ?? [];
  const overshootAvg =
    cells
      .map((c) => c.overshootRate)
      .filter((v): v is number => v !== null)
      .reduce((a, b, _, arr) => a + b / arr.length, 0) || 0;
  const undershootAvg =
    cells
      .map((c) => c.undershootRate)
      .filter((v): v is number => v !== null)
      .reduce((a, b, _, arr) => a + b / arr.length, 0) || 0;

  let nextSens: number;
  if (tested.length <= 1) {
    const dir = overshootAvg > undershootAvg + 0.12 ? -1 : undershootAvg > overshootAvg + 0.12 ? 1 : -1;
    nextSens = clampSens(baseSens * (1 + dir * 0.15));
  } else if (tested.length === 2) {
    // Test opposite side to bracket cleanly
    const other = tested.find((s) => Math.abs(s - baseSens) > 0.002) ?? baseSens;
    const dir = other < baseSens ? 1 : -1;
    nextSens = clampSens(baseSens * (1 + dir * 0.15));
  } else {
    // Bisect around current best hit-rate candidate
    const sorted = [...args.candidates].sort((a, b) => {
      const hitA = a.cells.reduce((s, c) => s + c.hitRate, 0) / Math.max(1, a.cells.length);
      const hitB = b.cells.reduce((s, c) => s + c.hitRate, 0) / Math.max(1, b.cells.length);
      return hitB - hitA;
    });
    const best = sorted[0]?.valorantSensitivity ?? baseSens;
    const runner = sorted[1]?.valorantSensitivity ?? baseSens * 0.92;
    nextSens = clampSens((best + runner) / 2);
  }

  const low = clampSens(Math.min(baseSens, nextSens, ...(tested.length ? tested : [baseSens])) * 0.96);
  const high = clampSens(Math.max(baseSens, nextSens, ...(tested.length ? tested : [baseSens])) * 1.04);

  const stages: PlaylistStage[] = [
    {
      scenarioId: `sf_head_level_${Math.round(nextSens * 1000)}`,
      trials: 14,
      focusCue: "Keep crosshair flat at head level and notice stopping precision.",
      customDrill: sanitizeDrillSpec({
        id: `sf_head_level_${Math.round(nextSens * 1000)}`,
        label: "Sens Test: Head-Level Peeks",
        description: "Eye-level horizontal bot peeks separating braking vs undershoot.",
        mode: "flick",
        engagementType: "tactical_peek",
        spawn: {
          pattern: "horizontal_line",
          yawMinDeg: -22,
          yawMaxDeg: 22,
          pitchMinDeg: 0,
          pitchMaxDeg: 0,
          rangeMinM: 18,
          rangeMaxM: 28,
          mirrorAlternate: true,
        },
        flow: { simultaneousTargets: 1, requireRecenter: false, trialCount: 14, endCondition: "trial_count" },
        scoring: { interaction: "click", targetShape: "head_torso", targetRadiusM: 0.25, standStyle: "none", targetColor: "#ff4655" },
      }),
    },
    {
      scenarioId: `sf_wide_turn_${Math.round(nextSens * 1000)}`,
      trials: 12,
      focusCue: "Check close-range turning comfort and pad space.",
      customDrill: sanitizeDrillSpec({
        id: `sf_wide_turn_${Math.round(nextSens * 1000)}`,
        label: "Sens Test: Close Wide Flicks",
        description: "Wide 25°–38° turns testing speed & mousepad reach.",
        mode: "flick",
        engagementType: "close_range",
        spawn: {
          pattern: "random_arc",
          yawMinDeg: -36,
          yawMaxDeg: 36,
          pitchMinDeg: 0,
          pitchMaxDeg: 5,
          rangeMinM: 7,
          rangeMaxM: 10,
          mirrorAlternate: true,
        },
        flow: { simultaneousTargets: 1, requireRecenter: false, trialCount: 12, endCondition: "trial_count" },
        scoring: { interaction: "click", targetShape: "sphere", targetRadiusM: 0.26, standStyle: "orb", targetColor: "#e8c15a" },
      }),
    },
    {
      scenarioId: `sf_reversal_${Math.round(nextSens * 1000)}`,
      trials: 6,
      focusCue: "Feel smoothness and recovery when the target flips direction.",
      customDrill: sanitizeDrillSpec({
        id: `sf_reversal_${Math.round(nextSens * 1000)}`,
        label: "Sens Test: Reversal Tracking",
        description: "Direction-reversing strafes checking control vs sluggishness.",
        mode: "tracking",
        engagementType: "medium_range",
        spawn: { pattern: "peek_lane", rangeMinM: 16, rangeMaxM: 16 },
        movement: { type: "strafe_reversal", speedDegPerSec: 13, amplitudeYawDeg: 14, reversalMinSec: 0.55, reversalMaxSec: 1.1 },
        flow: { simultaneousTargets: 1, requireRecenter: true, trialCount: 6, durationSec: 3.5, endCondition: "trial_count" },
        scoring: { interaction: "track_hover", targetShape: "sphere", targetRadiusM: 0.34, standStyle: "orb", targetColor: "#2ee6c8" },
      }),
    },
  ];

  return {
    status: tested.length >= 4 ? "confirm" : tested.length >= 2 ? "refine" : "explore",
    estimatedRoundsRemaining: Math.max(0, 4 - tested.length),
    nextSensitivity: nextSens,
    bracketLow: low,
    bracketHigh: high,
    bestSensitivitySoFar: baseSens,
    bestConfidence: tested.length >= 3 ? "moderate" : "low",
    reasoning:
      tested.length <= 1
        ? `Starting adaptive bracket from ${baseSens} sens using ${overshootAvg > undershootAvg ? "overshoot" : "undershoot"} bias — testing ${nextSens} sens across head-level, wide close-range, and reversal tracking.`
        : `Continuing bracket refinement with ${nextSens} sens to narrow [${low}, ${high}] without sacrificing tracking or close-range reach.`,
    tradeoffs: [
      `Active ${baseSens} sens: overshoot ${Math.round(overshootAvg * 100)}% vs undershoot ${Math.round(undershootAvg * 100)}%.`,
    ],
    model: "deterministic-bracket-fallback",
    playlist: {
      id: `sens_finder_${Date.now()}`,
      title: `Sens Finder Round (${nextSens} sens)`,
      subtitle: "Adaptive multi-dimensional test tailored to bracket your optimal sens",
      source: "deterministic",
      estimatedMinutes: estimatePlaylistMinutes(stages),
      rationale: "Evaluates precision, wide turns, and tracking reversals on the candidate sensitivity.",
      stages,
    },
  };
}

/** Asks the AI Coach to run an intelligent adaptive sensitivity search round. */
export async function planAiSensFinderRound(args: {
  hardware: HardwareConfig;
  activeConfig: SensitivityConfig;
  candidates: SensFinderCandidateSummary[];
  latestSubjective: SubjectiveReport | null;
  goalNote?: string | null;
}): Promise<SensFinderPlan> {
  const systemPrompt = `You are the Adaptive Sensitivity Finder AI inside Valorant Coach's Aim Adaptation Studio.
Your job is to intelligently SEARCH for the player's best sensitivity — NOT a dumb hardcoded A/B test!
You decide:
1. How many rounds remain (estimatedRoundsRemaining: 0..6) based on noise, sample sizes, and how close candidates are.
2. Which EXACT nextSensitivity to test (valorant sens number between 0.05 and 3.0; usually 8%–22% step while exploring, 3%–7% step while refining). Do NOT just re-test an already well-sampled sens unless status is "confirm".
3. Your bracketLow..bracketHigh search range and bestSensitivitySoFar (with honest confidence: low/moderate/high).
4. A custom 2–4 stage Aim Lab playlist using full \`customDrill\` specifications designed specifically to reveal the trade-offs between the candidate sensitivities! You have complete creative freedom over target shapes (sphere, head_torso, capsule, cylinder, box), spawn patterns (random_arc, horizontal_line, vertical_line, grid, ring, peek_lane, cluster, fixed_points), asymmetric angles, varied depths, movements (static, linear_bounce, sinusoidal, strafe_reversal, vertical_bounce, circular, figure8, jitter, peek_retreat), simultaneousTargets (1..12), timed vs trial_count, targetLifetimeMs, and click vs track_hover vs track_hold_click!

Rules:
- Keep coordinates inside the shooting bay: yawMinDeg/yawMaxDeg within [-36, +36], pitchMinDeg/pitchMaxDeg within [0, 14], rangeMinM/rangeMaxM within [6, 34].
- For tracking drills: durationSec is PER TRIAL (keep it 3–6 seconds, trialCount 5–8), NOT 40 seconds!
- For click drills with targetLifetimeMs: keep targetLifetimeMs >= 950ms and missAdvancesTarget: true so players aren't double-penalized.
- Never pretend one overall score decides everything — explicitly list tradeoffs (e.g., better long-range stopping vs slower wide close-range turns).
- Subjective feelings (comfort, confidence, fatigue, familiarity) are on a 1–7 scale (NEVER say /10).
- If fatigue is high (6–7/7), mention that it adds noise and keep the round shorter.
- Account for mousepad width / usable swipe width so you don't suggest an unplayably slow sens.
- Respond with ONLY compact valid JSON matching this shape:
{"status":"explore|refine|confirm|converged","estimatedRoundsRemaining":2,"nextSensitivity":0.26,"bracketLow":0.23,"bracketHigh":0.31,"bestSensitivitySoFar":0.297,"bestConfidence":"low|moderate|high","reasoning":"...","tradeoffs":["..."],"playlistTitle":"...","stages":[{"focusCue":"...","trials":12,"customDrill":{"label":"...","mode":"flick|tracking|switching|micro_adjust","engagementType":"close_range|medium_range|long_range|tactical_peek","spawn":{"pattern":"random_arc|horizontal_line|vertical_line|grid|ring|peek_lane|cluster","yawMinDeg":-20,"yawMaxDeg":20,"pitchMinDeg":0,"pitchMaxDeg":4,"rangeMinM":14,"rangeMaxM":24},"movement":{"type":"static|linear_bounce|sinusoidal|strafe_reversal|peek_retreat|circular|figure8","speedDegPerSec":0,"amplitudeYawDeg":0},"flow":{"simultaneousTargets":1,"requireRecenter":false,"endCondition":"trial_count|timed|both","trialCount":12,"durationSec":30},"scoring":{"interaction":"click|track_hover|track_hold_click","targetShape":"sphere|head_torso|capsule|cylinder|box","targetRadiusM":0.26,"targetColor":"#ff4655","standStyle":"auto|pedestal|orb|none","missAdvancesTarget":true}}}]}`;

  const userPrompt = JSON.stringify({
    goalNote: args.goalNote || "Find the sensitivity with the best balance of long-range precision, braking, close-range speed, and tracking.",
    hardware: args.hardware,
    activeSensitivity: {
      valorantSensitivity: args.activeConfig.valorantSensitivity,
      edpi: args.activeConfig.derived.edpi,
      cmPer360: args.activeConfig.derived.cmPer360,
    },
    testedCandidates: args.candidates.map((c) => ({
      sens: c.valorantSensitivity,
      edpi: c.edpi,
      cmPer360: c.cmPer360,
      totalTrials: c.totalTrials,
      cells: c.cells.map((cell) => ({
        scenarioId: cell.scenarioId,
        mode: cell.mode,
        range: cell.distanceBand,
        trials: cell.trialCount,
        hitRate: cell.hitRate,
        overshootRate: cell.overshootRate,
        undershootRate: cell.undershootRate,
        medianFlickDurationMs: cell.medianFlickDurationMs,
        flickDurationCv: cell.flickDurationCv,
        medianPathEfficiency: cell.medianPathEfficiency,
        medianStoppingSpeedDegPerSec: cell.medianStoppingSpeedDegPerSec,
        meanCorrections: cell.meanMicroCorrections,
        trackingOnTarget: cell.meanTrackingTimeOnTarget,
        trackingErrorDeg: cell.meanTrackingErrorDeg,
      })),
    })),
    latestSubjective_1to7: args.latestSubjective
      ? {
          comfort: args.latestSubjective.comfort,
          confidence: args.latestSubjective.confidence,
          fatigue: args.latestSubjective.fatigue,
          familiarity: args.latestSubjective.familiarity,
          notes: args.latestSubjective.notes,
        }
      : null,
  });

  try {
    const { text, model } = await generateCoachText({
      system: systemPrompt,
      user: userPrompt,
      jsonOnly: true,
      preferFast: true,
      maxOutputTokens: 1400,
      timeoutMs: 9000,
      accept: (candidate) => {
        try {
          const parsed = JSON.parse(extractJson(candidate)) as Record<string, unknown>;
          return (
            typeof parsed.nextSensitivity === "number" &&
            Array.isArray(parsed.stages) &&
            parsed.stages.length > 0
          );
        } catch {
          return false;
        }
      },
    });

    const parsed = JSON.parse(extractJson(text)) as Record<string, unknown>;
    const nextSens = clampSens(Number(parsed.nextSensitivity));
    const bestSens = clampSens(Number(parsed.bestSensitivitySoFar ?? args.activeConfig.valorantSensitivity));
    const low = clampSens(Number(parsed.bracketLow ?? Math.min(nextSens, bestSens) * 0.92));
    const high = clampSens(Number(parsed.bracketHigh ?? Math.max(nextSens, bestSens) * 1.08));

    const rawStages = Array.isArray(parsed.stages) ? parsed.stages : [];
    const stages: PlaylistStage[] = [];
    for (let i = 0; i < rawStages.length && i < 5; i += 1) {
      const st = rawStages[i] as { focusCue?: unknown; trials?: unknown; customDrill?: unknown };
      if (!st?.customDrill || typeof st.customDrill !== "object") continue;
      const drill: DrillSpec = sanitizeDrillSpec(
        st.customDrill as PartialDrillInput,
        `sf_ai_${Math.round(nextSens * 1000)}_${i}`,
      );
      const trials =
        typeof st.trials === "number" && Number.isFinite(st.trials)
          ? Math.max(4, Math.min(80, Math.round(st.trials)))
          : drill.flow.trialCount;
      drill.flow.trialCount = trials;
      stages.push({
        scenarioId: drill.id,
        trials,
        focusCue:
          typeof st.focusCue === "string" && st.focusCue.trim()
            ? st.focusCue.trim().slice(0, 160)
            : "Notice stopping precision and hand tension at this sensitivity.",
        customDrill: drill,
      });
    }

    if (!stages.length) {
      return buildDeterministicSensRound({
        activeConfig: args.activeConfig,
        candidates: args.candidates,
      });
    }

    const status = ["explore", "refine", "confirm", "converged"].includes(String(parsed.status))
      ? (parsed.status as SensFinderPlan["status"])
      : "explore";
    const conf = ["low", "moderate", "high"].includes(String(parsed.bestConfidence))
      ? (parsed.bestConfidence as SensFinderPlan["bestConfidence"])
      : "low";

    return {
      status,
      estimatedRoundsRemaining: Math.max(0, Math.min(6, Math.round(Number(parsed.estimatedRoundsRemaining ?? 2)))),
      nextSensitivity: nextSens,
      bracketLow: Math.min(low, high),
      bracketHigh: Math.max(low, high),
      bestSensitivitySoFar: bestSens,
      bestConfidence: conf,
      reasoning:
        typeof parsed.reasoning === "string" && parsed.reasoning.trim()
          ? parsed.reasoning.trim()
          : `Testing ${nextSens} sens based on current multi-dimensional performance trade-offs.`,
      tradeoffs: Array.isArray(parsed.tradeoffs)
        ? parsed.tradeoffs.filter((t): t is string => typeof t === "string" && Boolean(t.trim())).slice(0, 5)
        : [],
      model,
      playlist: {
        id: `ai_sf_${Date.now()}`,
        title:
          typeof parsed.playlistTitle === "string" && parsed.playlistTitle.trim()
            ? parsed.playlistTitle.trim().slice(0, 72)
            : `AI Sens Test (${nextSens} sens)`,
        subtitle: `AI-designed round evaluating ${nextSens} sens across targeted drills`,
        source: "ai_coach",
        estimatedMinutes: estimatePlaylistMinutes(stages),
        rationale:
          typeof parsed.reasoning === "string" ? parsed.reasoning.trim().slice(0, 260) : "",
        stages,
      },
    };
  } catch {
    return buildDeterministicSensRound({
      activeConfig: args.activeConfig,
      candidates: args.candidates,
    });
  }
}
