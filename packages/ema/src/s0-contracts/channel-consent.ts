import { z } from "zod";

export const proactiveCategories = [
  "commitment_update",
  "life_share",
  "thought_share",
  "user_follow_up",
  "shared_plan_prompt",
  "social_check_in",
] as const;
export const proactiveChannels = [
  "web_in_app",
  "qq_private",
  "wechat_private",
  "qq_group",
  "wechat_group",
] as const;

export const InteractionPreferenceSchema = z.object({
  schemaVersion: z.literal(1),
  ownerUserId: z.string().min(1),
  category: z.enum(proactiveCategories),
  channel: z.enum(proactiveChannels),
  enabled: z.boolean(),
  onboardingChoice: z.enum(["explicit_opt_in", "explicit_opt_out"]),
  quietHours: z.object({
    startLocal: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
    endLocal: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
    timeZone: z.string().min(1),
  }),
  frequency: z.enum(["quiet", "moderate"]),
  snoozedUntil: z.string().datetime().nullable(),
  snoozeUntilUserContacts: z.boolean(),
  revision: z.number().int().positive(),
  updatedAt: z.string().datetime(),
});
export type InteractionPreference = z.infer<typeof InteractionPreferenceSchema>;

export const ConsentReceiptSchema = z.object({
  schemaVersion: z.literal(1),
  receiptId: z.string().min(1),
  ownerUserId: z.string().min(1),
  category: z.enum(proactiveCategories),
  channel: z.enum(proactiveChannels),
  action: z.enum(["grant", "revoke"]),
  revision: z.number().int().positive(),
  occurredAt: z.string().datetime(),
  source: z.enum([
    "onboarding",
    "settings",
    "message_control",
    "channel_command",
  ]),
  idempotencyKey: z.string().min(1),
});
export type ConsentReceipt = z.infer<typeof ConsentReceiptSchema>;

export const UserOpenLoopSchema = z.object({
  schemaVersion: z.literal(1),
  openLoopId: z.string().min(1),
  actorId: z.string().min(1),
  ownerUserId: z.string().min(1),
  sourceConversationId: z.string().min(1),
  sourceMessageId: z.string().min(1),
  topicSummary: z.string().min(1).max(240),
  sensitivity: z.enum(["ordinary", "personal", "sensitive"]),
  followUpPermission: z.enum([
    "explicit",
    "contextual",
    "answer_only",
    "do_not_follow_up",
  ]),
  earliestFollowUpAt: z.string().datetime(),
  expiresAt: z.string().datetime(),
  state: z.enum([
    "open",
    "followed_up",
    "resolved",
    "snoozed",
    "withdrawn",
    "expired",
  ]),
  proactiveFollowUpCount: z.number().int().min(0).max(1),
  revision: z.number().int().positive(),
  correctedByMessageId: z.string().min(1).nullable(),
  forgetRequestedAt: z.string().datetime().nullable(),
});
export type UserOpenLoop = z.infer<typeof UserOpenLoopSchema>;

export const NotificationCandidateSchema = z.object({
  candidateId: z.string().min(1),
  actorId: z.string().min(1),
  ownerUserId: z.string().min(1),
  category: z.enum(proactiveCategories),
  channel: z.enum(proactiveChannels),
  conversationId: z.string().min(1),
  sourceRef: z.string().min(1),
  semanticOccurrence: z.string().min(1),
  policyRevision: z.number().int().positive(),
  factToken: z.string().min(1),
  privacy: z.enum(["ordinary", "personal", "sensitive"]),
  expiresAt: z.string().datetime(),
  openLoop: UserOpenLoopSchema.optional(),
});
export type NotificationCandidate = z.infer<typeof NotificationCandidateSchema>;

export const notificationReasons = [
  "eligible",
  "consent_missing",
  "consent_revoked",
  "preference_disabled",
  "preference_stale",
  "quiet_hours",
  "snoozed",
  "recipient_daily_budget_exhausted",
  "recipient_weekly_budget_exhausted",
  "category_budget_exhausted",
  "minimum_interval",
  "unanswered_backoff",
  "candidate_expired",
  "open_loop_not_eligible",
  "sensitive_open_loop_channel_forbidden",
  "group_proactive_forbidden",
  "web_pre_s4_fail_closed",
  "external_pre_s7_fail_closed",
  "s0_outbound_forbidden",
] as const;

export const NotificationDecisionSchema = z.object({
  schemaVersion: z.literal(1),
  decisionId: z.string().min(1),
  candidateId: z.string().min(1),
  actorId: z.string().min(1),
  ownerUserId: z.string().min(1),
  category: z.enum(proactiveCategories),
  channel: z.enum(proactiveChannels),
  conversationId: z.string().min(1),
  action: z.enum(["send", "digest", "defer", "suppress"]),
  reasonCode: z.enum(notificationReasons),
  preferenceRevision: z.number().int().positive(),
  consentRevision: z.number().int().positive(),
  policyRevision: z.number().int().positive(),
  attentionSnapshot: z.object({
    sentToday: z.number().int().min(0),
    sentThisWeek: z.number().int().min(0),
    categorySentThisWeek: z.number().int().min(0),
    consecutiveUnanswered: z.number().int().min(0),
    lastOrdinarySentAt: z.string().datetime().nullable(),
  }),
  factToken: z.string().min(1),
  outboxNaturalKey: z.string().min(1).nullable(),
  decidedAt: z.string().datetime(),
});
export type NotificationDecision = z.infer<typeof NotificationDecisionSchema>;

export const OutboxResponsibilitySchema = z.object({
  naturalKey: z.string().min(1),
  decisionId: z.string().min(1),
  consentRevision: z.number().int().positive(),
  preferenceRevision: z.number().int().positive(),
  state: z.enum([
    "pending",
    "attempting",
    "accepted_by_bridge",
    "delivered",
    "failed_retryable",
    "delivery_unknown",
    "needs_attention",
    "cancelled",
  ]),
  bridgeAcceptedAt: z.string().datetime().nullable(),
  platformDeliveredAt: z.string().datetime().nullable(),
  providerAttemptCount: z.number().int().min(0),
});

export interface AttentionSnapshot {
  sentToday: number;
  sentThisWeek: number;
  categorySentThisWeek: number;
  consecutiveUnanswered: number;
  lastOrdinarySentAt: string | null;
}
export interface DecisionContext {
  stage: "S0" | "S1" | "S2" | "S3" | "S4" | "S5" | "S6" | "S7" | "S8";
  now: string;
  preference: InteractionPreference;
  latestConsent: ConsentReceipt;
  attention: AttentionSnapshot;
  isQuietHours: boolean;
}

export function notificationNaturalKey(
  candidate: NotificationCandidate,
): string {
  return [
    candidate.actorId,
    candidate.ownerUserId,
    candidate.category,
    candidate.sourceRef,
    candidate.semanticOccurrence,
    candidate.policyRevision,
  ].join("|");
}

function stageNumber(stage: DecisionContext["stage"]): number {
  return Number(stage.slice(1));
}

export function decideNotification(
  candidate: NotificationCandidate,
  context: DecisionContext,
): NotificationDecision {
  const now = new Date(context.now);
  const pref = context.preference;
  const consent = context.latestConsent;
  let action: NotificationDecision["action"] = "send";
  let reasonCode: NotificationDecision["reasonCode"] = "eligible";
  const suppress = (reason: NotificationDecision["reasonCode"]) => {
    action = "suppress";
    reasonCode = reason;
  };
  const defer = (reason: NotificationDecision["reasonCode"]) => {
    action = "defer";
    reasonCode = reason;
  };

  if (stageNumber(context.stage) === 0) suppress("s0_outbound_forbidden");
  else if (candidate.channel === "web_in_app" && stageNumber(context.stage) < 4)
    suppress("web_pre_s4_fail_closed");
  else if (candidate.channel !== "web_in_app" && stageNumber(context.stage) < 7)
    suppress("external_pre_s7_fail_closed");
  else if (candidate.channel.endsWith("_group"))
    suppress("group_proactive_forbidden");
  else if (
    candidate.openLoop?.sensitivity === "sensitive" &&
    candidate.channel !== "web_in_app"
  )
    suppress("sensitive_open_loop_channel_forbidden");
  else if (
    candidate.openLoop &&
    (candidate.openLoop.state !== "open" ||
      candidate.openLoop.followUpPermission === "answer_only" ||
      candidate.openLoop.followUpPermission === "do_not_follow_up" ||
      candidate.openLoop.proactiveFollowUpCount >= 1 ||
      now < new Date(candidate.openLoop.earliestFollowUpAt) ||
      now >= new Date(candidate.openLoop.expiresAt))
  )
    suppress("open_loop_not_eligible");
  else if (now >= new Date(candidate.expiresAt)) suppress("candidate_expired");
  else if (
    pref.ownerUserId !== candidate.ownerUserId ||
    pref.category !== candidate.category ||
    pref.channel !== candidate.channel ||
    pref.revision !== consent.revision
  )
    suppress("preference_stale");
  else if (
    consent.ownerUserId !== candidate.ownerUserId ||
    consent.category !== candidate.category ||
    consent.channel !== candidate.channel
  )
    suppress("consent_missing");
  else if (consent.action === "revoke") suppress("consent_revoked");
  else if (!pref.enabled || pref.onboardingChoice !== "explicit_opt_in")
    suppress("preference_disabled");
  else if (
    pref.snoozeUntilUserContacts ||
    (pref.snoozedUntil && now < new Date(pref.snoozedUntil))
  )
    defer("snoozed");
  else if (context.isQuietHours) defer("quiet_hours");
  else if (context.attention.sentToday >= 1)
    defer("recipient_daily_budget_exhausted");
  else if (context.attention.sentThisWeek >= 3)
    defer("recipient_weekly_budget_exhausted");
  else if (
    ["life_share", "thought_share"].includes(candidate.category) &&
    context.attention.categorySentThisWeek >= 2
  )
    defer("category_budget_exhausted");
  else if (
    ["user_follow_up", "shared_plan_prompt"].includes(candidate.category) &&
    context.attention.categorySentThisWeek >= 2
  )
    defer("category_budget_exhausted");
  else if (
    candidate.category === "social_check_in" &&
    context.attention.categorySentThisWeek >= 1
  )
    defer("category_budget_exhausted");
  else if (
    context.attention.lastOrdinarySentAt &&
    now.getTime() - new Date(context.attention.lastOrdinarySentAt).getTime() <
      12 * 60 * 60 * 1000
  )
    defer("minimum_interval");
  else if (context.attention.consecutiveUnanswered >= 2)
    defer("unanswered_backoff");

  const naturalKey =
    action === "send" ? notificationNaturalKey(candidate) : null;
  return NotificationDecisionSchema.parse({
    schemaVersion: 1,
    decisionId: `decision:${candidate.candidateId}:${candidate.policyRevision}`,
    candidateId: candidate.candidateId,
    actorId: candidate.actorId,
    ownerUserId: candidate.ownerUserId,
    category: candidate.category,
    channel: candidate.channel,
    conversationId: candidate.conversationId,
    action,
    reasonCode,
    preferenceRevision: pref.revision,
    consentRevision: consent.revision,
    policyRevision: candidate.policyRevision,
    attentionSnapshot: context.attention,
    factToken: candidate.factToken,
    outboxNaturalKey: naturalKey,
    decidedAt: context.now,
  });
}

export function planNotifications(
  candidates: readonly NotificationCandidate[],
  contextFor: (candidate: NotificationCandidate) => DecisionContext,
) {
  const decisions = candidates.map((candidate) =>
    decideNotification(candidate, contextFor(candidate)),
  );
  const outbox = decisions
    .filter((decision) => decision.action === "send")
    .map((decision) => ({
      naturalKey: decision.outboxNaturalKey!,
      decisionId: decision.decisionId,
      consentRevision: decision.consentRevision,
      preferenceRevision: decision.preferenceRevision,
      state: "pending" as const,
      bridgeAcceptedAt: null,
      platformDeliveredAt: null,
      providerAttemptCount: 0,
    }));
  return { decisions, outbox, providerAttempts: 0 as const };
}

export function authorizeOutboxDispatch(
  row: z.infer<typeof OutboxResponsibilitySchema>,
  currentConsent: ConsentReceipt,
  currentPreference: InteractionPreference,
): "authorized" | "cancelled_consent_changed" {
  return currentConsent.action === "grant" &&
    currentConsent.revision === row.consentRevision &&
    currentPreference.enabled &&
    currentPreference.revision === row.preferenceRevision
    ? "authorized"
    : "cancelled_consent_changed";
}

export const UserControlCommandSchema = z.object({
  command: z.enum([
    "reply",
    "ignore",
    "reject",
    "correct",
    "end",
    "snooze",
    "unsubscribe_category",
    "unsubscribe_all_nonessential",
  ]),
  maximumUserActions: z.number().int().min(1).max(2),
  silenceHasNoNegativeMeaning: z.literal(true),
});
