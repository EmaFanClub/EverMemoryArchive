import type {
  ConsentReceipt,
  InteractionPreference,
  NotificationCandidate,
  AttentionSnapshot,
} from "./channel-consent.js";

export const now = "2026-07-25T12:00:00.000Z";
export const grantedConsent: ConsentReceipt = {
  schemaVersion: 1,
  receiptId: "receipt-7",
  ownerUserId: "owner-1",
  category: "life_share",
  channel: "qq_private",
  action: "grant",
  revision: 7,
  occurredAt: now,
  source: "onboarding",
  idempotencyKey: "consent:owner-1:life_share:qq:7",
};
export const preference: InteractionPreference = {
  schemaVersion: 1,
  ownerUserId: "owner-1",
  category: "life_share",
  channel: "qq_private",
  enabled: true,
  onboardingChoice: "explicit_opt_in",
  quietHours: {
    startLocal: "22:00",
    endLocal: "08:00",
    timeZone: "Asia/Shanghai",
  },
  frequency: "quiet",
  snoozedUntil: null,
  snoozeUntilUserContacts: false,
  revision: 7,
  updatedAt: now,
};
export const candidate: NotificationCandidate = {
  candidateId: "candidate-1",
  actorId: "actor-1",
  ownerUserId: "owner-1",
  category: "life_share",
  channel: "qq_private",
  conversationId: "conversation-1",
  sourceRef: "event-1",
  semanticOccurrence: "first-share",
  policyRevision: 3,
  factToken: "fact-10",
  privacy: "ordinary",
  expiresAt: "2026-07-26T12:00:00.000Z",
};
export const emptyAttention: AttentionSnapshot = {
  sentToday: 0,
  sentThisWeek: 0,
  categorySentThisWeek: 0,
  consecutiveUnanswered: 0,
  lastOrdinarySentAt: null,
};
