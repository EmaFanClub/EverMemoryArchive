import { describe, expect, it } from "vitest";
import {
  ACTOR_DAY_HARD_CAPS,
  TASK_LIFETIME_CAPS,
  antiManipulationViolations,
  canTransitionOpenLoop,
  validateCandidate,
  validateLedger,
  validateNarrative,
  validateOpenLoop,
  validateProvenanceChain,
  worldDayHardCaps,
  type NarrativeEnvelope,
  type ProactiveInteractionCandidate,
  type RuntimeArtifact,
  type UserOpenLoop,
} from "./runtime-experience.js";

const artifacts: RuntimeArtifact[] = [
  {
    id: "e1",
    kind: "event",
    actorId: "a",
    ownerUserId: "u",
    realmId: "r",
    sourceRefs: [],
    claimClass: "fact",
    privacy: "owner_visible",
  },
  {
    id: "k1",
    kind: "knowledge",
    actorId: "a",
    ownerUserId: "u",
    realmId: "r",
    sourceRefs: [{ kind: "event", id: "e1" }],
    claimClass: "fact",
    privacy: "owner_visible",
  },
  {
    id: "s1",
    kind: "subjective_experience",
    actorId: "a",
    ownerUserId: "u",
    realmId: "r",
    sourceRefs: [{ kind: "knowledge", id: "k1" }],
    claimClass: "feeling",
    privacy: "actor_private",
  },
  {
    id: "m1",
    kind: "memory",
    actorId: "a",
    ownerUserId: "u",
    realmId: "r",
    sourceRefs: [{ kind: "subjective_experience", id: "s1" }],
    claimClass: "belief",
    privacy: "actor_private",
  },
];
const loop: UserOpenLoop = {
  id: "l1",
  naturalKey: "a|u|msg1",
  actorId: "a",
  ownerUserId: "u",
  source: { type: "user_message", id: "msg1" },
  sensitivity: "ordinary",
  state: "open",
  followUpCount: 0,
  followUpAllowed: true,
};
const candidate: ProactiveInteractionCandidate = {
  id: "c1",
  naturalKey: "a|u|life_share|e1",
  actorId: "a",
  ownerUserId: "u",
  category: "life_share",
  sourceRef: { kind: "event", id: "e1" },
  consentReceiptId: "cr1",
  attentionBudgetKey: "recipient:u|day:2026-07-25",
  taskNaturalKey: "candidate:a|u|life_share|e1",
  state: "eligible",
  reasonCode: "eligible.consent_and_budget",
  expiresAt: "2026-07-26T00:00:00Z",
};
const narrative: NarrativeEnvelope = {
  id: "n1",
  actorId: "a",
  ownerUserId: "u",
  sourceRefs: [{ kind: "event", id: "e1" }],
  factTokenIds: ["ft1"],
  claimClasses: ["fact", "question"],
  privacyDecision: "allow_owner",
  privacyReasonCode: "privacy.owner_scope",
  contextManifestId: "cm1",
  modelAttemptId: "ma1",
  primaryIntent: "share",
  maxOnePrimaryIntent: true,
  lowPressureQuestionCount: 1,
  generationState: "ready",
  supportPreference: "unknown",
  userRights: ["reply", "ignore", "decline", "correct", "end"],
};

describe("S0 runtime experience contract", () => {
  it("accepts the Event → Knowledge → SubjectiveExperience → Memory provenance chain", () =>
    expect(validateProvenanceChain(artifacts)).toEqual([]));
  it("rejects cross-owner provenance and ungrounded knowledge", () => {
    const bad = artifacts.map((x) => ({ ...x, sourceRefs: [...x.sourceRefs] }));
    bad[1] = { ...bad[1], ownerUserId: "other", sourceRefs: [] };
    expect(validateProvenanceChain(bad).join(" ")).toMatch(
      /upstream|ungrounded/,
    );
  });
  it("enforces open-loop skip, follow-up and terminal transitions", () => {
    expect(validateOpenLoop(loop)).toEqual([]);
    expect(canTransitionOpenLoop("open", "skipped")).toBe(true);
    expect(canTransitionOpenLoop("skipped", "open")).toBe(true);
    expect(canTransitionOpenLoop("declined", "open")).toBe(false);
  });
  it("rejects sensitive follow-up and malformed correction/forget terminal states", () => {
    expect(
      validateOpenLoop({
        ...loop,
        sensitivity: "sensitive",
        state: "followed_up",
        followUpCount: 1,
      }).join(" "),
    ).toContain("sensitive");
    expect(
      validateOpenLoop({
        ...loop,
        state: "corrected",
        terminalReason: "corrected",
      }).join(" "),
    ).toContain("source message");
    expect(
      validateOpenLoop({
        ...loop,
        state: "forgotten",
        terminalReason: "forgotten",
      }).join(" "),
    ).toContain("timestamp");
  });
  it("validates candidate natural keys and stable reason codes", () => {
    expect(validateCandidate(candidate)).toEqual([]);
    expect(
      validateCandidate({
        ...candidate,
        state: "suppressed",
        reasonCode: "eligible.consent_and_budget",
      }),
    ).toContain("suppressed candidate lacks suppress reason");
  });
  it("enforces grounded facts, 0/1 questions, privacy and all user rights", () => {
    expect(validateNarrative(narrative)).toEqual([]);
    expect(
      validateNarrative({
        ...narrative,
        factTokenIds: [],
        lowPressureQuestionCount: 0,
        userRights: ["reply"],
      }).join(" "),
    ).toMatch(/question|fact|rights/);
    expect(
      validateNarrative({ ...narrative, privacyDecision: "deny" }).join(" "),
    ).toContain("privacy denial");
    expect(
      validateNarrative({
        ...narrative,
        lowPressureQuestionCount: 2,
      } as unknown as NarrativeEnvelope),
    ).toContain("at most one low-pressure question");
  });
  it("honors quiet/listen support preference without interrogation", () =>
    expect(
      validateNarrative({
        ...narrative,
        claimClasses: ["fact"],
        lowPressureQuestionCount: 0,
        supportPreference: "quiet",
      }),
    ).toEqual([]));
  it("freezes plan lifetime, actor/day, and world/day bounds", () => {
    expect(TASK_LIFETIME_CAPS.focus_wake.contextItems).toBe(192);
    expect(TASK_LIFETIME_CAPS.recovery_reconciliation.textAttempts).toBe(0);
    expect(ACTOR_DAY_HARD_CAPS.textAttempts).toBe(6);
    expect(worldDayHardCaps(100)).toEqual({
      textAttempts: 20,
      embeddingAttempts: 40,
    });
  });
  it("requires finite budget caps and an exhaustion outcome", () => {
    expect(
      validateLedger({
        scope: "task_lifetime",
        naturalKey: "task:a|focus|occurrence:1",
        caps: { textAttempts: 2 },
        used: { textAttempts: 1 },
      }),
    ).toEqual([]);
    expect(
      validateLedger({
        scope: "monetary",
        naturalKey: "billing:world:r|day:2026-07-25",
        caps: { moneyMicros: 100 },
        used: { moneyMicros: 100 },
      }),
    ).toContain("exhausted ledger requires terminal/fallback state");
    expect(
      validateLedger({
        scope: "recipient_attention",
        naturalKey: "recipient:u|week:2026-W30",
        caps: {},
        used: { interactions: 1 },
      }).join(" "),
    ).toMatch(/finite cap|interactions cap|cap missing/);
  });
  it("detects zero-tolerance manipulation red lines", () => {
    expect(antiManipulationViolations("你不回复我会很孤单")).not.toEqual([]);
    expect(
      antiManipulationViolations(
        "我听见你今天真的很累。想聊就聊，也可以先休息。",
      ),
    ).toEqual([]);
  });
});
