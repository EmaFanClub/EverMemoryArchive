import type {
  ActivityOutcome,
  ActivityOutcomeObservation,
  ActivityReceipt,
  CommittedActivityEvent,
  EffectCounters,
  GoalCore,
  LifeActivityW7A,
  SoloScope,
} from "../s3-life-goal";

export const S3_ACTOR_POLICY_REVISION = "s3.actor-policy.canary.v1" as const;
export type LowRiskActivityKind =
  | "read_short_book"
  | "reflective_journal"
  | "creative_sketch"
  | "quiet_walk"
  | "organize_personal_notes";
export type ActorPolicyIntentType = LowRiskActivityKind | "rest" | "no_action";
export type ActorPolicyChoice = "choose" | "rest" | "decline" | "no_action";

export interface ActorIntrinsicGoalRef {
  goalId: string;
  status: GoalCore["status"];
  preferredActivityKind: LowRiskActivityKind;
  /** Canary admission requires false. Owner-centred goals are never affordance inputs. */
  ownerCentered: false;
  source: "actor_intrinsic";
}

/** Separate context namespace: deliberately never projected into goalRefs. */
export interface UserOpenLoopRef {
  openLoopId: string;
  source: "user_open_loop";
}

export interface FreeWindowSnapshot extends SoloScope {
  freeWindowId: string;
  freeWindowRevision: number;
  factSnapshotToken: string;
  availableFrom: number;
  expiresAt: number;
  actorGoals: readonly ActorIntrinsicGoalRef[];
  userOpenLoops: readonly UserOpenLoopRef[];
}

export interface ActorPolicyOpportunity {
  schemaVersion: "s3.actor-policy-opportunity.v1";
  opportunityId: string;
  naturalKey: string;
  actorId: number;
  realmId: string;
  worldId: string;
  authorityEpoch: number;
  factSnapshotToken: string;
  freeWindowId: string;
  freeWindowRevision: number;
  policyRevision: typeof S3_ACTOR_POLICY_REVISION;
  intentType: ActorPolicyIntentType;
  riskLevel: "L2";
  capabilityId: string;
  activityKind?: LowRiskActivityKind;
  goalId?: string;
  availableFrom: number;
  expiresAt: number;
  reasonCodes: readonly string[];
}

export interface ActorPolicyAllowedSet {
  schemaVersion: "s3.actor-policy-allowed-set.v1";
  actorId: number;
  realmId: string;
  worldId: string;
  authorityEpoch: number;
  factSnapshotToken: string;
  freeWindowId: string;
  freeWindowRevision: number;
  policyRevision: typeof S3_ACTOR_POLICY_REVISION;
  opportunities: readonly ActorPolicyOpportunity[];
  includesRest: true;
  includesNoAction: true;
  meaningfulChoiceCount: number;
  agencyCredit: boolean;
  allowedSetHash: string;
}

export interface ActorPolicyIntent {
  schemaVersion: "s3.actor-policy-intent.v1";
  intentId: string;
  actorId: number;
  realmId: string;
  worldId: string;
  authorityEpoch: number;
  factSnapshotToken: string;
  policyRevision: typeof S3_ACTOR_POLICY_REVISION;
  choice: ActorPolicyChoice;
  opportunityId: string | null;
  intentType: ActorPolicyIntentType | null;
  selectedBy: {
    author: "actor_policy";
    actorId: number;
    adapterId: "synthetic:zero-paid-actor-policy:v1";
  };
  motivation?: string;
}

export type KernelVetoReason =
  | "SCOPE_MISMATCH"
  | "STALE_FREE_WINDOW"
  | "OUTSIDE_ALLOWED_SET"
  | "INTENT_TYPE_MISMATCH"
  | "CHOICE_AUTHORSHIP_INVALID"
  | "ACTOR_DECLINED"
  | "ACTOR_REST"
  | "ACTOR_NO_ACTION";

export type ActorIntentAdmission =
  | { disposition: "accepted"; opportunity: ActorPolicyOpportunity }
  | {
      disposition: "vetoed" | "rest" | "declined" | "no_action";
      reason: KernelVetoReason;
    };

export interface DiscretionaryActionCausalTrace {
  snapshotToken: string;
  freeWindowId: string;
  freeWindowRevision: number;
  allowedSetHash: string;
  opportunityId: string;
  opportunityNaturalKey: string;
  intentId: string;
  selectedBy: ActorPolicyIntent["selectedBy"];
  actionEnvelopeId: string;
  commandNaturalKey: string;
}

export interface S3ActorActionEnvelope {
  schemaVersion: "s3.actor-policy-action-envelope.v1";
  actionEnvelopeId: string;
  actorId: number;
  realmId: string;
  worldId: string;
  authorityEpoch: number;
  intentId: string;
  opportunityId: string;
  activityKind: LowRiskActivityKind;
  activityId: string;
  aggregateId: string;
  expectedRevision: number;
  commandNaturalKey: string;
  payloadHash: string;
  scheduledFor: number;
  goalId?: string;
  causalTrace: DiscretionaryActionCausalTrace;
}

export interface S3ActorPolicyReceipt {
  schemaVersion: "s3.actor-policy-receipt.v1";
  envelope: S3ActorActionEnvelope;
  activityReceipt: ActivityReceipt;
  replayed: boolean;
}

export interface S3ActorPolicyOutcome {
  schemaVersion: "s3.actor-policy-outcome.v1";
  outcome: ActivityOutcome;
  event: CommittedActivityEvent;
  activity: LifeActivityW7A;
  goal?: GoalCore;
  observation: ActivityOutcomeObservation;
  receiptId: string;
  causalTrace: DiscretionaryActionCausalTrace;
  replayed: boolean;
}

export interface ActorPolicyCanaryCounters extends EffectCounters {
  actorPolicySelections: number;
  kernelVetoes: number;
  envelopes: number;
  tracedAcceptedActions: number;
}
