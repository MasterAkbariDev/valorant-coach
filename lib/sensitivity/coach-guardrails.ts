import { LAB_SCENARIOS } from "./lab";
import { sanitizeAiPlaylist, type AimPlaylist } from "./playlists";
import type { CandidateComparisonInput, EvidenceGateResult } from "./recommendations";
import type {
  AdaptationState,
  AiObservation,
  ConfidenceLevel,
  ExperimentProtocol,
  NextExperimentProposal,
  PlayerProfile,
  Recommendation,
  RecommendationOutcome,
  ScenarioCellSummary,
  SensitivityConfig,
  SubjectiveObjectiveTension,
  SubjectiveReport,
} from "./types";

export const AIM_COACH_PROMPT_VERSION = "aim-adaptation-coach-v1";

const OUTCOMES = new Set<RecommendationOutcome>(["TRAIN", "TUNE", "ADAPT", "HOLD"]);
const CONFIDENCE_RANK: Record<ConfidenceLevel, number> = {
  low: 0,
  moderate: 1,
  high: 2,
};
const PROTOCOLS = new Set<ExperimentProtocol>([
  "baseline",
  "controlled_comparison",
  "adaptation_tracking",
  "retention_check",
  "validation",
]);

export interface CoachActionItem {
  type: "technique_drill" | "sensitivity_step" | "adaptation_exposure" | "rest_hold";
  instruction: string;
}

export interface StudioCoachOutput {
  outcome: RecommendationOutcome;
  confidence: ConfidenceLevel;
  summary: string;
  rationale: string;
  rejectedAlternatives: Array<{ outcome: RecommendationOutcome; reason: string }>;
  subjectiveObjectiveTensions: Array<{
    dimension: SubjectiveObjectiveTension["dimension"];
    description: string;
    implication: string;
  }>;
  evidenceRefs: string[];
  uncertaintyFactors: string[];
  targetedQuestions: string[];
  hypotheses: string[];
  nextExperiment: NextExperimentProposal | null;
  actionItems: CoachActionItem[];
  recommendedPlaylist: AimPlaylist | null;
  guardrailNotes: string[];
}

export interface StudioCoachBrief {
  profile: {
    displayLabel: string;
    hardware: PlayerProfile["hardware"];
    activeSensitivity: SensitivityConfig | null;
  };
  sessionCount: number;
  summaries: ScenarioCellSummary[];
  adaptation: AdaptationState;
  evidenceGates: EvidenceGateResult;
  comparison: CandidateComparisonInput | null;
  latestSubjective: SubjectiveReport | null;
  detectedTensions: SubjectiveObjectiveTension[];
  priorObservations: Array<{
    createdAt: number;
    summary: string;
    hypotheses: string[];
  }>;
  priorRecommendations: Array<{
    createdAt: number;
    outcome: RecommendationOutcome;
    confidence: ConfidenceLevel;
    summary: string;
  }>;
  allowedEvidenceRefs: string[];
}

export function buildAllowedEvidenceRefs(args: {
  sessionIds: string[];
  summaries: ScenarioCellSummary[];
  activeSensitivityConfigId: string | null;
  candidateConfigId: string | null;
}): string[] {
  const refs = new Set<string>();
  for (const id of args.sessionIds) refs.add(`session:${id}`);
  for (const s of args.summaries) {
    refs.add(`cell:${s.scenarioId}:${s.mode}:${s.engagementType}:${s.distanceBand}:${s.movementAmplitudeBand}`);
  }
  if (args.activeSensitivityConfigId) refs.add(`config:${args.activeSensitivityConfigId}`);
  if (args.candidateConfigId) refs.add(`config:${args.candidateConfigId}`);
  refs.add("gate:evidence_gates");
  return Array.from(refs);
}

export function aimCoachSystemPrompt(): string {
  return `You are the Aim Adaptation Studio coach inside Valorant Coach.

Your central question is:
"Should the player change their sensitivity, improve their technique, or give themselves more time to adapt?"

Outcomes (strictly evidence-gated — you MUST choose only from evidenceGates.allowedOutcomes):
- TRAIN: Keep current sensitivity and target technique (braking, stopping, hesitation, pathing).
- TUNE: Consider a small sensitivity change ONLY when evidenceGates.allowedOutcomes includes TUNE.
- ADAPT: Hold a promising sensitivity and run structured exposures while familiarity/adaptation progresses.
- HOLD: Preserve current configuration because evidence is insufficient, noisy, or confounded.

Hard rules:
1. NEVER invent measurements. Every number you cite must appear in the input brief.
2. NEVER override evidenceGates.allowedOutcomes or exceed evidenceGates.confidenceCeiling.
3. NEVER diagnose psychological conditions or claim mental traits from telemetry.
4. NEVER collapse multi-dimensional metrics into a single overall aim score. Preserve trade-offs explicitly.
5. NEVER label descriptive performanceDrift as fatigue unless interpretationStatus is "fatigue_corroborated".
6. Distinguish comfort, confidence, fatigue, and familiarity as separate self-reported feelings on a **1–7 scale (NEVER say /10!)**.
7. Only cite evidenceRefs present verbatim in allowedEvidenceRefs.
8. Always populate uncertaintyFactors, rejectedAlternatives, and propose the single next most informative experiment.
9. Design recommendedPlaylist with 2-5 stages to directly address what you found. You LEAD the 3D lab engine — you can EITHER reference a built-in scenarioId (${LAB_SCENARIOS.map((s) => s.id).join(", ")}) OR invent completely brand-new free-form drills using \`customDrill\`!
   With \`customDrill\`, you have full creative freedom over:
   - mode: "flick" | "tracking" | "switching" | "micro_adjust"
   - engagementType: "close_range" | "medium_range" | "long_range" | "tactical_peek"
   - spawn.pattern: "random_arc" | "horizontal_line" | "vertical_line" | "grid" | "ring" | "peek_lane" | "cluster" | "fixed_points"
   - spawn offsets: yawMinDeg/yawMaxDeg (keep within -36..+36 to stay inside the shooting bay walls; asymmetric allowed!), pitchMinDeg/pitchMaxDeg (0..14, e.g. 0..0 for head level, 4..12 for high-ground), rangeMinM/rangeMaxM (6..34m inside backstop), mirrorAlternate, minSeparationDeg
   - gridCols/gridRows/gridSpacingYawDeg/gridSpacingPitchDeg (for any NxM grid), ringRadiusDeg/ringCount (radial drills), points ([{yawDeg, pitchDeg, rangeM?, radiusM?}])
   - movement.type: "static" | "linear_bounce" | "sinusoidal" | "strafe_reversal" | "vertical_bounce" | "circular" | "figure8" | "jitter" | "peek_retreat", speedDegPerSec (0..60), amplitudeYawDeg, amplitudePitchDeg, reversalMinSec/reversalMaxSec, pauseChance (0..0.6 stop-and-shoot!)
   - flow: simultaneousTargets (1..12), requireRecenter (true/false), respawnDelayMs, targetLifetimeMs (null or 950..12000ms disappearing reflex targets — set missAdvancesTarget:true when using targetLifetimeMs!), endCondition ("trial_count" | "timed" | "both"), trialCount, durationSec (for tracking, durationSec is PER TRIAL so use 3..6s!)
   - scoring: interaction ("click" | "track_hover" | "track_hold_click"), targetHealth (1..5), missAdvancesTarget, targetShape ("sphere" | "head_torso" | "capsule" | "cylinder" | "box"), targetRadiusM (0.08..1.2), targetColor ("#hex"), standStyle ("auto" | "pedestal" | "orb" | "none"), shrinkOnHit
   Prefer inventing genuinely custom \`customDrill\` stages tailored to the player's exact weaknesses (e.g., asymmetric bias, stop-and-shoot head_torso peeks, expiring reflex targets, moving click-timing, figure-8 hold-to-track, custom multi-target clusters, varied depths) whenever that diagnoses or trains them better than a canned scenario. Give each stage a clear practical focusCue.
10. Respond with valid JSON only matching the requested schema.`;
}

export const aimCoachResponseSchema = {
  type: "object",
  properties: {
    outcome: { type: "string", enum: ["TRAIN", "TUNE", "ADAPT", "HOLD"] },
    confidence: { type: "string", enum: ["low", "moderate", "high"] },
    summary: { type: "string" },
    rationale: { type: "string" },
    hypotheses: { type: "array", items: { type: "string" } },
    rejectedAlternatives: {
      type: "array",
      items: {
        type: "object",
        properties: {
          outcome: { type: "string", enum: ["TRAIN", "TUNE", "ADAPT", "HOLD"] },
          reason: { type: "string" },
        },
        required: ["outcome", "reason"],
      },
    },
    subjectiveObjectiveTensions: {
      type: "array",
      items: {
        type: "object",
        properties: {
          dimension: { type: "string", enum: ["comfort", "confidence", "fatigue", "familiarity"] },
          description: { type: "string" },
          implication: { type: "string" },
        },
        required: ["dimension", "description", "implication"],
      },
    },
    evidenceRefs: { type: "array", items: { type: "string" } },
    uncertaintyFactors: { type: "array", items: { type: "string" } },
    targetedQuestions: { type: "array", items: { type: "string" } },
    nextExperiment: {
      type: "object",
      properties: {
        protocol: {
          type: "string",
          enum: [
            "baseline",
            "controlled_comparison",
            "adaptation_tracking",
            "retention_check",
            "validation",
          ],
        },
        focus: { type: "string" },
        expectedInformationGain: { type: "string" },
      },
      required: ["protocol", "focus", "expectedInformationGain"],
    },
    actionItems: {
      type: "array",
      items: {
        type: "object",
        properties: {
          type: {
            type: "string",
            enum: ["technique_drill", "sensitivity_step", "adaptation_exposure", "rest_hold"],
          },
          instruction: { type: "string" },
        },
        required: ["type", "instruction"],
      },
    },
    recommendedPlaylist: {
      type: "object",
      properties: {
        title: { type: "string" },
        rationale: { type: "string" },
        stages: {
          type: "array",
          items: {
            type: "object",
            properties: {
              scenarioId: { type: "string" },
              trials: { type: "number" },
              focusCue: { type: "string" },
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
                      minSeparationDeg: { type: "number" },
                      gridCols: { type: "number" },
                      gridRows: { type: "number" },
                      gridSpacingYawDeg: { type: "number" },
                      gridSpacingPitchDeg: { type: "number" },
                      ringRadiusDeg: { type: "number" },
                      ringCount: { type: "number" },
                      mirrorAlternate: { type: "boolean" },
                      points: {
                        type: "array",
                        items: {
                          type: "object",
                          properties: {
                            yawDeg: { type: "number" },
                            pitchDeg: { type: "number" },
                            rangeM: { type: "number" },
                            radiusM: { type: "number" },
                          },
                          required: ["yawDeg", "pitchDeg"],
                        },
                      },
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
                      reversalMinSec: { type: "number" },
                      reversalMaxSec: { type: "number" },
                      pauseChance: { type: "number" },
                    },
                  },
                  flow: {
                    type: "object",
                    properties: {
                      simultaneousTargets: { type: "number" },
                      requireRecenter: { type: "boolean" },
                      respawnDelayMs: { type: "number" },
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
                      targetHealth: { type: "number" },
                      missAdvancesTarget: { type: "boolean" },
                      targetShape: {
                        type: "string",
                        enum: ["sphere", "head_torso", "capsule", "cylinder", "box"],
                      },
                      targetRadiusM: { type: "number" },
                      targetColor: { type: "string" },
                      standStyle: { type: "string", enum: ["auto", "pedestal", "orb", "none"] },
                      shrinkOnHit: { type: "boolean" },
                    },
                  },
                },
                required: ["label", "mode"],
              },
            },
            required: ["focusCue"],
          },
        },
      },
      required: ["title", "rationale", "stages"],
    },
  },
  required: [
    "outcome",
    "confidence",
    "summary",
    "rationale",
    "rejectedAlternatives",
    "evidenceRefs",
    "uncertaintyFactors",
    "nextExperiment",
  ],
};

function extractJsonObject(raw: string): string {
  const cleaned = raw.replace(/^```json\s*/i, "").replace(/```$/i, "").trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start >= 0 && end > start) return cleaned.slice(start, end + 1);
  return cleaned;
}

/**
 * Deterministic server-side guardrail verifier.
 * Prevents the LLM from forcing disallowed outcomes, exceeding the confidence ceiling,
 * or citing fabricated evidence references.
 */
export function verifyAndNormalizeCoachResponse(
  rawText: string,
  brief: StudioCoachBrief,
): StudioCoachOutput {
  const parsed = JSON.parse(extractJsonObject(rawText)) as Record<string, unknown>;
  const guardrailNotes: string[] = [];

  const summary = typeof parsed.summary === "string" ? parsed.summary.trim() : "";
  const rationale = typeof parsed.rationale === "string" ? parsed.rationale.trim() : "";
  if (!summary || !rationale) {
    throw new Error("Coach response is missing required summary or rationale.");
  }

  let outcome = parsed.outcome as RecommendationOutcome;
  if (!OUTCOMES.has(outcome)) {
    throw new Error(`Invalid coach outcome: ${String(parsed.outcome)}`);
  }
  if (!brief.evidenceGates.allowedOutcomes.includes(outcome)) {
    guardrailNotes.push(
      `Guardrail downgraded disallowed outcome '${outcome}' to 'HOLD' because evidence gates allow only [${brief.evidenceGates.allowedOutcomes.join(", ")}].`,
    );
    outcome = "HOLD";
  }

  let confidence = (parsed.confidence as ConfidenceLevel) ?? "low";
  if (!(confidence in CONFIDENCE_RANK)) {
    confidence = "low";
  }
  if (CONFIDENCE_RANK[confidence] > CONFIDENCE_RANK[brief.evidenceGates.confidenceCeiling]) {
    guardrailNotes.push(
      `Guardrail capped confidence from '${confidence}' to '${brief.evidenceGates.confidenceCeiling}'.`,
    );
    confidence = brief.evidenceGates.confidenceCeiling;
  }

  const allowedRefs = new Set(brief.allowedEvidenceRefs);
  const rawRefs = Array.isArray(parsed.evidenceRefs)
    ? parsed.evidenceRefs.filter((r): r is string => typeof r === "string")
    : [];
  const verifiedRefs = [...new Set(rawRefs.filter((r) => allowedRefs.has(r)))];
  const droppedCount = rawRefs.length - verifiedRefs.length;
  if (droppedCount > 0) {
    guardrailNotes.push(
      `Guardrail removed ${droppedCount} unverified evidenceRef(s) not present in the input brief.`,
    );
  }
  if (!verifiedRefs.length) {
    verifiedRefs.push("gate:evidence_gates");
  }

  const rawUncertainty = Array.isArray(parsed.uncertaintyFactors)
    ? parsed.uncertaintyFactors.filter((u): u is string => typeof u === "string" && Boolean(u.trim()))
    : [];
  const uncertaintyFactors = rawUncertainty.length
    ? rawUncertainty.slice(0, 8)
    : brief.evidenceGates.blockingReasons.length
      ? brief.evidenceGates.blockingReasons.slice(0, 6)
      : ["Thresholds are experimental defaults pending larger calibration samples."];

  const rejectedAlternatives = Array.isArray(parsed.rejectedAlternatives)
    ? parsed.rejectedAlternatives
        .filter(
          (item): item is { outcome: RecommendationOutcome; reason: string } =>
            Boolean(item) &&
            typeof item === "object" &&
            OUTCOMES.has((item as { outcome: RecommendationOutcome }).outcome) &&
            typeof (item as { reason: string }).reason === "string" &&
            Boolean((item as { reason: string }).reason.trim()),
        )
        .slice(0, 4)
    : [];

  const tensions = Array.isArray(parsed.subjectiveObjectiveTensions)
    ? parsed.subjectiveObjectiveTensions
        .filter(
          (item): item is StudioCoachOutput["subjectiveObjectiveTensions"][number] =>
            Boolean(item) &&
            typeof item === "object" &&
            ["comfort", "confidence", "fatigue", "familiarity"].includes(
              String((item as { dimension?: string }).dimension),
            ) &&
            typeof (item as { description?: string }).description === "string" &&
            typeof (item as { implication?: string }).implication === "string",
        )
        .slice(0, 5)
    : brief.detectedTensions;

  const targetedQuestions = Array.isArray(parsed.targetedQuestions)
    ? parsed.targetedQuestions
        .filter((q): q is string => typeof q === "string" && Boolean(q.trim()))
        .slice(0, 3)
    : [];

  const hypotheses = Array.isArray(parsed.hypotheses)
    ? parsed.hypotheses
        .filter((h): h is string => typeof h === "string" && Boolean(h.trim()))
        .slice(0, 4)
    : [];

  let nextExperiment: NextExperimentProposal | null = null;
  if (parsed.nextExperiment && typeof parsed.nextExperiment === "object") {
    const ne = parsed.nextExperiment as Partial<NextExperimentProposal>;
    if (
      ne.protocol &&
      PROTOCOLS.has(ne.protocol) &&
      typeof ne.focus === "string" &&
      ne.focus.trim() &&
      typeof ne.expectedInformationGain === "string" &&
      ne.expectedInformationGain.trim()
    ) {
      nextExperiment = {
        protocol: ne.protocol,
        focus: ne.focus.trim(),
        expectedInformationGain: ne.expectedInformationGain.trim(),
      };
    }
  }

  const allowedActionTypes = new Set([
    "technique_drill",
    "sensitivity_step",
    "adaptation_exposure",
    "rest_hold",
  ]);
  const actionItems = Array.isArray(parsed.actionItems)
    ? parsed.actionItems
        .filter(
          (item): item is CoachActionItem =>
            Boolean(item) &&
            typeof item === "object" &&
            allowedActionTypes.has(String((item as { type?: string }).type)) &&
            typeof (item as { instruction?: string }).instruction === "string" &&
            Boolean((item as { instruction?: string }).instruction?.trim()),
        )
        .slice(0, 5)
    : [];

  const recommendedPlaylist = sanitizeAiPlaylist(parsed.recommendedPlaylist);
  if (parsed.recommendedPlaylist && !recommendedPlaylist) {
    guardrailNotes.push(
      "Guardrail dropped recommendedPlaylist because it contained no valid calibrated scenarioIds.",
    );
  }

  return {
    outcome,
    confidence,
    summary,
    rationale,
    rejectedAlternatives,
    subjectiveObjectiveTensions: tensions,
    evidenceRefs: verifiedRefs,
    uncertaintyFactors: [...uncertaintyFactors, ...guardrailNotes],
    targetedQuestions,
    hypotheses,
    nextExperiment,
    actionItems,
    recommendedPlaylist,
    guardrailNotes,
  };
}

export function buildCoachPromptContext(brief: StudioCoachBrief): string {
  return [
    "Analyze this player's Aim Adaptation Studio evidence brief and answer the central question.",
    `Allowed outcomes from deterministic evidence gates: ${brief.evidenceGates.allowedOutcomes.join(", ")}.`,
    `Confidence ceiling: ${brief.evidenceGates.confidenceCeiling}.`,
    `Allowed evidenceRefs (cite only from this exact list): ${JSON.stringify(brief.allowedEvidenceRefs)}`,
    JSON.stringify(brief),
  ].join("\n\n");
}

export function buildPriorMemory(
  observations: AiObservation[],
  recommendations: Recommendation[],
) {
  return {
    priorObservations: observations.slice(0, 3).map((o) => ({
      createdAt: o.createdAt,
      summary: o.summary,
      hypotheses: o.hypotheses,
    })),
    priorRecommendations: recommendations.slice(0, 3).map((r) => ({
      createdAt: r.createdAt,
      outcome: r.outcome,
      confidence: r.confidence,
      summary: r.summary,
    })),
  };
}
