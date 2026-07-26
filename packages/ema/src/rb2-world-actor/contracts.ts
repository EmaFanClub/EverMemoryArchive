import { createHash } from "node:crypto";
import { z } from "zod";

const NonEmpty = z.string().min(1);
const Sha256 = z.string().regex(/^[a-f0-9]{64}$/);
const EntityRef = z.object({ type: NonEmpty, id: NonEmpty }).strict();
const RevisionRef = z
  .object({ ref: EntityRef, revision: z.number().int().nonnegative() })
  .strict();
export const RiskLevelSchema = z.enum(["L0", "L1", "L2", "L3", "L4"]);
export type RiskLevel = z.infer<typeof RiskLevelSchema>;

export const DecisionOpportunitySchema = z
  .object({
    schemaVersion: z.literal("rb2.decision-opportunity.v1"),
    opportunityId: NonEmpty,
    naturalKey: NonEmpty,
    actorId: z.number().int().nonnegative(),
    realmId: NonEmpty,
    worldId: NonEmpty,
    sourceRefs: z.array(EntityRef).max(32),
    goalRefs: z.array(EntityRef).max(16),
    factSnapshotToken: NonEmpty,
    authorityEpoch: z.number().int().nonnegative(),
    policyRevision: NonEmpty,
    allowedIntentTypes: z.array(NonEmpty).min(1).max(16),
    parameterSchemaRef: NonEmpty,
    constraintDigest: NonEmpty,
    reasonCodes: z.array(NonEmpty).max(16),
    availableFrom: z.number().int(),
    expiresAt: z.number().int(),
    privacyClass: z.enum(["public", "owner_visible", "actor_private"]),
    budgetKey: NonEmpty,
    riskLevel: RiskLevelSchema,
    confirmation: z.enum(["none", "user", "participants", "policy"]),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.expiresAt <= v.availableFrom)
      ctx.addIssue({
        code: "custom",
        message: "expiresAt must follow availableFrom",
      });
    if ((v.riskLevel === "L3") !== (v.confirmation !== "none"))
      ctx.addIssue({
        code: "custom",
        message: "L3 requires confirmation and only L3 may request it",
      });
    if (v.riskLevel === "L0" || v.riskLevel === "L4")
      ctx.addIssue({
        code: "custom",
        message: "L0/L4 cannot be offered to a model",
      });
  });
export type DecisionOpportunity = z.infer<typeof DecisionOpportunitySchema>;

export const AllowedTransitionSetSchema = z
  .object({
    schemaVersion: z.literal("rb2.allowed-transition-set.v1"),
    actorId: z.number().int().nonnegative(),
    realmId: NonEmpty,
    worldId: NonEmpty,
    factSnapshotToken: NonEmpty,
    authorityEpoch: z.number().int().nonnegative(),
    policyRevision: NonEmpty,
    computedAt: z.number().int(),
    expiresAt: z.number().int(),
    maxOpportunities: z.number().int().min(1).max(8),
    opportunities: z.array(DecisionOpportunitySchema).max(8),
    includesRest: z.boolean(),
    includesNoAction: z.boolean(),
  })
  .strict()
  .superRefine((set, ctx) => {
    if (set.opportunities.length > set.maxOpportunities)
      ctx.addIssue({ code: "custom", message: "opportunity bound exceeded" });
    const ids = new Set<string>();
    for (const [index, item] of set.opportunities.entries()) {
      if (ids.has(item.opportunityId))
        ctx.addIssue({
          code: "custom",
          path: ["opportunities", index, "opportunityId"],
          message: "duplicate opportunity",
        });
      ids.add(item.opportunityId);
      for (const key of [
        "actorId",
        "realmId",
        "worldId",
        "factSnapshotToken",
        "authorityEpoch",
        "policyRevision",
      ] as const)
        if (item[key] !== set[key])
          ctx.addIssue({
            code: "custom",
            path: ["opportunities", index, key],
            message: "scope mismatch",
          });
    }
  });
export type AllowedTransitionSet = z.infer<typeof AllowedTransitionSetSchema>;

export const IntentSchema = z
  .object({
    schemaVersion: z.literal("rb2.intent.v1"),
    intentId: NonEmpty,
    actorId: z.number().int().nonnegative(),
    realmId: NonEmpty,
    worldId: NonEmpty,
    opportunityId: NonEmpty,
    factSnapshotToken: NonEmpty,
    authorityEpoch: z.number().int().nonnegative(),
    policyRevision: NonEmpty,
    choice: z.enum([
      "choose",
      "decline",
      "defer",
      "counter_propose",
      "no_action",
    ]),
    intentType: NonEmpty,
    parameters: z.record(z.string(), z.unknown()),
    motivation: z.string().max(1000).optional(),
    modelAttemptRef: NonEmpty.optional(),
    claimedOutcome: z.unknown().optional(),
    claimedRetryAt: z.unknown().optional(),
    claimedEvidence: z.unknown().optional(),
  })
  .strict();
export type Intent = z.infer<typeof IntentSchema>;

export const PrimitiveSchema = z
  .object({
    primitiveId: NonEmpty,
    primitiveType: NonEmpty,
    naturalKey: NonEmpty,
    parameters: z.record(z.string(), z.unknown()),
  })
  .strict();
export type Primitive = z.infer<typeof PrimitiveSchema>;
export const canonicalJson = (value: unknown): string => {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  return `{${Object.entries(value as Record<string, unknown>)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`)
    .join(",")}}`;
};
export const hashPrimitivePlan = (plan: readonly Primitive[]): string =>
  createHash("sha256").update(canonicalJson(plan)).digest("hex");
const AttemptPolicy = z
  .object({
    maxAttempts: z.number().int().min(1).max(16),
    lifetimeExpiresAt: z.number().int(),
    retryScheduleMs: z.array(z.number().int().nonnegative()).max(15),
  })
  .strict();
export const ActionEnvelopeSchema = z
  .object({
    schemaVersion: z.literal("rb2.action-envelope.v1"),
    actionId: NonEmpty,
    requestId: NonEmpty,
    correlationId: NonEmpty,
    realmId: NonEmpty,
    worldId: NonEmpty,
    actorId: z.number().int().nonnegative(),
    intentId: NonEmpty,
    opportunityId: NonEmpty,
    actionType: NonEmpty,
    primitivePlan: z.array(PrimitiveSchema).min(1).max(16),
    primitivePlanHash: Sha256,
    expectedPrimitiveIds: z.array(NonEmpty).min(1).max(16),
    targetRefs: z.array(EntityRef).max(32),
    expectedRevisions: z.array(RevisionRef).max(32),
    factSnapshotToken: NonEmpty,
    capabilityId: NonEmpty,
    authorityEpoch: z.number().int().nonnegative(),
    idempotencyKey: NonEmpty,
    payloadHash: Sha256,
    attemptPolicy: AttemptPolicy,
    budgetKey: NonEmpty,
    compilerRevision: NonEmpty,
    reducerRevision: NonEmpty,
  })
  .strict()
  .superRefine((v, ctx) => {
    const ids = v.primitivePlan.map((p) => p.primitiveId);
    if (
      new Set(ids).size !== ids.length ||
      new Set(v.primitivePlan.map((p) => p.naturalKey)).size !==
        v.primitivePlan.length
    )
      ctx.addIssue({
        code: "custom",
        message: "primitive ids and natural keys must be unique",
      });
    if (JSON.stringify(ids) !== JSON.stringify(v.expectedPrimitiveIds))
      ctx.addIssue({
        code: "custom",
        message: "expected primitive ids must exactly match the plan",
      });
    if (hashPrimitivePlan(v.primitivePlan) !== v.primitivePlanHash)
      ctx.addIssue({ code: "custom", message: "primitive plan hash mismatch" });
  });
export type ActionEnvelope = z.infer<typeof ActionEnvelopeSchema>;

export const CommitReceiptSchema = z
  .object({
    schemaVersion: z.literal("rb2.commit-receipt.v1"),
    actionId: NonEmpty,
    idempotencyKey: NonEmpty,
    payloadHash: Sha256,
    primitivePlanHash: Sha256,
    expectedPrimitiveIds: z.array(NonEmpty).min(1).max(16),
    expectedPrimitiveNaturalKeys: z.record(NonEmpty, NonEmpty),
    state: z.enum([
      "accepted",
      "executing",
      "committed",
      "rejected",
      "failed_retryable",
      "result_unknown",
      "needs_attention",
    ]),
    authorityEpoch: z.number().int().nonnegative(),
    generation: z.number().int().nonnegative(),
    attemptCount: z.number().int().nonnegative(),
    maxAttempts: z.number().int().positive(),
    aggregateRevisionAtAdmission: z.number().int().nonnegative(),
    attemptToken: NonEmpty.optional(),
    canonicalResultHash: NonEmpty.optional(),
    canonicalResult: z
      .object({
        disposition: z.literal("committed"),
        activityOutcome: z.enum([
          "completed",
          "partial",
          "rescheduled",
          "not_achieved",
        ]),
        aggregateRevision: z.number().int().nonnegative(),
        reasonCode: NonEmpty,
        trustedEvidenceHashes: z.array(NonEmpty),
        semanticResultHash: NonEmpty,
      })
      .strict()
      .optional(),
    retryAt: z.number().int().optional(),
    reasonCode: NonEmpty.optional(),
  })
  .strict()
  .superRefine((r, ctx) => {
    if (
      new Set(r.expectedPrimitiveIds).size !== r.expectedPrimitiveIds.length ||
      Object.keys(r.expectedPrimitiveNaturalKeys).sort().join() !==
        [...r.expectedPrimitiveIds].sort().join()
    )
      ctx.addIssue({
        code: "custom",
        message: "receipt primitive binding is incomplete",
      });
    if (
      r.state === "committed" &&
      (!r.canonicalResult ||
        r.canonicalResultHash !== r.canonicalResult.semanticResultHash)
    )
      ctx.addIssue({
        code: "custom",
        message: "committed receipt requires matching canonical result",
      });
  });
export type CommitReceipt = z.infer<typeof CommitReceiptSchema>;

export const ExecutionObservationSchema = z
  .object({
    schemaVersion: z.literal("rb2.execution-observation.v1"),
    observationId: NonEmpty,
    actionId: NonEmpty,
    primitiveId: NonEmpty,
    primitivePlanHash: Sha256,
    attemptToken: NonEmpty,
    generation: z.number().int().nonnegative(),
    authorityEpoch: z.number().int().nonnegative(),
    sourceNaturalKey: NonEmpty,
    sourceKind: z.enum(["kernel", "trusted_tool", "model"]),
    sourceAdapterId: NonEmpty.optional(),
    sourceProof: Sha256.optional(),
    evidenceHash: Sha256,
    status: z.enum(["succeeded", "partial", "failed", "timed_out", "unknown"]),
    observedAt: z.number().int(),
    facts: z.record(z.string(), z.unknown()).default({}),
  })
  .strict();
export type ExecutionObservation = z.infer<typeof ExecutionObservationSchema>;

export const CommitResultSchema = z
  .object({
    schemaVersion: z.literal("rb2.reducer-result.v1"),
    actionId: NonEmpty,
    disposition: z.enum([
      "committed",
      "failed_retryable",
      "result_unknown",
      "needs_attention",
      "rejected_fence",
      "rejected_cas",
    ]),
    activityOutcome: z
      .enum(["completed", "partial", "rescheduled", "not_achieved"])
      .optional(),
    aggregateRevision: z.number().int().nonnegative().optional(),
    retryAt: z.number().int().optional(),
    reasonCode: NonEmpty,
    trustedEvidenceHashes: z.array(NonEmpty),
    semanticResultHash: NonEmpty,
  })
  .strict();
export type CommitResult = z.infer<typeof CommitResultSchema>;
