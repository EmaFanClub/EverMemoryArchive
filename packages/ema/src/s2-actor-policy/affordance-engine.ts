import { createHash } from "node:crypto";
import type {
  AffordanceExclusion,
  AffordancePolicy,
  AllowedSet,
  CandidateTarget,
  DecisionOpportunity,
  ExclusionReason,
  IntentType,
  OpportunityParameters,
  PrivacyClass,
  TargetRef,
  TrustedAffordanceSnapshot,
} from "./contracts";
import { AFFORDANCE_REVISION } from "./contracts";

export const AFFORDANCE_POLICY_V1: AffordancePolicy = Object.freeze({
  revision: AFFORDANCE_REVISION,
  budgetKey: "s2.zero-attempt",
  maxOpportunities: 8,
});

export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  return `{${Object.entries(value as Record<string, unknown>)
    .filter(([, item]) => item !== undefined)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`)
    .join(",")}}`;
}

const hash = (value: unknown): string =>
  createHash("sha256").update(canonicalJson(value)).digest("hex");
const opaqueId = (prefix: string, value: unknown): string =>
  `${prefix}_${hash(value).slice(0, 32)}`;

function firstMoveDenial(
  target: CandidateTarget,
  epoch: number,
): ExclusionReason | undefined {
  if (target.expectedAuthorityEpoch !== epoch) return "WRONG_AUTHORITY_EPOCH";
  if (!target.known) return "UNKNOWN_TARGET";
  if (!target.visible || target.privateToOtherActor) return "PRIVATE_TARGET";
  if (!target.connected) return "DISCONNECTED_TARGET";
  if (!target.open) return "CLOSED_TARGET";
  if (!target.reachable) return "UNREACHABLE_TARGET";
  if (!target.admissible) return "NOT_AUTHORIZED";
  return undefined;
}

function firstObserveDenial(
  target: CandidateTarget,
  epoch: number,
): ExclusionReason | undefined {
  if (target.expectedAuthorityEpoch !== epoch) return "WRONG_AUTHORITY_EPOCH";
  if (!target.known) return "UNKNOWN_TARGET";
  if (!target.visible || target.privateToOtherActor) return "PRIVATE_TARGET";
  if (!target.open) return "CLOSED_TARGET";
  if (!target.reachable) return "UNREACHABLE_TARGET";
  if (!target.observable) return "NOT_OBSERVABLE";
  if (!target.actorPresent && !target.otherwiseObserveAuthorized)
    return "NOT_PRESENT";
  return undefined;
}

function makeOpportunity(
  snapshot: TrustedAffordanceSnapshot,
  policy: AffordancePolicy,
  intentType: IntentType,
  capabilityId: string,
  parameters: OpportunityParameters,
  targetRefs: readonly TargetRef[],
  privacyClass: PrivacyClass,
  reasonCodes: readonly string[],
): DecisionOpportunity {
  const identity = {
    actorId: snapshot.actorId,
    worldId: snapshot.worldId,
    factSnapshotToken: snapshot.factSnapshotToken,
    authorityEpoch: snapshot.authorityEpoch,
    policyRevision: policy.revision,
    intentType,
    parameters,
  };
  return Object.freeze({
    schemaVersion: "s2.decision-opportunity.v1",
    opportunityId: opaqueId("opp", identity),
    naturalKey: `s2:${hash(identity)}`,
    actorId: snapshot.actorId,
    realmId: snapshot.realmId,
    worldId: snapshot.worldId,
    factSnapshotToken: snapshot.factSnapshotToken,
    authorityEpoch: snapshot.authorityEpoch,
    policyRevision: policy.revision,
    intentType,
    capabilityId,
    parameters,
    targetRefs: Object.freeze([...targetRefs]),
    reasonCodes: Object.freeze([...reasonCodes]),
    availableFrom: snapshot.availableFrom,
    expiresAt: snapshot.expiresAt,
    privacyClass,
    budgetKey: policy.budgetKey,
  });
}

/** Pure legality filter. The returned order is canonical, not a preference ranking. */
export function computeAllowedSet(
  snapshot: TrustedAffordanceSnapshot,
  policy: AffordancePolicy = AFFORDANCE_POLICY_V1,
): AllowedSet {
  if (policy.maxOpportunities < 1 || policy.maxOpportunities > 8)
    throw new Error("S2_AFFORDANCE_BOUND_INVALID");
  if (snapshot.expiresAt <= snapshot.availableFrom)
    throw new Error("S2_SNAPSHOT_WINDOW_INVALID");
  if (snapshot.hardTechnicalDenial) return finish([], [], false, false);

  const opportunities: DecisionOpportunity[] = [];
  const exclusions: AffordanceExclusion[] = [];
  const targets = [...snapshot.targets].sort((a, b) =>
    `${a.ref.type}:${a.ref.id}:${a.ref.revision}`.localeCompare(
      `${b.ref.type}:${b.ref.id}:${b.ref.revision}`,
    ),
  );
  for (const target of targets) {
    const moveDenial = firstMoveDenial(target, snapshot.authorityEpoch);
    if (moveDenial)
      exclusions.push({
        targetRefHash: hash(target.ref),
        intentType: "move",
        reasonCode: moveDenial,
      });
    else
      opportunities.push(
        makeOpportunity(
          snapshot,
          policy,
          "move",
          target.capabilityId,
          {
            intentType: "move",
            destinationRef: target.ref,
            expectedPresenceRevision: snapshot.presenceRevision,
          },
          [target.ref],
          target.privacyClass,
          ["LEGAL_MOVE"],
        ),
      );
    const observeDenial = firstObserveDenial(target, snapshot.authorityEpoch);
    if (observeDenial)
      exclusions.push({
        targetRefHash: hash(target.ref),
        intentType: "observe",
        reasonCode: observeDenial,
      });
    else
      opportunities.push(
        makeOpportunity(
          snapshot,
          policy,
          "observe",
          target.capabilityId,
          { intentType: "observe", targetRef: target.ref },
          [target.ref],
          target.privacyClass,
          ["LEGAL_OBSERVE"],
        ),
      );
  }
  const restDenial = !snapshot.rest.nonConflicting
    ? "REST_CONFLICT"
    : !snapshot.rest.capacityAllowed
      ? "REST_CAPACITY_DENIED"
      : !snapshot.rest.scheduleAllowed
        ? "REST_SCHEDULE_DENIED"
        : undefined;
  if (!restDenial)
    opportunities.push(
      makeOpportunity(
        snapshot,
        policy,
        "rest",
        snapshot.rest.capabilityId,
        { intentType: "rest", actorRef: snapshot.actorRef },
        [snapshot.actorRef],
        "actor_private",
        ["LEGAL_ACTOR_LOCAL_REST"],
      ),
    );
  opportunities.push(
    makeOpportunity(
      snapshot,
      policy,
      "no_action",
      "s2:no-action",
      { intentType: "no_action" },
      [],
      "actor_private",
      ["EXPLICIT_ACTOR_CHOICE"],
    ),
  );

  // Canonical truncation is not ranking: reserve explicit rest/no_action, then retain target-key order.
  const terminal = opportunities.filter(
    (item) => item.intentType === "rest" || item.intentType === "no_action",
  );
  const actions = opportunities.filter(
    (item) => item.intentType === "move" || item.intentType === "observe",
  );
  const bounded = [
    ...actions.slice(0, Math.max(0, policy.maxOpportunities - terminal.length)),
    ...terminal,
  ].slice(0, policy.maxOpportunities);
  return finish(
    bounded,
    exclusions,
    bounded.some((x) => x.intentType === "rest"),
    bounded.some((x) => x.intentType === "no_action"),
  );

  function finish(
    values: readonly DecisionOpportunity[],
    denied: readonly AffordanceExclusion[],
    includesRest: boolean,
    includesNoAction: boolean,
  ): AllowedSet {
    const meaningfulChoiceCount = values.filter(
      (item) => item.intentType !== "no_action",
    ).length;
    const unsigned = {
      schemaVersion: "s2.allowed-set.v1" as const,
      actorId: snapshot.actorId,
      realmId: snapshot.realmId,
      worldId: snapshot.worldId,
      factSnapshotToken: snapshot.factSnapshotToken,
      authorityEpoch: snapshot.authorityEpoch,
      policyRevision: policy.revision,
      computedAt: snapshot.availableFrom,
      expiresAt: snapshot.expiresAt,
      opportunities: Object.freeze([...values]),
      exclusions: Object.freeze([...denied]),
      includesRest,
      includesNoAction,
      meaningfulChoiceCount,
      agencyCredit: meaningfulChoiceCount >= 2,
    };
    return Object.freeze({ ...unsigned, allowedSetHash: hash(unsigned) });
  }
}
