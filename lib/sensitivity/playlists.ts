import {
  CUSTOM_DRILL_TEMPLATES,
  sanitizeDrillSpec,
  type DrillSpec,
  type PartialDrillInput,
} from "./drill-engine";
import { getLabScenario, LAB_SCENARIOS, type LabScenarioSpec } from "./lab";
import type { ScenarioCellSummary } from "./types";

export interface PlaylistStage {
  scenarioId: string;
  trials: number;
  focusCue: string;
  /** Optional full custom drill specification — lets AI & users run arbitrary mechanics. */
  customDrill?: DrillSpec;
}

export interface AimPlaylist {
  id: string;
  title: string;
  subtitle: string;
  source: "curated" | "deterministic" | "ai_coach";
  estimatedMinutes: number;
  rationale: string;
  stages: PlaylistStage[];
}

export function estimatePlaylistMinutes(stages: PlaylistStage[]): number {
  let seconds = 0;
  for (const stage of stages) {
    const drill = stage.customDrill;
    if (drill) {
      if (drill.flow.endCondition === "timed") {
        seconds += drill.flow.durationSec + 4;
      } else if (drill.scoring.interaction !== "click" || drill.mode === "tracking") {
        seconds += stage.trials * (drill.flow.durationSec + 3.5);
      } else {
        seconds += stage.trials * (drill.flow.requireRecenter ? 3.5 : 2.1);
      }
      continue;
    }
    const spec = getLabScenario(stage.scenarioId);
    if (!spec) continue;
    if (spec.timedDurationSec) {
      seconds += spec.timedDurationSec + 4;
    } else if (spec.mode === "tracking") {
      seconds += stage.trials * (spec.trackingDurationMs / 1000 + 3.5);
    } else {
      seconds += stage.trials * 3.5;
    }
  }
  return Math.max(1, Math.round(seconds / 60));
}

/**
 * Optimal ~5–6 minute Full Aim Diagnostic sampling every core dimension:
 * every flick/micro/switch cell clears the >=10 trial evidence gate while staying
 * short enough to avoid excessive forearm fatigue before tracking stages.
 */
export const FULL_DIAGNOSTIC_PLAYLIST: AimPlaylist = {
  id: "diagnostic_full_v1",
  title: "Full Aim Diagnostic (~5 min)",
  subtitle: "Balanced 8-stage baseline across speed, accuracy, braking, switching & tracking",
  source: "curated",
  estimatedMinutes: 5,
  rationale:
    "Hits 10–14 trials per click cell plus 12 timed tracking runs — the sweet spot for reliable speed/accuracy/consistency evidence without inducing fatigue drift.",
  stages: [
    {
      scenarioId: "micro_precision_long_v1",
      trials: 12,
      focusCue: "Relax your hand and make clean small stops without tensing.",
    },
    {
      scenarioId: "flick_medium_v1",
      trials: 14,
      focusCue: "Play at your natural ranked speed — let braking and overshoot show honestly.",
    },
    {
      scenarioId: "flick_close_wide_v1",
      trials: 12,
      focusCue: "Commit to wide turns and notice pad-space comfort.",
    },
    {
      scenarioId: "flick_long_v1",
      trials: 12,
      focusCue: "Decelerate cleanly before clicking on distant 35m targets.",
    },
    {
      scenarioId: "switching_med_v1",
      trials: 12,
      focusCue: "Transition briskly, then settle calmly without double-flicking.",
    },
    {
      scenarioId: "tactical_peek_long_v1",
      trials: 10,
      focusCue: "Micro-correct smoothly as if swinging back onto an angle.",
    },
    {
      scenarioId: "tracking_smooth_med_v1",
      trials: 6,
      focusCue: "Match target speed steadily instead of jerky micro-flicks.",
    },
    {
      scenarioId: "tracking_reversal_med_v1",
      trials: 6,
      focusCue: "Stay calm when the target reverses and re-acquire smoothly.",
    },
  ],
};

export const QUICK_CHECK_PLAYLIST: AimPlaylist = {
  id: "quick_check_v1",
  title: "Quick Warmup & Check (~3 min)",
  subtitle: "Short 4-stage check for daily familiarity & retention pings",
  source: "curated",
  estimatedMinutes: 3,
  rationale: "Fast check when you already have a full baseline and want a quick retention or warmup read.",
  stages: [
    { scenarioId: "micro_precision_long_v1", trials: 10, focusCue: "Relaxed micro-adjustments." },
    { scenarioId: "flick_medium_v1", trials: 12, focusCue: "Natural speed — clean stop." },
    { scenarioId: "tracking_smooth_med_v1", trials: 4, focusCue: "Smooth velocity match." },
    { scenarioId: "tracking_reversal_med_v1", trials: 4, focusCue: "Calm direction flips." },
  ],
};

export const CURATED_PLAYLISTS: AimPlaylist[] = [
  FULL_DIAGNOSTIC_PLAYLIST,
  {
    id: "custom_engine_showcase_v1",
    title: "Dynamic Range Showcase",
    subtitle: "Bot peek lanes, clock-face ring switching, elevated reflex & figure-8 tracking",
    source: "curated",
    estimatedMinutes: 3,
    rationale: "Demonstrates the free-form drill engine — head+torso silhouettes, multi-target rings, disappearing targets, and hold-to-track 3D curves.",
    stages: CUSTOM_DRILL_TEMPLATES.map((drill) => ({
      scenarioId: drill.id,
      trials: drill.flow.trialCount,
      focusCue: drill.description,
      customDrill: drill,
    })),
  },
  {
    id: "arcade_variety_v1",
    title: "Gridshot, Head-Level & 30s Blitz",
    subtitle: "Fast, varied Valorant warmup — no repetitive center-orb clicks",
    source: "curated",
    estimatedMinutes: 3,
    rationale: "Combines 3×3 Gridshot, eye-level horizontal placement, and a 30-second flick blitz for speed + stopping rhythm.",
    stages: [
      { scenarioId: "gridshot_3x3_v1", trials: 25, focusCue: "Hit 3 targets rapidly in crisp straight lines." },
      { scenarioId: "head_level_flick_v1", trials: 16, focusCue: "Keep your crosshair locked flat at head level." },
      { scenarioId: "timed_frenzy_30s_v1", trials: 30, focusCue: "30s blitz — stay accurate while moving quickly." },
    ],
  },
  QUICK_CHECK_PLAYLIST,
  {
    id: "braking_control_v1",
    title: "Braking & Overshoot Control",
    subtitle: "Target late deceleration and extra micro-corrections",
    source: "curated",
    estimatedMinutes: 5,
    rationale: "Pairs medium flicks, long-range stops, and target switching to isolate braking technique before touching sensitivity.",
    stages: [
      { scenarioId: "flick_medium_v1", trials: 20, focusCue: "Land once near target center and stop cleanly." },
      { scenarioId: "flick_long_v1", trials: 20, focusCue: "Brake early on distant 35m targets." },
      { scenarioId: "switching_med_v1", trials: 16, focusCue: "Transition briskly, then settle calmly." },
    ],
  },
  {
    id: "micro_precision_v1",
    title: "Long-Range Precision & Peek Holds",
    subtitle: "Sharpen tight crosshair micro-adjustments",
    source: "curated",
    estimatedMinutes: 4,
    rationale: "Focuses on small angular corrections at long range where hesitation and tension show up first.",
    stages: [
      { scenarioId: "micro_precision_long_v1", trials: 20, focusCue: "Minimal tension — fingertip/wrist micro-glide." },
      { scenarioId: "tactical_peek_long_v1", trials: 20, focusCue: "Simulate snapping back onto an off-angle hold." },
    ],
  },
  {
    id: "tracking_agility_v1",
    title: "Tracking & Reversal Agility",
    subtitle: "Smoothness, lag reduction & close-range swipe comfort",
    source: "curated",
    estimatedMinutes: 4,
    rationale: "Checks whether tracking feels confident and smooth without feeling sluggish or jittery.",
    stages: [
      { scenarioId: "tracking_smooth_med_v1", trials: 8, focusCue: "Keep cursor glued smoothly with steady velocity." },
      { scenarioId: "tracking_reversal_med_v1", trials: 8, focusCue: "React smoothly on direction flips — avoid panic flicks." },
      { scenarioId: "flick_close_wide_v1", trials: 16, focusCue: "Verify close-range turning feels comfortable." },
    ],
  },
];

/**
 * Deterministically builds a targeted corrective playlist from measured
 * multi-dimensional weaknesses — never collapsing metrics to one score.
 */
export function buildAdaptivePlaylistFromSummaries(
  summaries: ScenarioCellSummary[],
): AimPlaylist | null {
  if (!summaries.length) return null;

  const stages: PlaylistStage[] = [];
  const reasons: string[] = [];

  const flickCells = summaries.filter((s) => s.mode !== "tracking");
  const trackingCells = summaries.filter((s) => s.mode === "tracking");

  const highOvershoot = flickCells.some((s) => (s.overshootRate ?? 0) >= 0.35);
  const highUndershoot = flickCells.some((s) => (s.undershootRate ?? 0) >= 0.35);
  const lowLongHit = flickCells.some((s) => s.distanceBand === "long" && s.hitRate < 0.65);
  const lowCloseHit = flickCells.some((s) => s.distanceBand === "close" && s.hitRate < 0.65);
  const lowTracking = trackingCells.some(
    (s) => s.meanTrackingTimeOnTarget !== null && s.meanTrackingTimeOnTarget < 0.55,
  );

  if (highOvershoot) {
    reasons.push("elevated overshoot rate (focus on braking/stopping precision)");
    stages.push({
      scenarioId: "flick_medium_v1",
      trials: 18,
      focusCue: "Decelerate into the target instead of snapping past it.",
    });
    stages.push({
      scenarioId: "flick_long_v1",
      trials: 16,
      focusCue: "Verify smooth stopping precision at 35m before adjusting sens.",
    });
  }
  if (highUndershoot) {
    reasons.push("frequent undershooting (build confident primary flicks)");
    stages.push({
      scenarioId: "switching_med_v1",
      trials: 16,
      focusCue: "Commit cleanly to the first stroke without hesitating halfway.",
    });
  }
  if (lowLongHit) {
    reasons.push("lower long-range precision");
    stages.push({
      scenarioId: "micro_precision_long_v1",
      trials: 18,
      focusCue: "Use relaxed micro-adjustments on the head-scale 35m target.",
    });
    stages.push({
      scenarioId: "tactical_peek_long_v1",
      trials: 16,
      focusCue: "Keep crosshair level and settle cleanly before firing.",
    });
  }
  if (lowCloseHit) {
    reasons.push("lower close-range wide-flick accuracy");
    stages.push({
      scenarioId: "flick_close_wide_v1",
      trials: 16,
      focusCue: "Notice whether you run out of usable pad space on wide turns.",
    });
  }
  if (lowTracking) {
    reasons.push("low time-on-target in tracking");
    stages.push({
      scenarioId: "tracking_smooth_med_v1",
      trials: 8,
      focusCue: "Match target speed steadily without over-correcting.",
    });
    stages.push({
      scenarioId: "tracking_reversal_med_v1",
      trials: 8,
      focusCue: "Stay relaxed on direction flips and re-acquire cleanly.",
    });
  }

  const uniqueStages: PlaylistStage[] = [];
  const seen = new Set<string>();
  for (const s of stages) {
    if (!seen.has(s.scenarioId) && getLabScenario(s.scenarioId)) {
      seen.add(s.scenarioId);
      uniqueStages.push(s);
    }
  }

  if (!uniqueStages.length) {
    return {
      ...QUICK_CHECK_PLAYLIST,
      id: "adaptive_refresh_v1",
      title: "Balanced Maintenance Playlist",
      source: "deterministic",
      rationale:
        "No severe dimension spike detected yet — run this matched refresh to gather stronger cross-session evidence.",
    };
  }

  return {
    id: `adaptive_${Date.now()}`,
    title: "Your Targeted Fix Playlist",
    subtitle: "Generated directly from the weakest dimensions in your recorded trials",
    source: "deterministic",
    estimatedMinutes: estimatePlaylistMinutes(uniqueStages),
    rationale: `Targets ${reasons.join(", ")}.`,
    stages: uniqueStages.slice(0, 6),
  };
}

/**
 * Validates an AI-generated playlist — accepts BOTH calibrated built-in scenarios
 * AND completely custom free-form `DrillSpec` stages invented by the AI Coach!
 */
export function sanitizeAiPlaylist(raw: unknown): AimPlaylist | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as {
    title?: unknown;
    rationale?: unknown;
    stages?: unknown;
  };
  const validScenarioIds = new Set<string>(LAB_SCENARIOS.map((s: LabScenarioSpec) => s.id));
  if (!Array.isArray(obj.stages) || !obj.stages.length) return null;

  const stages: PlaylistStage[] = [];
  for (let i = 0; i < obj.stages.length; i += 1) {
    const item = obj.stages[i];
    if (!item || typeof item !== "object") continue;
    const st = item as {
      scenarioId?: unknown;
      trials?: unknown;
      focusCue?: unknown;
      customDrill?: unknown;
    };

    const focusCue =
      typeof st.focusCue === "string" && st.focusCue.trim()
        ? st.focusCue.trim().slice(0, 160)
        : "Focus on clean, relaxed control.";

    if (st.customDrill && typeof st.customDrill === "object") {
      const drillInput = st.customDrill as PartialDrillInput;
      const drill = sanitizeDrillSpec(drillInput, `ai_drill_${Date.now()}_${i}`);
      const rawTrials =
        typeof st.trials === "number" && Number.isFinite(st.trials)
          ? Math.round(st.trials)
          : drill.flow.trialCount;
      const trials = Math.max(4, Math.min(120, rawTrials));
      drill.flow.trialCount = trials;
      stages.push({
        scenarioId: drill.id,
        trials,
        focusCue,
        customDrill: drill,
      });
      continue;
    }

    if (typeof st.scenarioId === "string" && validScenarioIds.has(st.scenarioId)) {
      const rawTrials = typeof st.trials === "number" && Number.isFinite(st.trials) ? Math.round(st.trials) : 12;
      const trials = Math.max(6, Math.min(30, rawTrials));
      stages.push({ scenarioId: st.scenarioId, trials, focusCue });
    }
  }
  if (!stages.length) return null;

  const title =
    typeof obj.title === "string" && obj.title.trim()
      ? obj.title.trim().slice(0, 80)
      : "AI Custom Aim Playlist";
  const rationale =
    typeof obj.rationale === "string" && obj.rationale.trim()
      ? obj.rationale.trim().slice(0, 280)
      : "Custom drills generated by AI Coach from your telemetry and self-report.";

  return {
    id: `ai_${Date.now()}`,
    title,
    subtitle: "Custom drills invented by AI Coach for your latest diagnosis",
    source: "ai_coach",
    estimatedMinutes: estimatePlaylistMinutes(stages),
    rationale,
    stages: stages.slice(0, 6),
  };
}
