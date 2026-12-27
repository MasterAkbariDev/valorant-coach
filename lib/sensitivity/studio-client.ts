import type { SensFinderCandidateSummary, SensFinderPlan } from "@/lib/sensitivity/ai-sens-finder";
import type { AdaptationState } from "@/lib/sensitivity/types";
import type { CoachActionItem } from "@/lib/sensitivity/coach-guardrails";
import type { AimPlaylist } from "@/lib/sensitivity/playlists";
import type { LearningCurvePoint } from "@/lib/sensitivity/experiments";
import type { CandidateComparisonInput, EvidenceGateResult } from "@/lib/sensitivity/recommendations";
import type {
  AiObservation,
  AimMode,
  BlockRole,
  DistanceBand,
  EngagementType,
  ExperimentProtocol,
  ExperimentSession,
  HardwareConfig,
  PlayerProfile,
  Recommendation,
  RiotRegionCode,
  ScenarioCellSummary,
  SensitivityConfig,
  SensitivitySource,
  SessionMetadata,
  SubjectivePhase,
  SubjectiveReport,
  SubjectiveObjectiveTension,
  TrialRecord,
  TrialTelemetry,
  ValidationPeriod,
} from "@/lib/sensitivity/types";

export type StudioProfile = Omit<PlayerProfile, "ownerKeyHash">;

export interface StudioSummaryPayload {
  ok: true;
  profileId: string;
  activeSensitivityConfigId: string | null;
  candidateConfigId?: string | null;
  availableCandidateIds?: string[];
  sessionCount: number;
  matchedCellKeys: string[];
  summaries: ScenarioCellSummary[];
  adaptation: AdaptationState | null;
  evidenceGates: EvidenceGateResult | null;
  comparison?: CandidateComparisonInput | null;
  retentionDue?: {
    due: boolean;
    hoursSinceLastExposure: number | null;
    reason: string;
  } | null;
  learningCurve?: LearningCurvePoint[];
  tensions: SubjectiveObjectiveTension[];
  latestSubjective: SubjectiveReport | null;
}

export interface StudioSensitivityPayload {
  ok: true;
  activeSensitivityConfigId: string | null;
  history: SensitivityConfig[];
  physicalConstraints: string[];
}

export interface StudioSessionsPayload {
  ok: true;
  sessions: ExperimentSession[];
  subjectiveReports: SubjectiveReport[];
}

export type ApiResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: string };

async function requestJson<T>(url: string, init?: RequestInit): Promise<ApiResult<T>> {
  try {
    const response = await fetch(url, {
      ...init,
      credentials: "same-origin",
      headers: {
        ...(init?.body ? { "Content-Type": "application/json" } : {}),
        ...(init?.headers ?? {}),
      },
    });
    const json = (await response.json().catch(() => null)) as
      | (T & { ok?: boolean; error?: string })
      | null;
    if (!response.ok || !json || json.ok === false) {
      return {
        ok: false,
        error: json?.error || `Request failed (${response.status}).`,
      };
    }
    return { ok: true, data: json };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Network request failed.",
    };
  }
}

export function fetchStudioProfiles() {
  return requestJson<{ ok: true; profiles: StudioProfile[] }>("/api/studio/profile");
}

export function createStudioProfile(payload: {
  displayLabel: string;
  hardware: HardwareConfig;
  linkedRiotId?: string | null;
  linkedRegion?: RiotRegionCode | null;
  initialSensitivity?: {
    valorantSensitivity: number;
    scopedMultiplier?: number;
    note?: string | null;
  };
}) {
  return requestJson<{
    ok: true;
    profile: StudioProfile;
    activeSensitivity: SensitivityConfig | null;
    physicalConstraints: string[];
  }>("/api/studio/profile", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function updateStudioProfile(payload: {
  profileId: string;
  displayLabel?: string;
  hardware?: HardwareConfig;
  linkedRiotId?: string | null;
  linkedRegion?: RiotRegionCode | null;
}) {
  return requestJson<{ ok: true; profile: StudioProfile }>("/api/studio/profile", {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

export function fetchSensitivityHistory(profileId: string) {
  return requestJson<StudioSensitivityPayload>(
    `/api/studio/sensitivity?profileId=${encodeURIComponent(profileId)}`,
  );
}

export function addSensitivityConfig(payload: {
  profileId: string;
  valorantSensitivity: number;
  scopedMultiplier?: number;
  dpi?: number;
  source?: SensitivitySource;
  note?: string | null;
  setActive?: boolean;
}) {
  return requestJson<{
    ok: true;
    config: SensitivityConfig;
    setActive: boolean;
    physicalConstraints: string[];
  }>("/api/studio/sensitivity", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function fetchStudioSessions(profileId: string) {
  return requestJson<StudioSessionsPayload>(
    `/api/studio/sessions?profileId=${encodeURIComponent(profileId)}`,
  );
}

export function submitSubjectiveReport(payload: {
  profileId: string;
  sessionId?: string | null;
  sensitivityConfigId?: string | null;
  phase: SubjectivePhase;
  comfort?: number | null;
  confidence?: number | null;
  fatigue?: number | null;
  familiarity?: number | null;
  notes?: string | null;
}) {
  return requestJson<{ ok: true; report: SubjectiveReport }>("/api/studio/sessions", {
    method: "POST",
    body: JSON.stringify({
      action: "record_subjective",
      ...payload,
    }),
  });
}

export function createStudioSession(payload: {
  profileId: string;
  protocol: ExperimentProtocol;
  sensitivityConfigIds: string[];
  scenarioIds: string[];
  seed?: string | null;
  includeWarmup?: boolean;
  metadata?: Partial<SessionMetadata>;
}) {
  return requestJson<{ ok: true; session: ExperimentSession }>("/api/studio/sessions", {
    method: "POST",
    body: JSON.stringify({ action: "create_session", ...payload }),
  });
}

export function recordStudioTrial(payload: {
  profileId: string;
  sessionId: string;
  sensitivityConfigId: string;
  scenarioId: string;
  mode: AimMode;
  engagementType: EngagementType;
  distanceBand?: DistanceBand;
  blockRole?: BlockRole;
  blockIndex: number;
  trialIndex: number;
  isCarryoverWindow?: boolean;
  telemetry: TrialTelemetry;
}) {
  return requestJson<{ ok: true; trial: TrialRecord }>("/api/studio/sessions", {
    method: "POST",
    body: JSON.stringify({ action: "record_trial", ...payload }),
  });
}

export function completeStudioSession(payload: {
  profileId: string;
  sessionId: string;
  metadata?: Partial<SessionMetadata>;
}) {
  return requestJson<{ ok: true; session: ExperimentSession }>("/api/studio/sessions", {
    method: "POST",
    body: JSON.stringify({ action: "complete_session", ...payload }),
  });
}

export function fetchStudioSummary(
  profileId: string,
  sensitivityConfigId?: string | null,
  candidateConfigId?: string | null,
) {
  const params = new URLSearchParams({ profileId });
  if (sensitivityConfigId) params.set("sensitivityConfigId", sensitivityConfigId);
  if (candidateConfigId) params.set("candidateConfigId", candidateConfigId);
  return requestJson<StudioSummaryPayload>(`/api/studio/summary?${params.toString()}`);
}

export function fetchStudioCoachHistory(profileId: string) {
  return requestJson<{
    ok: true;
    aiEnabled: boolean;
    observations: AiObservation[];
    recommendations: Recommendation[];
  }>(`/api/studio/coach?profileId=${encodeURIComponent(profileId)}`);
}

export function requestStudioCoachAnalysis(payload: {
  profileId: string;
  sensitivityConfigId?: string | null;
  candidateConfigId?: string | null;
}) {
  return requestJson<{
    ok: true;
    observation: AiObservation;
    recommendation: Recommendation;
    actionItems: CoachActionItem[];
    recommendedPlaylist: AimPlaylist | null;
    guardrailNotes: string[];
  }>("/api/studio/coach", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function requestAiSensFinderRound(payload: {
  profileId: string;
  goalNote?: string | null;
}) {
  return requestJson<{
    ok: true;
    plan: SensFinderPlan;
    targetConfig: SensitivityConfig;
    createdNewConfig: boolean;
    candidates: SensFinderCandidateSummary[];
  }>("/api/studio/sens-finder", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function fetchValidationPeriods(profileId: string) {
  return requestJson<{
    ok: true;
    linkedRiotId: string | null;
    linkedRegion: RiotRegionCode | null;
    periods: ValidationPeriod[];
  }>(`/api/studio/validation?profileId=${encodeURIComponent(profileId)}`);
}

export function createValidationPeriod(payload: {
  profileId: string;
  sensitivityConfigId?: string | null;
  recommendationId?: string | null;
  postMatchNotes?: string | null;
}) {
  return requestJson<{ ok: true; period: ValidationPeriod }>("/api/studio/validation", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function updateValidationPeriod(payload: {
  profileId: string;
  periodId: string;
  action: "sync_matches" | "update_notes" | "complete" | "cancel";
  postMatchNotes?: string | null;
  includePriorRecent?: boolean;
}) {
  return requestJson<{ ok: true; period: ValidationPeriod; warnings?: string[] }>(
    "/api/studio/validation",
    {
      method: "PATCH",
      body: JSON.stringify(payload),
    },
  );
}
