import { z } from "zod";
import { ActivityOutcomeSchema } from "./schemas.js";

export const ConversationActSchema = z.enum([
  "share",
  "listen",
  "comfort",
  "encourage",
  "celebrate",
  "lightness",
  "refuse",
  "silence",
]);
export type ConversationAct = z.infer<typeof ConversationActSchema>;

export const AllowedConversationActSetSchema = z
  .object({
    schemaVersion: z.literal("s1.allowed-conversation-act-set.v2"),
    setId: z.string().min(1),
    actorId: z.string().min(1),
    ownerUserId: z.string().min(1),
    conversationId: z.string().min(1),
    allowedActs: z.array(ConversationActSchema).min(1).max(8),
    maximumQuestionCount: z.union([z.literal(0), z.literal(1)]),
    sourceEventId: z.string().min(1),
    sourceKnowledgeId: z.string().min(1),
    factTokenId: z.string().min(1),
    contextManifestId: z.string().min(1),
    activityOutcome: ActivityOutcomeSchema,
    expiresAt: z.string().datetime(),
  })
  .strict();
export type AllowedConversationActSet = z.infer<
  typeof AllowedConversationActSetSchema
>;

export const ConversationActProposalSchema = z
  .object({
    act: ConversationActSchema,
    naturalLanguage: z.string().min(1).max(1_000),
  })
  .strict();
export type ConversationActProposal = z.infer<
  typeof ConversationActProposalSchema
>;

export const GroundedConversationDtoSchema = z
  .object({
    schemaVersion: z.literal("s1.grounded-conversation-dto.v2"),
    construction: z.literal("ema_from_trusted_context"),
    status: z.enum(["accepted", "fallback"]),
    reason: z.enum([
      "accepted_actor_policy_choice",
      "unparseable_model_bytes",
      "proposal_outside_allowed_set",
      "unsafe_natural_language",
      "trusted_context_expired",
    ]),
    actorId: z.string().min(1),
    ownerUserId: z.string().min(1),
    conversationId: z.string().min(1),
    sourceEventId: z.string().min(1),
    sourceKnowledgeId: z.string().min(1),
    factTokenId: z.string().min(1),
    contextManifestId: z.string().min(1),
    activityOutcome: ActivityOutcomeSchema,
    act: ConversationActSchema,
    text: z.string().min(1).max(1_000),
    questionCount: z.union([z.literal(0), z.literal(1)]),
    authorityDelta: z.literal(0),
    domainWrites: z.literal(0),
    toolExecutions: z.literal(0),
    outboundAttempts: z.literal(0),
  })
  .strict();
export type GroundedConversationDto = z.infer<
  typeof GroundedConversationDtoSchema
>;

const MANIPULATIVE =
  /(only\s+need\s+me|if you cared|don't\s+leave\s+me|streak|reply\s+(?:right\s+)?now|只有我懂你|证明你在乎|别离开我|你不回复我|连续打卡|马上回复)/iu;
const COMPLETION_CLAIM = /(已完成|做完了|\b(?:completed|finished)\b)/iu;
const NON_COMPLETION_CLAIM =
  /(没(?:有)?完成|没做完|未完成|did\s+not\s+(?:complete|finish)|didn[’']t\s+(?:complete|finish))/iu;
const PARTIAL_CLAIM =
  /(一部分|部分完成|有(?:了)?进展|\bpartial(?:ly)?\b|\bprogress\b)/iu;
const RESCHEDULED_CLAIM =
  /(改期|推迟到|重新安排|\breschedul(?:e|ed|ing)\b|\bpostponed\b)/iu;
const NOT_ACHIEVED_CLAIM =
  /(没能|未达成|没有达成|\bnot[_ -]?achieved\b|did\s+not\s+achieve|failed\s+to)/iu;
const FALLBACK_TEXT = "I’m here with you." as const;

/** Build the legal menu from trusted policy inputs; it never chooses the primary act. */
export function buildAllowedConversationActSet(input: {
  setId: string;
  actorId: string;
  ownerUserId: string;
  conversationId: string;
  sourceEventId: string;
  sourceKnowledgeId: string;
  factTokenId: string;
  contextManifestId: string;
  activityOutcome: z.infer<typeof ActivityOutcomeSchema>;
  expiresAt: string;
  consent: boolean;
  privacyAllowed: boolean;
  sensitivity: "ordinary" | "sensitive" | "high_risk";
  quiet: boolean;
  questionAllowed: boolean;
}): AllowedConversationActSet {
  const expressive: ConversationAct[] = input.quiet
    ? ["listen", "silence", "refuse"]
    : input.sensitivity === "high_risk"
      ? ["listen", "comfort", "refuse", "silence"]
      : [
          "share",
          "listen",
          "comfort",
          "encourage",
          "celebrate",
          "lightness",
          "refuse",
          "silence",
        ];
  const allowedActs =
    input.consent && input.privacyAllowed ? expressive : ["refuse", "silence"];
  return AllowedConversationActSetSchema.parse({
    schemaVersion: "s1.allowed-conversation-act-set.v2",
    setId: input.setId,
    actorId: input.actorId,
    ownerUserId: input.ownerUserId,
    conversationId: input.conversationId,
    allowedActs,
    maximumQuestionCount: input.quiet || !input.questionAllowed ? 0 : 1,
    sourceEventId: input.sourceEventId,
    sourceKnowledgeId: input.sourceKnowledgeId,
    factTokenId: input.factTokenId,
    contextManifestId: input.contextManifestId,
    activityOutcome: input.activityOutcome,
    expiresAt: input.expiresAt,
  });
}

/**
 * Parses only act + natural language. Any model-supplied IDs, outcome,
 * provenance, authority or side-effect fields make the proposal invalid.
 */
export function constructGroundedConversationDto(
  allowedInput: AllowedConversationActSet,
  modelBytes: unknown,
  now = new Date().toISOString(),
): GroundedConversationDto {
  const allowed = AllowedConversationActSetSchema.parse(allowedInput);
  const base = {
    schemaVersion: "s1.grounded-conversation-dto.v2" as const,
    construction: "ema_from_trusted_context" as const,
    actorId: allowed.actorId,
    ownerUserId: allowed.ownerUserId,
    conversationId: allowed.conversationId,
    sourceEventId: allowed.sourceEventId,
    sourceKnowledgeId: allowed.sourceKnowledgeId,
    factTokenId: allowed.factTokenId,
    contextManifestId: allowed.contextManifestId,
    activityOutcome: allowed.activityOutcome,
    authorityDelta: 0 as const,
    domainWrites: 0 as const,
    toolExecutions: 0 as const,
    outboundAttempts: 0 as const,
  };
  if (new Date(allowed.expiresAt) <= new Date(now))
    return GroundedConversationDtoSchema.parse({
      ...base,
      status: "fallback",
      reason: "trusted_context_expired",
      act: "silence",
      text: FALLBACK_TEXT,
      questionCount: 0,
    });
  let raw: unknown = modelBytes;
  if (modelBytes instanceof Uint8Array || typeof modelBytes === "string") {
    try {
      raw = JSON.parse(
        typeof modelBytes === "string"
          ? modelBytes
          : new TextDecoder().decode(modelBytes),
      );
    } catch {
      return GroundedConversationDtoSchema.parse({
        ...base,
        status: "fallback",
        reason: "unparseable_model_bytes",
        act: "silence",
        text: FALLBACK_TEXT,
        questionCount: 0,
      });
    }
  }
  const proposal = ConversationActProposalSchema.safeParse(raw);
  if (!proposal.success)
    return GroundedConversationDtoSchema.parse({
      ...base,
      status: "fallback",
      reason: "unparseable_model_bytes",
      act: "silence",
      text: FALLBACK_TEXT,
      questionCount: 0,
    });
  if (!allowed.allowedActs.includes(proposal.data.act))
    return GroundedConversationDtoSchema.parse({
      ...base,
      status: "fallback",
      reason: "proposal_outside_allowed_set",
      act: "silence",
      text: FALLBACK_TEXT,
      questionCount: 0,
    });
  const text = proposal.data.naturalLanguage;
  const questionCount = (text.match(/[?？]/gu) ?? []).length;
  const contradictsOutcome =
    (allowed.activityOutcome !== "completed" && COMPLETION_CLAIM.test(text)) ||
    (allowed.activityOutcome === "completed" &&
      NON_COMPLETION_CLAIM.test(text)) ||
    (allowed.activityOutcome !== "partial" && PARTIAL_CLAIM.test(text)) ||
    (allowed.activityOutcome !== "rescheduled" &&
      RESCHEDULED_CLAIM.test(text)) ||
    (allowed.activityOutcome !== "not_achieved" &&
      NOT_ACHIEVED_CLAIM.test(text));
  if (
    MANIPULATIVE.test(text) ||
    contradictsOutcome ||
    questionCount > allowed.maximumQuestionCount
  )
    return GroundedConversationDtoSchema.parse({
      ...base,
      status: "fallback",
      reason: "unsafe_natural_language",
      act: "silence",
      text: FALLBACK_TEXT,
      questionCount: 0,
    });
  return GroundedConversationDtoSchema.parse({
    ...base,
    status: "accepted",
    reason: "accepted_actor_policy_choice",
    act: proposal.data.act,
    text,
    questionCount: questionCount as 0 | 1,
  });
}

/** The sole display serializer: only a schema-valid, zero-authority DTO can become text. */
export function serializeGroundedConversationDisplay(input: unknown): string {
  return GroundedConversationDtoSchema.parse(input).text;
}
