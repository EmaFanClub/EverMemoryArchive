import { createHash } from "node:crypto";
import type { ActivityCommand } from "../s3-life-goal";
import {
  S3_ACTOR_POLICY_REVISION,
  type ActorIntentAdmission,
  type ActorPolicyAllowedSet,
  type ActorPolicyChoice,
  type ActorPolicyIntent,
  type ActorPolicyIntentType,
  type ActorPolicyOpportunity,
  type FreeWindowSnapshot,
  type LowRiskActivityKind,
  type S3ActorActionEnvelope,
} from "./contracts";

const ACTIVITY_KINDS: readonly LowRiskActivityKind[] = Object.freeze([
  "read_short_book",
  "reflective_journal",
  "creative_sketch",
  "quiet_walk",
  "organize_personal_notes",
]);
export const S3_LOW_RISK_AFFORDANCES = ACTIVITY_KINDS;

const canonical = (v: unknown): string =>
  v === null || typeof v !== "object"
    ? JSON.stringify(v)
    : Array.isArray(v)
      ? `[${v.map(canonical).join(",")}]`
      : `{${Object.entries(v as Record<string, unknown>)
          .filter(([, x]) => x !== undefined)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([k, x]) => `${JSON.stringify(k)}:${canonical(x)}`)
          .join(",")}}`;
const hash = (v: unknown) =>
  createHash("sha256").update(canonical(v)).digest("hex");
const id = (prefix: string, v: unknown) => `${prefix}_${hash(v).slice(0, 32)}`;
const trustedChoiceAuthor = (
  actorId: number,
): ActorPolicyIntent["selectedBy"] =>
  Object.freeze({
    author: "actor_policy",
    actorId,
    adapterId: "synthetic:zero-paid-actor-policy:v1",
  });

/** Pure free-window affordance construction. User open loops are intentionally unread. */
export function computeFreeWindowAllowedSet(
  snapshot: FreeWindowSnapshot,
): ActorPolicyAllowedSet {
  if (snapshot.expiresAt <= snapshot.availableFrom)
    throw new Error("S3_FREE_WINDOW_INVALID");
  if (
    snapshot.freeWindowRevision < 0 ||
    !Number.isInteger(snapshot.freeWindowRevision)
  )
    throw new Error("S3_FREE_WINDOW_REVISION_INVALID");
  const goals = new Map(
    snapshot.actorGoals
      .filter(
        (g) =>
          g.source === "actor_intrinsic" &&
          !g.ownerCentered &&
          g.status === "active",
      )
      .map((g) => [g.preferredActivityKind, g.goalId]),
  );
  const make = (intentType: ActorPolicyIntentType): ActorPolicyOpportunity => {
    const activityKind = ACTIVITY_KINDS.includes(
      intentType as LowRiskActivityKind,
    )
      ? (intentType as LowRiskActivityKind)
      : undefined;
    const identity = {
      actorId: snapshot.actorId,
      worldId: snapshot.worldId,
      authorityEpoch: snapshot.authorityEpoch,
      factSnapshotToken: snapshot.factSnapshotToken,
      freeWindowId: snapshot.freeWindowId,
      freeWindowRevision: snapshot.freeWindowRevision,
      policyRevision: S3_ACTOR_POLICY_REVISION,
      intentType,
    };
    return Object.freeze({
      schemaVersion: "s3.actor-policy-opportunity.v1" as const,
      opportunityId: id("s3opp", identity),
      naturalKey: `s3:${hash(identity)}`,
      actorId: snapshot.actorId,
      realmId: snapshot.realmId,
      worldId: snapshot.worldId,
      authorityEpoch: snapshot.authorityEpoch,
      factSnapshotToken: snapshot.factSnapshotToken,
      freeWindowId: snapshot.freeWindowId,
      freeWindowRevision: snapshot.freeWindowRevision,
      policyRevision: S3_ACTOR_POLICY_REVISION,
      intentType,
      riskLevel: "L2" as const,
      capabilityId: activityKind
        ? `s3:solo:${activityKind}`
        : `s3:${intentType}`,
      activityKind,
      goalId: activityKind ? goals.get(activityKind) : undefined,
      availableFrom: snapshot.availableFrom,
      expiresAt: snapshot.expiresAt,
      reasonCodes: Object.freeze([
        activityKind ? "FREE_WINDOW_LOW_RISK_SOLO" : "EXPLICIT_ACTOR_CHOICE",
      ]),
    });
  };
  const opportunities = Object.freeze([
    ...ACTIVITY_KINDS.map(make),
    make("rest"),
    make("no_action"),
  ]);
  const unsigned = {
    schemaVersion: "s3.actor-policy-allowed-set.v1" as const,
    actorId: snapshot.actorId,
    realmId: snapshot.realmId,
    worldId: snapshot.worldId,
    authorityEpoch: snapshot.authorityEpoch,
    factSnapshotToken: snapshot.factSnapshotToken,
    freeWindowId: snapshot.freeWindowId,
    freeWindowRevision: snapshot.freeWindowRevision,
    policyRevision: S3_ACTOR_POLICY_REVISION,
    opportunities,
    includesRest: true as const,
    includesNoAction: true as const,
    meaningfulChoiceCount: ACTIVITY_KINDS.length,
    agencyCredit: ACTIVITY_KINDS.length >= 2,
  };
  return Object.freeze({ ...unsigned, allowedSetHash: hash(unsigned) });
}

/** Zero-paid synthetic selector. The explicit selectedBy field preserves choice authorship. */
export function syntheticActorPolicySelect(
  set: ActorPolicyAllowedSet,
  choice: ActorPolicyChoice,
  intentType: ActorPolicyIntentType | null,
  motivation?: string,
): ActorPolicyIntent {
  const opportunity =
    intentType === null
      ? undefined
      : set.opportunities.find((o) => o.intentType === intentType);
  const identity = {
    set: set.allowedSetHash,
    choice,
    intentType,
    opportunityId: opportunity?.opportunityId ?? null,
  };
  return Object.freeze({
    schemaVersion: "s3.actor-policy-intent.v1",
    intentId: id("s3intent", identity),
    actorId: set.actorId,
    realmId: set.realmId,
    worldId: set.worldId,
    authorityEpoch: set.authorityEpoch,
    factSnapshotToken: set.factSnapshotToken,
    policyRevision: set.policyRevision,
    choice,
    opportunityId: opportunity?.opportunityId ?? null,
    intentType,
    selectedBy: trustedChoiceAuthor(set.actorId),
    motivation,
  });
}

/** Kernel performs membership/staleness checks only and never supplies another choice. */
export function admitActorIntent(
  intent: ActorPolicyIntent,
  set: ActorPolicyAllowedSet,
  now: number,
): ActorIntentAdmission {
  if (
    intent.actorId !== set.actorId ||
    intent.realmId !== set.realmId ||
    intent.worldId !== set.worldId
  )
    return { disposition: "vetoed", reason: "SCOPE_MISMATCH" };
  if (
    intent.authorityEpoch !== set.authorityEpoch ||
    intent.factSnapshotToken !== set.factSnapshotToken ||
    intent.policyRevision !== set.policyRevision ||
    now < set.opportunities[0]!.availableFrom ||
    now >= set.opportunities[0]!.expiresAt
  )
    return { disposition: "vetoed", reason: "STALE_FREE_WINDOW" };
  const trustedAuthor = trustedChoiceAuthor(set.actorId);
  if (
    intent.selectedBy.author !== trustedAuthor.author ||
    intent.selectedBy.actorId !== trustedAuthor.actorId ||
    intent.selectedBy.actorId !== intent.actorId ||
    intent.selectedBy.adapterId !== trustedAuthor.adapterId
  )
    return { disposition: "vetoed", reason: "CHOICE_AUTHORSHIP_INVALID" };
  if (intent.choice === "decline")
    return { disposition: "declined", reason: "ACTOR_DECLINED" };
  if (intent.choice === "rest")
    return { disposition: "rest", reason: "ACTOR_REST" };
  if (intent.choice === "no_action")
    return { disposition: "no_action", reason: "ACTOR_NO_ACTION" };
  const opportunity = set.opportunities.find(
    (o) => o.opportunityId === intent.opportunityId,
  );
  if (!opportunity || !opportunity.activityKind)
    return { disposition: "vetoed", reason: "OUTSIDE_ALLOWED_SET" };
  if (opportunity.intentType !== intent.intentType)
    return { disposition: "vetoed", reason: "INTENT_TYPE_MISMATCH" };
  return { disposition: "accepted", opportunity };
}

export function compileActorActionEnvelope(
  intent: ActorPolicyIntent,
  admission: Extract<ActorIntentAdmission, { disposition: "accepted" }>,
  set: ActorPolicyAllowedSet,
  expectedRevision = 0,
): S3ActorActionEnvelope {
  const opportunity = admission.opportunity;
  const commandNaturalKey = `s3-actor:${hash({ actorId: set.actorId, intentId: intent.intentId, opportunity: opportunity.naturalKey })}`;
  const activityId = id("s3activity", {
    actorId: set.actorId,
    intentId: intent.intentId,
  });
  const actionEnvelopeId = id("s3action", {
    commandNaturalKey,
    expectedRevision,
  });
  const base = {
    schemaVersion: "s3.actor-policy-action-envelope.v1" as const,
    actionEnvelopeId,
    actorId: set.actorId,
    realmId: set.realmId,
    worldId: set.worldId,
    authorityEpoch: set.authorityEpoch,
    intentId: intent.intentId,
    opportunityId: opportunity.opportunityId,
    activityKind: opportunity.activityKind!,
    activityId,
    aggregateId: activityId,
    expectedRevision,
    commandNaturalKey,
    scheduledFor: opportunity.availableFrom,
    goalId: opportunity.goalId,
  };
  const causalTrace = {
    snapshotToken: set.factSnapshotToken,
    freeWindowId: set.freeWindowId,
    freeWindowRevision: set.freeWindowRevision,
    allowedSetHash: set.allowedSetHash,
    opportunityId: opportunity.opportunityId,
    opportunityNaturalKey: opportunity.naturalKey,
    intentId: intent.intentId,
    selectedBy: trustedChoiceAuthor(set.actorId),
    actionEnvelopeId,
    commandNaturalKey,
  };
  return Object.freeze({
    ...base,
    payloadHash: hash(base),
    causalTrace: Object.freeze(causalTrace),
  });
}

export function toActivityCommand(
  envelope: S3ActorActionEnvelope,
): ActivityCommand {
  return {
    realmId: envelope.realmId,
    worldId: envelope.worldId,
    actorId: envelope.actorId,
    authorityEpoch: envelope.authorityEpoch,
    commandNaturalKey: envelope.commandNaturalKey,
    activityId: envelope.activityId,
    aggregateId: envelope.aggregateId,
    participants: [envelope.actorId],
    kind: envelope.activityKind,
    expectedRevision: envelope.expectedRevision,
    scheduledFor: envelope.scheduledFor,
    goalId: envelope.goalId,
  };
}
