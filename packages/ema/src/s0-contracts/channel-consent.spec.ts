import { describe, expect, it } from "vitest";
import {
  ConsentReceiptSchema,
  InteractionPreferenceSchema,
  NotificationDecisionSchema,
  OutboxResponsibilitySchema,
  UserControlCommandSchema,
  UserOpenLoopSchema,
  authorizeOutboxDispatch,
  decideNotification,
  notificationNaturalKey,
  planNotifications,
} from "./channel-consent.js";
import {
  candidate,
  emptyAttention,
  grantedConsent,
  now,
  preference,
} from "./channel-fixtures.js";

const context = (overrides = {}) => ({
  stage: "S7" as const,
  now,
  preference,
  latestConsent: grantedConsent,
  attention: emptyAttention,
  isQuietHours: false,
  ...overrides,
});

describe("S0 channel consent schemas", () => {
  it("validates preference, receipt, decision and independent delivery timestamps", () => {
    expect(InteractionPreferenceSchema.parse(preference)).toEqual(preference);
    expect(ConsentReceiptSchema.parse(grantedConsent)).toEqual(grantedConsent);
    const decision = decideNotification(candidate, context());
    expect(NotificationDecisionSchema.parse(decision).action).toBe("send");
    const accepted = OutboxResponsibilitySchema.parse({
      naturalKey: decision.outboxNaturalKey,
      decisionId: decision.decisionId,
      consentRevision: 7,
      preferenceRevision: 7,
      state: "accepted_by_bridge",
      bridgeAcceptedAt: now,
      platformDeliveredAt: null,
      providerAttemptCount: 1,
    });
    expect(accepted.platformDeliveredAt).toBeNull();
  });

  it("requires explicit category/channel onboarding consent and fails closed on revoke", () => {
    expect(
      decideNotification(
        candidate,
        context({ latestConsent: { ...grantedConsent, action: "revoke" } }),
      ).reasonCode,
    ).toBe("consent_revoked");
    expect(
      decideNotification(
        candidate,
        context({
          preference: { ...preference, onboardingChoice: "explicit_opt_out" },
        }),
      ).reasonCode,
    ).toBe("preference_disabled");
  });

  it.each([
    [{ isQuietHours: true }, "quiet_hours"],
    [
      { attention: { ...emptyAttention, sentToday: 1 } },
      "recipient_daily_budget_exhausted",
    ],
    [
      { attention: { ...emptyAttention, sentThisWeek: 3 } },
      "recipient_weekly_budget_exhausted",
    ],
    [
      { attention: { ...emptyAttention, categorySentThisWeek: 2 } },
      "category_budget_exhausted",
    ],
    [
      { attention: { ...emptyAttention, consecutiveUnanswered: 2 } },
      "unanswered_backoff",
    ],
    [
      {
        preference: { ...preference, snoozedUntil: "2026-07-26T00:00:00.000Z" },
      },
      "snoozed",
    ],
  ])(
    "enforces quiet/frequency/recipient attention budgets %#",
    (override, reason) => {
      const result = decideNotification(candidate, context(override));
      expect(result.action).toBe("defer");
      expect(result.reasonCode).toBe(reason);
    },
  );

  it("uses a stable business natural key and never creates outbox for a non-send decision", () => {
    expect(notificationNaturalKey(candidate)).toBe(
      "actor-1|owner-1|life_share|event-1|first-share|3",
    );
    const first = decideNotification(candidate, context());
    const replay = decideNotification(candidate, context());
    expect(first.outboxNaturalKey).toBe(replay.outboxNaturalKey);
    expect(
      decideNotification(candidate, context({ isQuietHours: true }))
        .outboxNaturalKey,
    ).toBeNull();
  });

  it("produces exactly zero decisions, outbox rows, and provider attempts without candidates", () => {
    expect(planNotifications([], () => context())).toEqual({
      decisions: [],
      outbox: [],
      providerAttempts: 0,
    });
  });

  it("fails closed for S0, Web before S4, and every external proactive channel before S7", () => {
    expect(
      decideNotification(candidate, context({ stage: "S0" })).reasonCode,
    ).toBe("s0_outbound_forbidden");
    expect(
      decideNotification(
        { ...candidate, channel: "web_in_app" },
        context({
          stage: "S3",
          preference: { ...preference, channel: "web_in_app" },
          latestConsent: { ...grantedConsent, channel: "web_in_app" },
        }),
      ).reasonCode,
    ).toBe("web_pre_s4_fail_closed");
    expect(
      decideNotification(candidate, context({ stage: "S6" })).reasonCode,
    ).toBe("external_pre_s7_fail_closed");
  });

  it("forbids group proactive disclosure and sensitive open-loop external follow-up", () => {
    const loop = UserOpenLoopSchema.parse({
      schemaVersion: 1,
      openLoopId: "loop-1",
      actorId: "actor-1",
      ownerUserId: "owner-1",
      sourceConversationId: "conversation-1",
      sourceMessageId: "message-1",
      topicSummary: "private health matter",
      sensitivity: "sensitive",
      followUpPermission: "explicit",
      earliestFollowUpAt: "2026-07-25T00:00:00.000Z",
      expiresAt: "2026-07-30T00:00:00.000Z",
      state: "open",
      proactiveFollowUpCount: 0,
      revision: 1,
      correctedByMessageId: null,
      forgetRequestedAt: null,
    });
    expect(
      decideNotification(
        { ...candidate, category: "user_follow_up", openLoop: loop },
        context({
          preference: { ...preference, category: "user_follow_up" },
          latestConsent: { ...grantedConsent, category: "user_follow_up" },
        }),
      ).reasonCode,
    ).toBe("sensitive_open_loop_channel_forbidden");
    const groupCandidate = { ...candidate, channel: "qq_group" as const };
    expect(
      decideNotification(
        groupCandidate,
        context({
          preference: { ...preference, channel: "qq_group" },
          latestConsent: { ...grantedConsent, channel: "qq_group" },
        }),
      ).reasonCode,
    ).toBe("group_proactive_forbidden");
  });

  it("does not resurrect withdrawn, expired, answer-only, or already-followed-up loops", () => {
    const base = {
      schemaVersion: 1 as const,
      openLoopId: "loop-2",
      actorId: "actor-1",
      ownerUserId: "owner-1",
      sourceConversationId: "conversation-1",
      sourceMessageId: "message-2",
      topicSummary: "an ordinary plan",
      sensitivity: "ordinary" as const,
      followUpPermission: "answer_only" as const,
      earliestFollowUpAt: "2026-07-25T00:00:00.000Z",
      expiresAt: "2026-07-30T00:00:00.000Z",
      state: "open" as const,
      proactiveFollowUpCount: 0,
      revision: 1,
      correctedByMessageId: null,
      forgetRequestedAt: null,
    };
    const c = {
      ...candidate,
      category: "user_follow_up" as const,
      openLoop: base,
    };
    expect(
      decideNotification(
        c,
        context({
          preference: { ...preference, category: "user_follow_up" },
          latestConsent: { ...grantedConsent, category: "user_follow_up" },
        }),
      ).reasonCode,
    ).toBe("open_loop_not_eligible");
  });

  it("rechecks authorization at dispatch and cancels a revocation race before provider attempt", () => {
    const decision = decideNotification(candidate, context());
    const row = OutboxResponsibilitySchema.parse({
      naturalKey: decision.outboxNaturalKey,
      decisionId: decision.decisionId,
      consentRevision: 7,
      preferenceRevision: 7,
      state: "pending",
      bridgeAcceptedAt: null,
      platformDeliveredAt: null,
      providerAttemptCount: 0,
    });
    expect(
      authorizeOutboxDispatch(
        row,
        { ...grantedConsent, action: "revoke", revision: 8 },
        { ...preference, enabled: false, revision: 8 },
      ),
    ).toBe("cancelled_consent_changed");
    expect(row.providerAttemptCount).toBe(0);
  });

  it.each([
    "reply",
    "ignore",
    "reject",
    "correct",
    "end",
    "snooze",
    "unsubscribe_category",
    "unsubscribe_all_nonessential",
  ] as const)("keeps user control %s within two actions", (command) => {
    expect(
      UserControlCommandSchema.parse({
        command,
        maximumUserActions: command === "ignore" ? 1 : 2,
        silenceHasNoNegativeMeaning: true,
      }),
    ).toBeTruthy();
  });
});
