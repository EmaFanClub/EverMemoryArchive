export const S3_CONTRACT_REVISION = "s3.life-goal-proposal-episode.v1" as const;
export type GoalStatus = "active" | "paused" | "achieved" | "abandoned";
export type ActivityOutcome =
  | "completed"
  | "partial"
  | "rescheduled"
  | "not_achieved";
export type ActivityStatus = "scheduled" | ActivityOutcome;
export type ProposalStatus = "pending" | "accepted" | "declined" | "expired";
export type EpisodeSurface = "chat" | "scene" | "life_moment";

export interface SoloScope {
  realmId: string;
  worldId: string;
  actorId: number;
  authorityEpoch: number;
}
export interface GoalCore extends SoloScope {
  goalId: string;
  title: string;
  status: GoalStatus;
  targetUnits: number;
  progressUnits: number;
  revision: number;
  committedEvidenceEventIds: readonly string[];
}
export interface ProposalLite extends SoloScope {
  proposalId: string;
  summary: string;
  status: ProposalStatus;
  revision: number;
  createdAt: number;
  expiresAt: number;
  responseNaturalKey?: string;
  acceptedAt?: number;
}
export interface ProposalCausalTrace {
  proposalId: string;
  proposalRevision: number;
  responseNaturalKey: string;
  acceptedAt: number;
}
export interface LifeActivityW7A extends SoloScope {
  schemaVersion: "s3.life-activity.w7a.v1";
  activityId: string;
  aggregateId: string;
  participants: readonly number[];
  kind: string;
  status: ActivityStatus;
  revision: number;
  scheduledFor?: number;
  goalId?: string;
  proposalId?: string;
  proposalCausalTrace?: ProposalCausalTrace;
  lastCommittedEventId?: string;
}
export interface LegacyLifeActivity {
  activityId: string | number;
  actorId: number;
  kind?: string;
  status?: string;
  [key: string]: unknown;
}
export interface ActivityReceipt extends SoloScope {
  receiptId: string;
  commandNaturalKey: string;
  payloadHash: string;
  activityId: string;
  aggregateId: string;
  actorId: number;
  authorityEpoch: number;
  aggregateRevisionAtAdmission: number;
  generation: number;
  attemptToken: string;
  replayed: boolean;
}
export interface ActivityOutcomeObservation {
  observationId: string;
  receiptId: string;
  activityId: string;
  aggregateId: string;
  actorId: number;
  authorityEpoch: number;
  generation: number;
  attemptToken: string;
  outcome: ActivityOutcome;
  progressUnits: number;
  occurredAt: number;
  adapterId: string;
  proof: string;
}
export interface CommittedActivityEvent extends SoloScope {
  eventId: string;
  activityId: string;
  aggregateId: string;
  aggregateRevision: number;
  outcome: ActivityOutcome;
  progressUnits: number;
  occurredAt: number;
  observationId: string;
}
export interface SharedEpisode {
  episodeId: string;
  naturalKey: string;
  realmId: string;
  worldId: string;
  actorId: number;
  sourceCommittedEventId: string;
  episodeKind: string;
  surfaces: readonly EpisodeSurface[];
}
export interface EffectCounters {
  activities: number;
  receipts: number;
  reservations: number;
  agenda: number;
  canonicalEvents: number;
  providerAttempts: number;
  channelAttempts: number;
  toolAttempts: number;
  replacementActivities: number;
  proposalResponses: number;
  goalEvidenceWrites: number;
  episodeResponsibilities: number;
}
export type DenialReason =
  | "W8_MULTI_PARTICIPANT_NOT_AUTHORIZED"
  | "SCOPE_DENIED"
  | "AUTHORITY_EPOCH_STALE"
  | "AGGREGATE_REVISION_CONFLICT"
  | "IDEMPOTENCY_PAYLOAD_MISMATCH"
  | "PROPOSAL_NOT_PENDING"
  | "PROPOSAL_NOT_ACCEPTED"
  | "PROPOSAL_EXPIRED"
  | "GOAL_NOT_ACTIVE"
  | "ATTEMPT_FENCED"
  | "UNTRUSTED_OBSERVATION";
export class S3DomainError extends Error {
  constructor(readonly reasonCode: DenialReason) {
    super(reasonCode);
  }
}
