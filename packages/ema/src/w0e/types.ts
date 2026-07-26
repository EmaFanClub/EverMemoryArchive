export type ReceiptState =
  | "accepted"
  | "executing"
  | "committed"
  | "rejected"
  | "failed_retryable"
  | "result_unknown"
  | "needs_attention";

export interface EntityRef {
  type: string;
  id: string;
}
export interface PrincipalRef {
  type: string;
  id: string;
}
export interface MutationCommand<T = unknown> {
  schemaVersion: "s1.w0e.command.v1";
  requestId: string;
  correlationId: string;
  idempotencyKey: string;
  realmId: string;
  worldId: string;
  requester: PrincipalRef;
  actorIds: number[];
  actionType: string;
  targetRefs: EntityRef[];
  expectedRevisions: Array<{ ref: EntityRef; revision: number }>;
  capabilityId: string;
  authority: { factClass: string; epoch: number };
  payload: T;
}
export interface TrustedContext {
  principal: PrincipalRef;
  ownerId: string;
}
export interface Capability {
  id: string;
  revision: number;
  realmId: string;
  worldId: string;
  actorId: number;
  factClass: string;
  epoch: number;
  revoked: boolean;
}
export type DomainFactStatus =
  | "not_committed"
  | "committed"
  | "result_unknown"
  | "failed_retryable"
  | "needs_attention";
export interface OperationStatusDTO {
  domainFact: DomainFactStatus;
  narrativeArtifact:
    | "not_generated"
    | "generated"
    | "failed"
    | "needs_attention";
  outboxResponsibility:
    | "not_enqueued"
    | "queued"
    | "dispatched"
    | "failed"
    | "needs_attention";
  platformDelivery:
    | "not_requested"
    | "channel_accepted"
    | "delivered"
    | "delivery_unknown"
    | "delivery_failed";
}
export interface CommittedResult {
  actionId: string;
  eventIds: string[];
  aggregateRevision: number;
  factSnapshotToken: string;
}
export interface UnknownResult {
  reasonCode: "RESULT_UNKNOWN";
  actionId: string;
}
export interface RejectedResult {
  reasonCode: string;
  actionId: string;
}
export interface MutationReceipt {
  contractVersion: "s1.w0e-mutation-kernel.v1";
  realmId: string;
  worldId: string;
  idempotencyKey: string;
  payloadHash: string;
  actionId: string;
  state: ReceiptState;
  authorityFactClass: string;
  authorityEpoch: number;
  generation: number;
  attemptCount: number;
  maxAttempts: number;
  lifetimeExpiresAt: number;
  currentAttemptToken?: string;
  leaseUntil?: number;
  canonicalResult?: CommittedResult | UnknownResult | RejectedResult;
  retryAt?: number;
  needsAttentionAt?: number;
  createdAt: number;
  updatedAt: number;
  attemptAudit: Array<{
    attempt: number;
    tokenHash: string;
    startedAt: number;
    settledAt?: number;
    outcome?: string;
  }>;
}
export interface CanonicalEvent<T = unknown> {
  eventId: string;
  eventType: string;
  eventVersion: 1;
  realmId: string;
  worldId: string;
  actionId: string;
  eventOrdinal: number;
  aggregateRef: EntityRef;
  aggregateRevision: number;
  actorIds: [number];
  occurredAt: number;
  capturedAt: number;
  visibility: VisibilityDescriptor;
  body: T;
  factCursor: string;
  authorityFactClass: string;
  authorityEpoch: number;
  correlationId: string;
}
export type VisibilityDescriptor = {
  kind: "actors";
  actorIds: number[];
  policyRevision: number;
};
export interface ProjectionResponsibility {
  key: string;
  projectorName: string;
  projectorVersion: number;
  sourceEventId: string;
  factCursor: string;
  state: "queued" | "claimed" | "dispatched" | "needs_attention";
  token?: string;
  leaseUntil?: number;
  attempts: number;
}
export interface KnowledgeAssertion {
  key: string;
  realmId: string;
  worldId: string;
  actorId: number;
  sourceEventId: string;
  sourceCursor: string;
  assertionOrdinal: number;
  knowledgeRevision: number;
  epistemicState:
    | "observed"
    | "reported"
    | "inferred"
    | "disputed"
    | "corrected"
    | "invalidated";
  policyRevision: number;
  capturedAt: number;
  body: unknown;
}
export interface AuthorityControl {
  factClass: string;
  epoch: number;
  revision: number;
  state:
    | "legacy_authoritative"
    | "shadowing"
    | "new_writes_only"
    | "new_authoritative"
    | "legacy_projection_only"
    | "retired";
}
export interface Aggregate {
  ref: EntityRef;
  revision: number;
  value: unknown;
}
export interface EventDraft {
  eventType: string;
  body: unknown;
  visibility: VisibilityDescriptor;
}
export interface MutationPlan {
  aggregateRef: EntityRef;
  nextValue: unknown;
  events: EventDraft[];
}
export type MutationResponse =
  | { disposition: "committed" | "replayed"; result: CommittedResult }
  | { disposition: "rejected"; result: RejectedResult }
  | {
      disposition: "result_unknown";
      result: UnknownResult;
      operation: OperationStatusDTO;
    }
  | {
      disposition:
        | "accepted"
        | "executing"
        | "failed_retryable"
        | "needs_attention";
      operation: OperationStatusDTO;
    };
export class MutationError extends Error {
  readonly code = "W0E_MUTATION_ERROR";
  constructor(
    public readonly reasonCode: string,
    message: string,
    public readonly retryable = false,
    public readonly requestId?: string,
    public readonly operationId?: string,
  ) {
    super(message);
  }
}
