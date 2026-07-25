import { z } from "zod";

const id = z.string().min(1).max(160);
const instant = z.string().datetime({ offset: true });
const token = z.string().min(16).max(1024);

export const W0A_RESOURCE_KINDS = [
  "canonical_event",
  "actor_knowledge",
  "subjective_experience",
  "memory",
  "disclosure_candidate",
  "proposal",
] as const;
export const W0A_ACTIONS = ["get", "list", "stream"] as const;

export const w0aRequesterSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("owner"), principalId: id, ownerId: id }),
  z.object({
    kind: z.literal("actor_runtime"),
    principalId: id,
    ownerId: id,
    actorId: id,
  }),
  z.object({
    kind: z.literal("service"),
    principalId: id,
    ownerId: id,
    actorId: id.optional(),
  }),
]);

export const w0aReadScopeSchema = z.object({
  ownerId: id,
  realmId: id,
  worldId: id,
  actorId: id.optional(),
  subject: z.object({
    kind: z.enum(["world", "actor", "owner"]),
    id,
  }),
});

export const w0aCapabilitySchema = z.object({
  capabilityId: id,
  principalId: id,
  resource: z.enum(W0A_RESOURCE_KINDS),
  actions: z.array(z.enum(W0A_ACTIONS)).min(1),
  ownerId: id,
  realmId: id,
  worldId: id,
  actorId: id.optional(),
  subjectKind: z.enum(["world", "actor", "owner"]),
  subjectId: id,
  authorityEpoch: z.number().int().nonnegative(),
  privacyRevision: z.number().int().nonnegative(),
  expiresAt: instant.optional(),
});

export type W0AResourceKind = (typeof W0A_RESOURCE_KINDS)[number];
export type W0AAction = (typeof W0A_ACTIONS)[number];
export type W0ARequester = z.infer<typeof w0aRequesterSchema>;
export type W0AReadScope = z.infer<typeof w0aReadScopeSchema>;
export type W0ACapability = z.infer<typeof w0aCapabilitySchema>;

export const W0A_AUTH_MATRIX: Readonly<
  Record<
    W0ARequester["kind"],
    Readonly<Record<W0AResourceKind, readonly W0AAction[]>>
  >
> = {
  owner: {
    canonical_event: W0A_ACTIONS,
    actor_knowledge: W0A_ACTIONS,
    subjective_experience: W0A_ACTIONS,
    memory: W0A_ACTIONS,
    disclosure_candidate: W0A_ACTIONS,
    proposal: W0A_ACTIONS,
  },
  actor_runtime: {
    canonical_event: W0A_ACTIONS,
    actor_knowledge: W0A_ACTIONS,
    subjective_experience: W0A_ACTIONS,
    memory: W0A_ACTIONS,
    disclosure_candidate: W0A_ACTIONS,
    proposal: W0A_ACTIONS,
  },
  service: {
    canonical_event: [],
    actor_knowledge: [],
    subjective_experience: [],
    memory: [],
    disclosure_candidate: [],
    proposal: [],
  },
};

export type W0AAuthorizationInput = {
  requester: W0ARequester;
  scope: W0AReadScope;
  resource: W0AResourceKind;
  action: W0AAction;
  capability?: W0ACapability;
  currentAuthorityEpoch: number;
  currentPrivacyRevision: number;
};

const ACTOR_LOCAL_RESOURCES: readonly W0AResourceKind[] = [
  "actor_knowledge",
  "subjective_experience",
  "memory",
  "disclosure_candidate",
];

export type W0AAuthorizationDecision =
  | { allowed: true }
  | { allowed: false; reasonCode: W0AReasonCode };

/** Pure contract reference: storage adapters MUST apply the same constraints before querying. */
export function authorizeW0ARead(
  input: W0AAuthorizationInput,
): W0AAuthorizationDecision {
  const { requester, scope, capability } = input;
  if (ACTOR_LOCAL_RESOURCES.includes(input.resource) && !scope.actorId)
    return deny("ACTOR_ISOLATION_REQUIRED");
  if (requester.ownerId !== scope.ownerId)
    return deny("SCOPE_BINDING_MISMATCH");
  if (scope.subject.kind === "world" && scope.subject.id !== scope.worldId)
    return deny("SCOPE_BINDING_MISMATCH");
  if (scope.subject.kind === "owner" && scope.subject.id !== scope.ownerId)
    return deny("SCOPE_BINDING_MISMATCH");
  if (scope.subject.kind === "actor" && scope.subject.id !== scope.actorId)
    return deny("SCOPE_BINDING_MISMATCH");
  if (requester.kind === "actor_runtime" && requester.actorId !== scope.actorId)
    return deny("ACTOR_ISOLATION_REQUIRED");
  if (!W0A_AUTH_MATRIX[requester.kind][input.resource].includes(input.action))
    return deny("ACTION_NOT_ALLOWED");
  if (!capability) return deny("CAPABILITY_REQUIRED");
  if (
    capability.principalId !== requester.principalId ||
    capability.ownerId !== scope.ownerId ||
    capability.realmId !== scope.realmId ||
    capability.worldId !== scope.worldId ||
    capability.actorId !== scope.actorId ||
    capability.subjectKind !== scope.subject.kind ||
    capability.subjectId !== scope.subject.id ||
    capability.resource !== input.resource ||
    !capability.actions.includes(input.action)
  )
    return deny("CAPABILITY_SCOPE_MISMATCH");
  if (capability.authorityEpoch !== input.currentAuthorityEpoch)
    return deny("AUTHORITY_EPOCH_STALE");
  if (capability.privacyRevision !== input.currentPrivacyRevision)
    return deny("PRIVACY_REVISION_STALE");
  if (capability.expiresAt && Date.parse(capability.expiresAt) <= Date.now())
    return deny("CAPABILITY_EXPIRED");
  return { allowed: true };
}

function deny(reasonCode: W0AReasonCode): W0AAuthorizationDecision {
  return { allowed: false, reasonCode };
}

export const w0aQuerySchema = z
  .object({
    filter: z
      .object({
        resourceKinds: z
          .array(z.enum(W0A_RESOURCE_KINDS))
          .min(1)
          .max(6)
          .optional(),
        sourceEventId: id.optional(),
        occurredFrom: instant.optional(),
        occurredTo: instant.optional(),
        states: z
          .array(z.enum(["current", "corrected", "invalidated"]))
          .min(1)
          .optional(),
      })
      .strict()
      .default({}),
    sort: z
      .object({
        field: z.enum(["occurredAt", "capturedAt", "id"]),
        direction: z.enum(["asc", "desc"]),
      })
      .strict()
      .default({ field: "occurredAt", direction: "desc" }),
    cursor: token.optional(),
    limit: z.number().int().min(1).max(100).default(25),
    asOf: instant.optional(),
  })
  .strict();

export const w0aSnapshotSchema = z.object({
  asOf: instant,
  capturedAt: instant,
  sourceEventId: id.nullable(),
  factSnapshotToken: token,
  staleness: z.discriminatedUnion("state", [
    z.object({ state: z.literal("fresh") }),
    z.object({
      state: z.literal("stale"),
      staleSince: instant,
      reasonCode: id,
    }),
  ]),
});

const provenance = z.object({
  id,
  revision: z.number().int().positive(),
  snapshot: w0aSnapshotSchema,
});

export const w0aReadItemSchema = z.discriminatedUnion("kind", [
  provenance.extend({
    kind: z.literal("committed_fact"),
    resourceKind: z.literal("canonical_event"),
    committedAt: instant,
    factType: id,
    payload: z.record(z.string(), z.unknown()),
  }),
  provenance.extend({
    kind: z.literal("knowledge"),
    resourceKind: z.literal("actor_knowledge"),
    actorId: id,
    sourceEventId: id,
    epistemicStatus: z.enum(["observed", "reported", "inferred", "disputed"]),
    assertionState: z.enum(["current", "corrected", "invalidated"]),
    payload: z.record(z.string(), z.unknown()),
  }),
  provenance.extend({
    kind: z.literal("subjective_experience"),
    resourceKind: z.literal("subjective_experience"),
    actorId: id,
    sourceKnowledgeIds: z.array(id).min(1),
    involvement: z.enum(["participant", "observer", "reported_to", "inferred"]),
    appraisal: z.object({
      valence: z.number().min(-1).max(1),
      arousal: z.number().min(0).max(1),
      novelty: z.number().min(0).max(1),
      agency: z.number().min(0).max(1),
    }),
  }),
  provenance.extend({
    kind: z.literal("memory"),
    resourceKind: z.literal("memory"),
    actorId: id,
    memoryText: z.string(),
    sourceExperienceIds: z.array(id).min(1),
    proposalSourceId: id,
  }),
  provenance.extend({
    kind: z.literal("disclosure_candidate"),
    resourceKind: z.literal("disclosure_candidate"),
    actorId: id,
    sourceExperienceIds: z.array(id).min(1),
    disposition: z.enum([
      "none",
      "answer_if_asked",
      "mention_when_relevant",
      "proactive_candidate",
    ]),
    proposalSourceId: id,
  }),
  provenance.extend({
    kind: z.literal("proposal"),
    resourceKind: z.literal("proposal"),
    proposalType: id,
    status: z.enum(["pending", "accepted", "rejected", "expired"]),
    proposedPayload: z.record(z.string(), z.unknown()),
  }),
  z.object({
    kind: z.literal("unknown"),
    reasonCode: id,
    snapshot: w0aSnapshotSchema,
  }),
  z.object({
    kind: z.literal("stale"),
    reasonCode: id,
    lastKnown: z.unknown().optional(),
    snapshot: w0aSnapshotSchema,
  }),
  z.object({
    kind: z.literal("failed"),
    reasonCode: id,
    retryable: z.boolean(),
    snapshot: w0aSnapshotSchema.optional(),
  }),
]);

export const w0aPageSchema = z.object({
  data: z.array(w0aReadItemSchema),
  page: z.object({
    nextCursor: token.nullable(),
    limit: z.number().int().min(1).max(100),
  }),
  snapshot: w0aSnapshotSchema,
});

export const W0A_LINEAGE_KINDS = [
  "canonical_event",
  "actor_knowledge",
  "subjective_experience",
  "memory",
  "disclosure_candidate",
] as const;
export type W0ALineageKind = (typeof W0A_LINEAGE_KINDS)[number];

const FORWARD_LINEAGE: Readonly<
  Record<W0ALineageKind, readonly W0ALineageKind[]>
> = {
  canonical_event: ["actor_knowledge"],
  actor_knowledge: ["subjective_experience"],
  subjective_experience: ["memory", "disclosure_candidate"],
  memory: [],
  disclosure_candidate: [],
};

export const w0aLineageEdgeSchema = z
  .object({
    sourceKind: z.enum(W0A_LINEAGE_KINDS),
    sourceId: id,
    targetKind: z.enum(W0A_LINEAGE_KINDS),
    targetId: id,
    sourceRevision: z.number().int().positive(),
  })
  .strict()
  .superRefine((edge, context) => {
    if (!FORWARD_LINEAGE[edge.sourceKind].includes(edge.targetKind)) {
      context.addIssue({
        code: "custom",
        message: "lineage authority is forward-only",
        path: ["targetKind"],
      });
    }
  });

export const W0A_REASON_CODES = [
  "AUTHENTICATION_REQUIRED",
  "CAPABILITY_REQUIRED",
  "CAPABILITY_SCOPE_MISMATCH",
  "CAPABILITY_EXPIRED",
  "ACTION_NOT_ALLOWED",
  "SCOPE_BINDING_MISMATCH",
  "ACTOR_ISOLATION_REQUIRED",
  "REALM_NOT_FOUND",
  "RESOURCE_NOT_FOUND",
  "INVALID_QUERY",
  "INVALID_CURSOR",
  "CURSOR_SNAPSHOT_MISMATCH",
  "AUTHORITY_EPOCH_STALE",
  "PRIVACY_REVISION_STALE",
  "SNAPSHOT_UNAVAILABLE",
  "STALE_PROJECTION",
  "STREAM_GAP",
  "RESYNC_REQUIRED",
  "BACKPRESSURE_LIMIT",
  "MULTI_PARTICIPANT_NOT_AVAILABLE",
  "INTERNAL_READ_FAILED",
] as const;
export type W0AReasonCode = (typeof W0A_REASON_CODES)[number];

export const w0aErrorEnvelopeSchema = z
  .object({
    error: z
      .object({
        code: z.literal("W0A_READ_ERROR"),
        reasonCode: z.enum(W0A_REASON_CODES),
        message: z.string().min(1),
        retryable: z.boolean(),
        requestId: id,
        details: z.record(z.string(), z.unknown()).optional(),
      })
      .strict(),
  })
  .strict();

const streamBase = z.object({
  eventId: token,
  emittedAt: instant,
  factSnapshotToken: token,
});
export const w0aStreamEventSchema = z.discriminatedUnion("type", [
  streamBase
    .extend({
      type: z.literal("invalidation"),
      scope: w0aReadScopeSchema,
      resourceKind: z.enum(W0A_RESOURCE_KINDS),
      revision: z.number().int().positive(),
      hint: z.enum(["refetch_item", "refetch_page"]),
    })
    .strict(),
  streamBase.extend({ type: z.literal("heartbeat") }).strict(),
  streamBase
    .extend({
      type: z.literal("gap"),
      reasonCode: z.enum([
        "STREAM_GAP",
        "BACKPRESSURE_LIMIT",
        "RESYNC_REQUIRED",
      ]),
      resync: z.literal("required"),
    })
    .strict(),
]);

export const w0aStreamResumeSchema = z
  .object({
    lastEventId: token.optional(),
    factSnapshotToken: token,
  })
  .strict();

export const W0A_STREAM_LIMITS = Object.freeze({
  heartbeatSeconds: 15,
  maxBufferedEvents: 128,
  maxBufferedBytes: 262_144,
  resumeRetentionSeconds: 300,
});
