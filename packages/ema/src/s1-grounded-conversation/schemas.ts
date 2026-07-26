import { z } from "zod";

export const CONTRACT_VERSION = "s1.grounded-mutual-conversation.v2" as const;
const Id = z.string().min(1);
const DateTime = z.string().datetime();
export const ScopeSchema = z.object({
  actorId: Id,
  ownerUserId: Id,
  realmId: Id,
  worldId: Id,
});
export const ActivityOutcomeSchema = z.enum([
  "completed",
  "partial",
  "rescheduled",
  "not_achieved",
]);
export type ActivityOutcome = z.infer<typeof ActivityOutcomeSchema>;

export const CommittedEventSchema = ScopeSchema.extend({
  eventId: Id,
  eventType: z.enum([
    "life_activity.completed.v1",
    "life_activity.partial_progress.v1",
    "life_activity.rescheduled.v1",
    "life_activity.not_achieved.v1",
  ]),
  activityId: Id,
  outcome: ActivityOutcomeSchema,
  factCursor: z.number().int().positive(),
  committedAt: DateTime,
  summary: z.string().min(1).max(500),
  progress: z.string().max(500).optional(),
  nextAttemptAt: DateTime.optional(),
  reason: z.string().max(300).optional(),
  salience: z.number().int().min(0).max(100),
  privacy: z.enum(["owner_visible", "actor_private"]),
});
export type CommittedEvent = z.infer<typeof CommittedEventSchema>;

export const FactSnapshotTokenSchema = ScopeSchema.extend({
  tokenId: Id,
  sourceEventId: Id,
  asOfCursor: z.number().int().positive(),
  authorizationRevision: z.number().int().positive(),
  issuedAt: DateTime,
  expiresAt: DateTime,
});
export type FactSnapshotToken = z.infer<typeof FactSnapshotTokenSchema>;

export const ActorKnowledgeSchema = ScopeSchema.extend({
  knowledgeId: Id,
  sourceEventId: Id,
  sourceFactTokenId: Id,
  epistemicState: z.enum(["observed", "reported"]),
  capturedAt: DateTime,
});
export type ActorKnowledge = z.infer<typeof ActorKnowledgeSchema>;

export const SubjectiveExperienceSchema = ScopeSchema.extend({
  experienceId: Id,
  sourceKnowledgeId: Id,
  claimClass: z.enum(["belief", "feeling"]),
  appraisal: z.string().min(1).max(500),
  createdAt: DateTime,
});
export type SubjectiveExperience = z.infer<typeof SubjectiveExperienceSchema>;

export const MemoryProposalSchema = ScopeSchema.extend({
  proposalId: Id,
  sourceExperienceId: Id,
  sourceKnowledgeId: Id,
  kind: z.literal("episodic_memory_proposal"),
  text: z.string().min(1).max(500),
  state: z.literal("proposed"),
  createdAt: DateTime,
});
export type MemoryProposal = z.infer<typeof MemoryProposalSchema>;

export const CandidateSchema = ScopeSchema.extend({
  candidateId: Id,
  naturalKey: Id,
  sourceEventId: Id,
  sourceKnowledgeId: Id,
  factTokenId: Id,
  salience: z.number().int().min(0).max(100),
  state: z.enum(["eligible", "suppressed"]),
  reason: z.enum([
    "eligible.salient_grounded_source",
    "suppress.below_salience_threshold",
    "suppress.source_already_used",
    "suppress.private",
    "suppress.invalid_grounding",
  ]),
  expiresAt: DateTime,
});
export type Candidate = z.infer<typeof CandidateSchema>;

export const ContextManifestSchema = ScopeSchema.extend({
  manifestId: Id,
  sourceRefs: z.array(Id).max(32),
  retrievalRefs: z.array(Id).max(12),
  retrievalTokens: z.number().int().min(0).max(16_000),
  inputTokens: z.number().int().min(0).max(32_000),
  outputTokenLimit: z.number().int().min(0).max(4_000),
  createdAt: DateTime,
});
export type ContextManifest = z.infer<typeof ContextManifestSchema>;

export const UserOpenLoopSchema = ScopeSchema.omit({ worldId: true }).extend({
  openLoopId: Id,
  naturalKey: Id,
  source: z.object({
    type: z.enum(["user_message", "user_choice", "shared_commitment"]),
    id: Id,
    conversationId: Id,
    semanticOccurrence: Id,
  }),
  topicKey: Id,
  sensitivity: z.enum(["ordinary", "sensitive", "high_risk"]),
  state: z.enum([
    "open",
    "skipped",
    "snoozed",
    "followed_up",
    "answered",
    "acknowledged",
    "declined",
    "corrected",
    "topic_changed",
    "forgotten",
    "ended_by_user",
    "expired",
  ]),
  followUpPermission: z.enum(["explicit", "answer_only", "none"]),
  proactiveFollowUpCount: z.number().int().min(0).max(1),
  expiresAt: DateTime,
  correctedByMessageId: Id.optional(),
  correctionText: z.string().min(1).max(500).optional(),
  forgottenAt: DateTime.optional(),
  terminalReason: z
    .enum([
      "answered",
      "acknowledged",
      "declined",
      "corrected",
      "topic_changed",
      "forgotten",
      "ended_by_user",
      "expired",
    ])
    .optional(),
});
export type UserOpenLoop = z.infer<typeof UserOpenLoopSchema>;

export const DisclosureSchema = ScopeSchema.extend({
  disclosureId: Id,
  sourceEventId: Id,
  sourceKnowledgeId: Id,
  factTokenId: Id,
  activityOutcome: ActivityOutcomeSchema,
  claimClass: z.literal("fact"),
  text: z.string().min(1).max(1_000),
  primaryIntent: z.enum(["share", "support", "follow_up"]),
  questionCount: z.number().int().min(0).max(1),
  questionTopicKey: Id.optional(),
  supportMode: z.enum([
    "listen",
    "comfort",
    "encourage",
    "celebrate",
    "lightness",
  ]),
  antiManipulationPassed: z.literal(true),
  contextManifestId: Id,
  userRights: z.tuple([
    z.literal("reply"),
    z.literal("ignore"),
    z.literal("skip"),
    z.literal("correct"),
    z.literal("end"),
  ]),
});
export type Disclosure = z.infer<typeof DisclosureSchema>;

export const LedgerAdmissionSchema = z.object({
  taskNaturalKey: Id,
  taskType: z.enum(["subjective_review", "proactive_narrative"]),
  requested: z.object({
    textAttempts: z.number().int().min(0),
    inputTokens: z.number().int().min(0),
    outputTokens: z.number().int().min(0),
    contextItems: z.number().int().min(0),
  }),
});
export type LedgerAdmission = z.infer<typeof LedgerAdmissionSchema>;
export interface TaskLifetimeLedger {
  readonly persistentAcrossRestart: true;
  readonly atomicAcrossProcesses: true;
  admit(request: LedgerAdmission): { admitted: boolean; reason: string };
}
