import type {
  BlockRole,
  ExperimentProtocol,
  ExperimentSession,
  PlannedBlock,
  ScenarioCellSummary,
  SessionMetadata,
} from "./types";

/**
 * Simple deterministic string hash + mulberry32 PRNG for reproducible
 * counterbalanced block ordering.
 */
function seedToUint32(seed: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < seed.length; i += 1) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Builds a counterbalanced block order to reduce order and carryover bias.
 * - 1 config: single primary block (plus optional warmup).
 * - 2 configs: ABBA or BAAB (chosen deterministically from seed).
 * - 3+ configs: deterministic seeded permutation followed by its reverse.
 */
export function buildCounterbalancedBlockOrder(args: {
  sensitivityConfigIds: string[];
  scenarioIds: string[];
  seed: string;
  blockRole?: BlockRole;
  includeWarmup?: boolean;
  carryoverTrialCount?: number;
}): PlannedBlock[] {
  const uniqueIds = [...new Set(args.sensitivityConfigIds.filter(Boolean))];
  if (!uniqueIds.length) {
    throw new Error("At least one sensitivityConfigId is required");
  }
  if (!args.scenarioIds.length) {
    throw new Error("At least one scenarioId is required");
  }

  const rng = mulberry32(seedToUint32(args.seed));
  const role: BlockRole = args.blockRole ?? "primary";
  const carryover = args.carryoverTrialCount ?? 3;

  const shuffled = [...uniqueIds];
  for (let i = shuffled.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }

  const sequence =
    shuffled.length === 1 ? shuffled : [...shuffled, ...[...shuffled].reverse()];

  const blocks: PlannedBlock[] = [];
  if (args.includeWarmup) {
    blocks.push({
      blockIndex: 0,
      sensitivityConfigId: sequence[0],
      blockRole: "warmup",
      scenarioIds: [...args.scenarioIds],
      carryoverTrialCount: 0,
    });
  }

  for (let i = 0; i < sequence.length; i += 1) {
    const prev = blocks[blocks.length - 1];
    const switched = Boolean(prev && prev.sensitivityConfigId !== sequence[i]);
    blocks.push({
      blockIndex: blocks.length,
      sensitivityConfigId: sequence[i],
      blockRole: role,
      scenarioIds: [...args.scenarioIds],
      carryoverTrialCount: switched ? carryover : 0,
    });
  }

  return blocks;
}

export function createExperimentSession(args: {
  id: string;
  profileId: string;
  protocol: ExperimentProtocol;
  sensitivityConfigIds: string[];
  scenarioIds: string[];
  seed?: string | null;
  includeWarmup?: boolean;
  metadata?: Partial<SessionMetadata>;
  now?: number;
}): ExperimentSession {
  const seed = args.seed ?? `${args.id}:order`;
  const blockRole: BlockRole =
    args.protocol === "retention_check"
      ? "retention"
      : args.protocol === "validation"
        ? "validation"
        : "primary";

  return {
    id: args.id,
    profileId: args.profileId,
    protocol: args.protocol,
    status: "planned",
    randomizationSeed: seed,
    blockOrder: buildCounterbalancedBlockOrder({
      sensitivityConfigIds: args.sensitivityConfigIds,
      scenarioIds: args.scenarioIds,
      seed,
      blockRole,
      includeWarmup: args.includeWarmup,
    }),
    metadata: {
      warmupCompleted: args.metadata?.warmupCompleted ?? false,
      restBreakMinutes: args.metadata?.restBreakMinutes ?? null,
      environmentNotes: args.metadata?.environmentNotes ?? null,
      carryoverNotes: args.metadata?.carryoverNotes ?? null,
    },
    startedAt: args.now ?? Date.now(),
    completedAt: null,
  };
}

/**
 * Guard: two scenario summaries are comparable only if scenario, mode,
 * engagement type, target range band, and movement amplitude band all match.
 */
export function areCellsComparable(a: ScenarioCellSummary, b: ScenarioCellSummary): boolean {
  return (
    a.scenarioId === b.scenarioId &&
    a.mode === b.mode &&
    a.engagementType === b.engagementType &&
    a.distanceBand === b.distanceBand &&
    a.movementAmplitudeBand === b.movementAmplitudeBand
  );
}
