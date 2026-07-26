import { createHash } from "node:crypto";
import type {
  AllowedTransitionSet,
  CommitReceipt,
  CommitResult,
  DecisionOpportunity,
  ExecutionObservation,
  Intent,
} from "./contracts";

export type Admission =
  | { disposition: "accepted"; opportunity: DecisionOpportunity }
  | {
      disposition:
        | "declined"
        | "deferred"
        | "no_action"
        | "needs_confirmation"
        | "rejected"
        | "stale";
      reasonCode: string;
    };

/** Membership/constraint validation only. It never chooses a replacement opportunity. */
export function admitIntent(
  intent: Intent,
  set: AllowedTransitionSet,
  now: number,
): Admission {
  if (
    intent.actorId !== set.actorId ||
    intent.realmId !== set.realmId ||
    intent.worldId !== set.worldId
  )
    return { disposition: "rejected", reasonCode: "SCOPE_MISMATCH" };
  if (
    intent.factSnapshotToken !== set.factSnapshotToken ||
    intent.authorityEpoch !== set.authorityEpoch ||
    intent.policyRevision !== set.policyRevision ||
    now >= set.expiresAt
  )
    return { disposition: "stale", reasonCode: "STALE_ALLOWED_SET" };
  if (intent.choice === "decline")
    return { disposition: "declined", reasonCode: "ACTOR_DECLINED" };
  if (intent.choice === "defer")
    return { disposition: "deferred", reasonCode: "ACTOR_DEFERRED" };
  if (intent.choice === "no_action")
    return { disposition: "no_action", reasonCode: "ACTOR_NO_ACTION" };
  const opportunity = set.opportunities.find(
    (item) => item.opportunityId === intent.opportunityId,
  );
  if (
    !opportunity ||
    !opportunity.allowedIntentTypes.includes(intent.intentType)
  )
    return {
      disposition: "rejected",
      reasonCode: "OUTSIDE_ALLOWED_TRANSITION_SET",
    };
  if (opportunity.riskLevel === "L3")
    return {
      disposition: "needs_confirmation",
      reasonCode: "CONFIRMATION_REQUIRED",
    };
  return { disposition: "accepted", opportunity };
}

export interface ActivitySuccessPolicy {
  revision: string;
  retryDelayMs: readonly number[];
}
export const ACTIVITY_SUCCESS_POLICY_V1: ActivitySuccessPolicy = {
  revision: "rb2.activity-success-policy.v1",
  retryDelayMs: [1_000, 5_000],
};
export interface ReduceContext {
  now: number;
  currentAggregateRevision: number;
  currentAuthorityEpoch: number;
  verifyAuthorityProof: (observation: ExecutionObservation) => boolean;
}
const hash = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");

/** Pure reducer: sourceKind is descriptive; repository-issued proof is the authority boundary. */
export function reduceActivityOutcome(
  receipt: CommitReceipt,
  observations: readonly ExecutionObservation[],
  context: ReduceContext,
  policy: ActivitySuccessPolicy = ACTIVITY_SUCCESS_POLICY_V1,
): CommitResult {
  const base = {
    schemaVersion: "rb2.reducer-result.v1" as const,
    actionId: receipt.actionId,
  };
  const finish = (
    result: Omit<
      CommitResult,
      "schemaVersion" | "actionId" | "semanticResultHash"
    >,
  ): CommitResult => ({
    ...base,
    ...result,
    semanticResultHash: hash({ actionId: receipt.actionId, ...result }),
  });
  if (receipt.state === "committed" && receipt.canonicalResult)
    return { ...base, ...receipt.canonicalResult };
  if (receipt.authorityEpoch !== context.currentAuthorityEpoch)
    return finish({
      disposition: "rejected_fence",
      reasonCode: "AUTHORITY_EPOCH_FENCED",
      trustedEvidenceHashes: [],
    });
  if (receipt.aggregateRevisionAtAdmission !== context.currentAggregateRevision)
    return finish({
      disposition: "rejected_cas",
      reasonCode: "AGGREGATE_REVISION_CONFLICT",
      trustedEvidenceHashes: [],
    });

  const invalidCurrentClaim = observations.some(
    (o) =>
      o.actionId === receipt.actionId &&
      receipt.expectedPrimitiveIds.includes(o.primitiveId) &&
      o.generation === receipt.generation &&
      o.authorityEpoch === receipt.authorityEpoch &&
      !!receipt.attemptToken &&
      o.attemptToken === receipt.attemptToken &&
      (o.sourceKind === "model" ||
        !context.verifyAuthorityProof(o) ||
        o.primitivePlanHash !== receipt.primitivePlanHash ||
        receipt.expectedPrimitiveNaturalKeys[o.primitiveId] !==
          o.sourceNaturalKey),
  );
  if (invalidCurrentClaim)
    return retryOrAttention("INVALID_CANONICAL_OBSERVATION", []);
  const candidates = observations.filter(
    (o) =>
      context.verifyAuthorityProof(o) &&
      o.sourceKind !== "model" &&
      o.actionId === receipt.actionId &&
      o.primitivePlanHash === receipt.primitivePlanHash &&
      o.generation === receipt.generation &&
      o.authorityEpoch === receipt.authorityEpoch &&
      !!receipt.attemptToken &&
      o.attemptToken === receipt.attemptToken &&
      receipt.expectedPrimitiveIds.includes(o.primitiveId) &&
      receipt.expectedPrimitiveNaturalKeys[o.primitiveId] ===
        o.sourceNaturalKey,
  );
  const byPrimitive = new Map<string, ExecutionObservation[]>();
  for (const item of candidates)
    byPrimitive.set(item.primitiveId, [
      ...(byPrimitive.get(item.primitiveId) ?? []),
      item,
    ]);
  const evidence = candidates.map((o) => o.evidenceHash).sort();
  const completeCanonicalSet = receipt.expectedPrimitiveIds.every(
    (id) => byPrimitive.get(id)?.length === 1,
  );
  const duplicate = [...byPrimitive.values()].some(
    (items) => items.length !== 1,
  );
  if (duplicate)
    return retryOrAttention("AMBIGUOUS_DUPLICATE_OBSERVATION", evidence);
  if (!completeCanonicalSet)
    return retryOrAttention("INCOMPLETE_CANONICAL_OBSERVATIONS", evidence);
  const canonical = receipt.expectedPrimitiveIds.map(
    (id) => byPrimitive.get(id)![0]!,
  );
  if (canonical.some((o) => o.status === "unknown" || o.status === "timed_out"))
    return finish({
      disposition: "result_unknown",
      reasonCode: "TRUSTED_RESULT_UNKNOWN",
      trustedEvidenceHashes: evidence,
    });
  if (canonical.every((o) => o.status === "succeeded"))
    return finish({
      disposition: "committed",
      activityOutcome: "completed",
      aggregateRevision: context.currentAggregateRevision + 1,
      reasonCode: "COMPLETE_CANONICAL_SUCCESS",
      trustedEvidenceHashes: evidence,
    });
  if (canonical.every((o) => o.status === "partial"))
    return finish({
      disposition: "committed",
      activityOutcome: "partial",
      aggregateRevision: context.currentAggregateRevision + 1,
      reasonCode: "COMPLETE_CANONICAL_PARTIAL",
      trustedEvidenceHashes: evidence,
    });
  return retryOrAttention("MIXED_OR_FAILED_PRIMITIVE_OUTCOMES", evidence);

  function retryOrAttention(
    reasonCode: string,
    trustedEvidenceHashes: string[],
  ): CommitResult {
    if (receipt.attemptCount < receipt.maxAttempts) {
      const delay =
        policy.retryDelayMs[
          Math.min(receipt.attemptCount, policy.retryDelayMs.length - 1)
        ] ?? 0;
      return finish({
        disposition: "failed_retryable",
        retryAt: context.now + delay,
        reasonCode,
        trustedEvidenceHashes,
      });
    }
    return finish({
      disposition: "needs_attention",
      activityOutcome: "not_achieved",
      reasonCode,
      trustedEvidenceHashes,
    });
  }
}
