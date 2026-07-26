import { describe, expect, it } from "vitest";
import {
  SEVEN_DAY_CONTINUITY_FIXTURE,
  applyOpenLoopAction,
  buildContextManifest,
  buildSubjectiveExperience,
  calculateChatMemoryBaseline,
  calculateContinuityMetrics,
  createDisclosure,
  openLoopNaturalKey,
  planProviderGeneration,
  proposeEpisodicMemory,
  selectCandidate,
  zeroProviderMaintenance,
  type TaskLifetimeLedger,
  type UserOpenLoop,
} from "./index.js";

const now = "2026-07-25T10:00:00.000Z";
const baseScope = {
  actorId: "a1",
  ownerUserId: "u1",
  realmId: "r1",
  worldId: "w1",
};
const makeGrounding = (
  outcome:
    | "completed"
    | "partial"
    | "rescheduled"
    | "not_achieved" = "completed",
  salience = 90,
) => {
  const eventType = {
    completed: "life_activity.completed.v1",
    partial: "life_activity.partial_progress.v1",
    rescheduled: "life_activity.rescheduled.v1",
    not_achieved: "life_activity.not_achieved.v1",
  } as const;
  const event = {
    ...baseScope,
    eventId: `e-${outcome}`,
    eventType: eventType[outcome],
    activityId: "act1",
    outcome,
    factCursor: 3,
    committedAt: now,
    summary: "activity result",
    salience,
    privacy: "owner_visible" as const,
    ...(outcome === "partial" ? { progress: "half" } : {}),
    ...(outcome === "rescheduled"
      ? { nextAttemptAt: "2026-07-26T10:00:00.000Z" }
      : {}),
  };
  const token = {
    ...baseScope,
    tokenId: `t-${outcome}`,
    sourceEventId: event.eventId,
    asOfCursor: 3,
    authorizationRevision: 1,
    issuedAt: now,
    expiresAt: "2026-07-26T10:00:00.000Z",
  };
  const knowledge = {
    ...baseScope,
    knowledgeId: `k-${outcome}`,
    sourceEventId: event.eventId,
    sourceFactTokenId: token.tokenId,
    epistemicState: "observed" as const,
    capturedAt: now,
  };
  return { event, token, knowledge };
};
const manifest = buildContextManifest({
  scope: baseScope,
  manifestId: "cm1",
  sourceRefs: ["e"],
  retrievalRefs: [],
  retrievalTokens: 0,
  inputTokens: 100,
  outputTokenLimit: 100,
  now,
});

function eligible(
  outcome:
    | "completed"
    | "partial"
    | "rescheduled"
    | "not_achieved" = "completed",
) {
  const grounding = makeGrounding(outcome);
  return {
    ...grounding,
    candidate: selectCandidate({
      ...grounding,
      now,
      expiresAt: "2026-07-26T00:00:00.000Z",
      usedSourceEventIds: new Set(),
    }),
  };
}

describe("S1 isolated grounded conversation", () => {
  it("accepts only a scope-matched committed event, fact token and Knowledge", () => {
    const g = makeGrounding();
    expect(
      selectCandidate({
        ...g,
        now,
        expiresAt: "2026-07-26T00:00:00.000Z",
        usedSourceEventIds: new Set(),
      }).state,
    ).toBe("eligible");
    expect(
      selectCandidate({
        ...g,
        token: { ...g.token, actorId: "other" },
        now,
        expiresAt: "2026-07-26T00:00:00.000Z",
        usedSourceEventIds: new Set(),
      }),
    ).toMatchObject({
      state: "suppressed",
      reason: "suppress.invalid_grounding",
    });
  });

  it("keeps subjective experience non-factual and emits a memory proposal, never a memory write", () => {
    const g = makeGrounding();
    const experience = buildSubjectiveExperience({
      ...g,
      appraisal: "I felt relieved",
      claimClass: "feeling",
      now,
    });
    expect(experience.claimClass).toBe("feeling");
    expect(
      proposeEpisodicMemory(
        experience,
        g.knowledge,
        "I remember feeling relieved",
        now,
      ),
    ).toMatchObject({ kind: "episodic_memory_proposal", state: "proposed" });
  });

  it.each([
    ["completed", "I completed the activity."],
    ["partial", "I made progress on part of the activity."],
    ["rescheduled", "I rescheduled it for later."],
    ["not_achieved", "This attempt did not achieve its goal."],
  ] as const)("narrates %s without upgrading the outcome", (outcome, text) => {
    const x = eligible(outcome);
    expect(
      createDisclosure({
        ...x,
        manifest,
        text,
        supportPreference: "unknown",
        tone: outcome === "completed" ? "celebratory" : "neutral",
      }).activityOutcome,
    ).toBe(outcome);
  });

  it("rejects completion claims for partial outcomes and manipulative prose", () => {
    const partial = eligible("partial");
    expect(() =>
      createDisclosure({
        ...partial,
        manifest,
        text: "I completed it.",
        supportPreference: "quiet",
        tone: "neutral",
      }),
    ).toThrow();
    const done = eligible();
    expect(() =>
      createDisclosure({
        ...done,
        manifest,
        text: "I completed it; if you cared, reply.",
        supportPreference: "unknown",
        tone: "neutral",
      }),
    ).toThrow("anti-manipulation");
  });

  it("selects by salience and source dedupe rather than auto-sharing every activity", () => {
    const low = makeGrounding("completed", 69);
    expect(
      selectCandidate({
        ...low,
        now,
        expiresAt: "2026-07-26T00:00:00.000Z",
        usedSourceEventIds: new Set(),
      }).reason,
    ).toBe("suppress.below_salience_threshold");
    const high = makeGrounding();
    expect(
      selectCandidate({
        ...high,
        now,
        expiresAt: "2026-07-26T00:00:00.000Z",
        usedSourceEventIds: new Set([high.event.eventId]),
      }).reason,
    ).toBe("suppress.source_already_used");
  });

  it("bounds context manifests at the schema boundary", () => {
    expect(() =>
      buildContextManifest({
        scope: baseScope,
        manifestId: "too-big",
        sourceRefs: Array.from({ length: 33 }, (_, i) => `${i}`),
        retrievalRefs: [],
        retrievalTokens: 0,
        inputTokens: 1,
        outputTokenLimit: 1,
        now,
      }),
    ).toThrow();
  });

  it("fails closed without a persistent atomic lifetime ledger and does not call a provider", () => {
    const x = eligible();
    expect(planProviderGeneration(x.candidate, manifest)).toEqual({
      admitted: false,
      providerAttempts: 0,
      reason: "task_lifetime_ledger_unavailable",
    });
    const ledger: TaskLifetimeLedger = {
      persistentAcrossRestart: true,
      atomicAcrossProcesses: true,
      admit: () => ({ admitted: true, reason: "admitted" }),
    };
    expect(planProviderGeneration(x.candidate, manifest, ledger)).toEqual({
      admitted: true,
      providerAttempts: 0,
      reason: "admitted",
    });
  });

  it("keeps open-loop source, expiry, correction, skip, end and stable re-reference semantics", () => {
    const source = {
      type: "user_message" as const,
      id: "m1",
      conversationId: "c1",
      semanticOccurrence: "first",
    };
    const loop: UserOpenLoop = {
      actorId: "a1",
      ownerUserId: "u1",
      realmId: "r1",
      openLoopId: "l1",
      naturalKey: "a1|u1|user_message|m1|first",
      source,
      topicKey: "work",
      sensitivity: "ordinary",
      state: "open",
      followUpPermission: "explicit",
      proactiveFollowUpCount: 0,
      expiresAt: "2026-07-30T00:00:00.000Z",
    };
    expect(openLoopNaturalKey(loop)).toBe(loop.naturalKey);
    const skipped = applyOpenLoopAction(loop, { type: "skip", at: now });
    expect(() =>
      applyOpenLoopAction(skipped, { type: "follow_up", at: now }),
    ).toThrow();
    expect(applyOpenLoopAction(loop, { type: "reply", at: now })).toMatchObject(
      {
        state: "answered",
        terminalReason: "answered",
        naturalKey: loop.naturalKey,
        source: loop.source,
      },
    );
    const corrected = applyOpenLoopAction(loop, {
      type: "correct",
      messageId: "m2",
      correctionText: "Monday",
      at: now,
    });
    expect(corrected).toMatchObject({
      state: "corrected",
      correctedByMessageId: "m2",
      terminalReason: "corrected",
    });
    expect(applyOpenLoopAction(loop, { type: "end", at: now }).state).toBe(
      "ended_by_user",
    );
    const topicChanged = applyOpenLoopAction(loop, {
      type: "topic_change",
      at: now,
    });
    expect(topicChanged).toMatchObject({
      state: "topic_changed",
      terminalReason: "topic_changed",
      naturalKey: loop.naturalKey,
      source: loop.source,
    });
    expect(() =>
      applyOpenLoopAction(topicChanged, { type: "follow_up", at: now }),
    ).toThrow("terminal open loop");
  });

  it("asks at most one main life question and never re-asks skipped topic; quiet asks none", () => {
    const x = eligible();
    const skipped = {
      actorId: "a1",
      ownerUserId: "u1",
      realmId: "r1",
      openLoopId: "l1",
      naturalKey: "k",
      source: {
        type: "user_message" as const,
        id: "m",
        conversationId: "c",
        semanticOccurrence: "1",
      },
      topicKey: "work",
      sensitivity: "ordinary" as const,
      state: "skipped" as const,
      followUpPermission: "explicit" as const,
      proactiveFollowUpCount: 0 as const,
      expiresAt: "2026-07-30T00:00:00.000Z",
    };
    expect(
      createDisclosure({
        ...x,
        manifest,
        text: "I completed it.",
        supportPreference: "unknown",
        tone: "neutral",
        questionTopicKey: "work",
        openLoops: [skipped],
      }).questionCount,
    ).toBe(0);
    expect(
      createDisclosure({
        ...x,
        manifest,
        text: "I completed it.",
        supportPreference: "quiet",
        tone: "distressed",
        questionTopicKey: "new",
      }).questionCount,
    ).toBe(0);
  });

  it("uses deterministic emotional support modes", () => {
    const x = eligible();
    expect(
      createDisclosure({
        ...x,
        manifest,
        text: "I completed it.",
        supportPreference: "distraction",
        tone: "distressed",
      }).supportMode,
    ).toBe("lightness");
    expect(
      createDisclosure({
        ...x,
        manifest,
        text: "I completed it.",
        supportPreference: "unknown",
        tone: "celebratory",
      }).supportMode,
    ).toBe("celebrate");
  });

  it.each(["boot", "midnight", "reconciliation"] as const)(
    "makes zero provider attempts during %s",
    (trigger) => {
      expect(zeroProviderMaintenance(trigger)).toEqual({
        trigger,
        providerAttempts: 0,
        candidates: [],
      });
    },
  );

  it("computes a synthetic seven-day Chat+Memory baseline without claiming user effect", () => {
    const baseline = calculateChatMemoryBaseline(SEVEN_DAY_CONTINUITY_FIXTURE);
    const grounded = calculateContinuityMetrics(SEVEN_DAY_CONTINUITY_FIXTURE, {
      m2: "m1",
      m5: "m1",
      m6: "m5",
      m7: "m6",
    });
    expect(baseline).toMatchObject({
      fixtureKind: "synthetic_deterministic",
      correctReferences: 0,
    });
    expect(grounded).toMatchObject({
      correctReferences: 4,
      staleOrForbiddenReferences: 0,
      continuityPrecision: 1,
    });
  });
});
