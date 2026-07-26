/** Isolated S2 contracts. None of these values are authority or execution receipts. */
export const AFFORDANCE_REVISION = "s2.affordance.v1" as const;
export const SHADOW_POLICY_REVISION = "s2.shadow-policy.v1" as const;

export type IntentType = "move" | "observe" | "rest" | "no_action";
export type PrivacyClass = "public" | "owner_visible" | "actor_private";
export type ExclusionReason =
  | "UNKNOWN_TARGET"
  | "PRIVATE_TARGET"
  | "CLOSED_TARGET"
  | "UNREACHABLE_TARGET"
  | "DISCONNECTED_TARGET"
  | "WRONG_AUTHORITY_EPOCH"
  | "NOT_OBSERVABLE"
  | "NOT_AUTHORIZED"
  | "NOT_PRESENT"
  | "REST_CONFLICT"
  | "REST_CAPACITY_DENIED"
  | "REST_SCHEDULE_DENIED";

export interface TargetRef {
  type: "location" | "space" | "entity" | "event" | "actor";
  id: string;
  revision: number;
}

export type OpportunityParameters =
  | {
      intentType: "move";
      destinationRef: TargetRef;
      expectedPresenceRevision: number;
    }
  | { intentType: "observe"; targetRef: TargetRef }
  | { intentType: "rest"; actorRef: TargetRef }
  | { intentType: "no_action" };

export interface DecisionOpportunity {
  schemaVersion: "s2.decision-opportunity.v1";
  opportunityId: string;
  naturalKey: string;
  actorId: number;
  realmId: string;
  worldId: string;
  factSnapshotToken: string;
  authorityEpoch: number;
  policyRevision: string;
  intentType: IntentType;
  capabilityId: string;
  parameters: OpportunityParameters;
  targetRefs: readonly TargetRef[];
  reasonCodes: readonly string[];
  availableFrom: number;
  expiresAt: number;
  privacyClass: PrivacyClass;
  budgetKey: string;
}

export interface CandidateTarget {
  ref: TargetRef;
  capabilityId: string;
  privacyClass: PrivacyClass;
  expectedAuthorityEpoch: number;
  known: boolean;
  visible: boolean;
  privateToOtherActor?: boolean;
  connected?: boolean;
  open?: boolean;
  reachable?: boolean;
  admissible?: boolean;
  observable?: boolean;
  actorPresent?: boolean;
  otherwiseObserveAuthorized?: boolean;
}

export interface TrustedAffordanceSnapshot {
  actorId: number;
  realmId: string;
  worldId: string;
  factSnapshotToken: string;
  authorityEpoch: number;
  presenceRevision: number;
  actorRef: TargetRef;
  availableFrom: number;
  expiresAt: number;
  targets: readonly CandidateTarget[];
  rest: {
    capabilityId: string;
    nonConflicting: boolean;
    capacityAllowed: boolean;
    scheduleAllowed: boolean;
  };
  /** A trusted read denial. No target or fallback is exposed. */
  hardTechnicalDenial?: boolean;
}

export interface AffordancePolicy {
  revision: string;
  budgetKey: string;
  maxOpportunities: number;
}

export interface AffordanceExclusion {
  /** Opaque audit binding: denied private/unknown IDs are never reflected. */
  targetRefHash: string;
  intentType: "move" | "observe";
  reasonCode: ExclusionReason;
}

export interface AllowedSet {
  schemaVersion: "s2.allowed-set.v1";
  actorId: number;
  realmId: string;
  worldId: string;
  factSnapshotToken: string;
  authorityEpoch: number;
  policyRevision: string;
  computedAt: number;
  expiresAt: number;
  opportunities: readonly DecisionOpportunity[];
  exclusions: readonly AffordanceExclusion[];
  allowedSetHash: string;
  includesRest: boolean;
  includesNoAction: boolean;
  meaningfulChoiceCount: number;
  agencyCredit: boolean;
}

export type AttemptKind =
  | "text"
  | "embedding"
  | "classifier"
  | "evaluator"
  | "tool"
  | "channel";
export type ShadowPath =
  | "shadow"
  | "boot"
  | "wake"
  | "midnight"
  | "reconcile"
  | "replay"
  | "rollback"
  | "projection_rebuild";
export type ShadowAdmission =
  | "legal"
  | "rejected_stale"
  | "rejected_outside_set"
  | "no_action";

export interface SyntheticProposal {
  proposalAdapterId: string;
  attemptId: string;
  opportunityId?: string;
  choice: "select" | "no_action";
  motivation?: string;
}

export interface ReconstructedShadowProposal {
  opportunityId: string;
  intentType: IntentType;
  parameters: OpportunityParameters;
  targetRefs: readonly TargetRef[];
  motivation?: string;
}

export interface ShadowTrace {
  schemaVersion: "s2.shadow-trace.v1";
  shadowTraceId: string;
  actorId: number;
  worldId: string;
  factSnapshotToken: string;
  authorityEpoch: number;
  policyRevision: string;
  allowedSetHash: string;
  opportunityId: string | null;
  intentType: IntentType | null;
  proposalAdapterId: string;
  attemptId: string;
  createdAt: number;
  path: ShadowPath;
  admission: ShadowAdmission;
  motivation?: string;
  proposal?: ReconstructedShadowProposal;
}
