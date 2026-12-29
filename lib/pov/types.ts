export type DiscoveryStatus =
  | "pending"
  | "running"
  | "completed"
  | "partial"
  | "no_vods"
  | "error";

export type ChannelLinkSource = "manual" | "linked" | "metadata_match";
export type ChannelLinkConfidence = "verified" | "probable" | "unverified";

export type VodAvailabilityStatus =
  | "available"
  | "deleted"
  | "restricted"
  | "unknown";

export type SyncStatus =
  | "verified"
  | "estimated"
  | "approximate"
  | "failed"
  | "pending";

export type ConfidenceLevel = "verified" | "estimated" | "approximate";

export type AnchorType =
  | "match_start"
  | "round_start"
  | "kill"
  | "death"
  | "plant"
  | "match_end"
  | "manual";

export type AnchorSource =
  | "wall_clock"
  | "manual"
  | "event_verified"
  | "api_metadata";

export type KillValidationStatus = "confirmed" | "excluded" | "uncertain";

export type KillExclusionReason =
  | "confirmed_opponent_kill"
  | "teammate_kill"
  | "self_kill"
  | "team_kill"
  | "opponent_vs_opponent"
  | "player_death"
  | "unrelated"
  | "missing_killer_identity"
  | "missing_victim_identity"
  | "missing_team_assignment"
  | "ambiguous_team";

export type PovMatchRecord = {
  matchId: string;
  playerKey: string;
  myPuuid: string;
  myTeamId: string;
  myAgent: string;
  map: string;
  mode: string;
  queue: string;
  result: "win" | "loss" | "draw" | "unknown";
  startedAt: string;
  startedAtMs: number;
  durationMs: number;
  roundsCount: number;
  discoveryStatus: DiscoveryStatus;
  discoveryError: string | null;
  lastDiscoveredAt: number | null;
  createdAt: number;
};

export type PovParticipant = {
  matchId: string;
  puuid: string;
  riotName: string;
  riotTag: string;
  teamId: string;
  isMe: boolean;
  isOpponent: boolean;
  agent: string;
  agentId: string | null;
};

export type PovTwitchChannel = {
  twitchUserId: string;
  login: string;
  displayName: string;
  profileImageUrl: string | null;
  broadcasterType: string;
  lastFetchedAt: number;
  createdAt: number;
};

export type PovPlayerChannelLink = {
  puuid: string;
  twitchUserId: string;
  source: ChannelLinkSource;
  confidence: ChannelLinkConfidence;
  verifiedAt: number | null;
  notes: string | null;
  createdAt: number;
};

export type PovTwitchVod = {
  vodId: string;
  twitchUserId: string;
  title: string;
  url: string;
  durationSeconds: number;
  createdAtMs: number;
  endedAtMs: number;
  viewable: string;
  thumbnailUrl: string | null;
  language: string | null;
  availabilityStatus: VodAvailabilityStatus;
  lastCheckedAt: number;
  fetchedAt: number;
};

export type PovMatchVodLink = {
  id?: number;
  matchId: string;
  vodId: string;
  twitchUserId: string;
  participantPuuid: string;
  isOpponent: boolean;
  discoverySource: ChannelLinkSource;
  syncStatus: SyncStatus;
  syncConfidence: number;
  offsetMs: number | null;
  driftRate: number;
  syncMethod: string | null;
  syncNotes: string | null;
  createdAt: number;
  updatedAt: number;
};

export type PovSyncAnchor = {
  id?: number;
  matchVodLinkId: number;
  anchorType: AnchorType;
  matchElapsedMs: number;
  vodElapsedMs: number;
  confidence: number;
  source: AnchorSource;
  notes: string | null;
  createdAt: number;
};

export type PovKillEvent = {
  id?: number;
  matchId: string;
  eventKey: string;
  roundNumber: number;
  timeInRoundMs: number;
  timeInMatchMs: number | null;
  killerPuuid: string;
  killerTeamId: string;
  killerAgent: string;
  victimPuuid: string;
  victimRiotId: string;
  victimTeamId: string;
  victimAgent: string;
  weaponName: string;
  isUltimateOrAbility: boolean;
  validationStatus: KillValidationStatus;
  validationReason: KillExclusionReason;
  createdAt: number;
};

export type PovKillVodTimestamp = {
  id?: number;
  killEventId: number;
  matchVodLinkId: number;
  vodId: string;
  vodTimestampMs: number;
  leadInSeconds: number;
  seekTimestampSeconds: number;
  confidenceLevel: ConfidenceLevel;
  confidenceScore: number;
};

export type CoverageResult = {
  coverage: "full" | "partial" | "none";
  overlapStartMs: number | null;
  overlapEndMs: number | null;
  overlapMs: number;
  matchStartInVodMs: number | null;
  streamStartedBeforeMatch: boolean;
  streamEndedBeforeMatchEnd: boolean;
};

export type SyncComputation = {
  syncStatus: SyncStatus;
  syncConfidence: number;
  offsetMs: number | null;
  driftRate: number;
  anchorCount: number;
  verifiedAnchorCount: number;
  residualMs: number | null;
  syncMethod: string;
  syncNotes: string;
};

export type MatchLibraryItem = PovMatchRecord & {
  qualifyingKillsCount: number;
  perspectivesCount: number;
  verifiedPerspectivesCount: number;
  opponentPerspectivesCount: number;
};

export type MatchPerspectiveView = {
  link: PovMatchVodLink;
  channel: PovTwitchChannel;
  vod: PovTwitchVod;
  participant: PovParticipant | null;
  anchors: PovSyncAnchor[];
};

export type KillPerspectiveMapping = {
  killEventId: number;
  matchVodLinkId: number;
  vodId: string;
  channelLogin: string;
  channelDisplayName: string;
  isOpponentPerspective: boolean;
  vodTimestampMs: number;
  leadInSeconds: number;
  seekTimestampSeconds: number;
  confidenceLevel: ConfidenceLevel;
  confidenceScore: number;
};

export type KillEventView = PovKillEvent & {
  perspectives: KillPerspectiveMapping[];
};

export type MatchDetailView = {
  match: PovMatchRecord;
  participants: PovParticipant[];
  channelLinks: Array<{
    puuid: string;
    channel: PovTwitchChannel;
    source: ChannelLinkSource;
    confidence: ChannelLinkConfidence;
    notes: string | null;
  }>;
  perspectives: MatchPerspectiveView[];
  kills: KillEventView[];
  defaultLeadInSeconds: number;
  twitchConfigured: boolean;
};
