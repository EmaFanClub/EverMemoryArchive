import { describe, expect, it, vi } from "vitest";
import {
  G2ProductionService,
  type G2ProductionStore,
} from "./g2-production.js";

const scope = {
  ownerId: 1,
  actorId: 1,
  realmId: "r",
  worldId: "w",
  authorityEpoch: 1,
  privacyRevision: 1,
  bindingRevision: 1,
  bindingToken: "binding",
};
function store(overrides: Partial<G2ProductionStore> = {}): G2ProductionStore {
  return {
    migrate: vi.fn(),
    setConsent: vi.fn(),
    peek: vi.fn(async () => ({
      taskKey: "",
      consentRevision: "rev",
      read: scope,
    })),
    reserve: vi.fn(async () => ({
      taskKey: "task",
      consentRevision: "rev",
      read: scope,
    })),
    beginAttempt: vi.fn(async () => true),
    settle: vi.fn(),
    ...overrides,
  };
}
const page = (facts: unknown[]) => ({
  facts,
  snapshot: {
    asOf: 1,
    factCursor: facts.length,
    authorityEpoch: 1,
    privacyRevision: 1,
    factSnapshotToken: "signed",
  },
});
const fact = {
  eventId: "event",
  activityId: 1,
  outcome: "completed",
  state: "current",
  summary: "完成整理",
  occurredAt: 1,
  committedAt: 1,
  factCursor: 1,
  privacy: "owner_visible",
  knowledgeId: "knowledge",
};
const request = {
  ownerId: 1,
  actorId: 1,
  clickId: "click",
  surface: "webui" as const,
};

describe("G2 production user-pull containment", () => {
  it("performs zero model attempts when canonical read has no eligible fact", async () => {
    const model = { generate: vi.fn() },
      s = store();
    const result = await new G2ProductionService(
      s,
      { readVerifiedFacts: vi.fn(async () => page([]) as never) },
      model,
    ).request(request);
    expect(result).toMatchObject({
      status: "suppressed",
      providerAttempts: 0,
      reason: "no_eligible_fact",
    });
    expect(model.generate).not.toHaveBeenCalled();
    expect(s.reserve).not.toHaveBeenCalled();
  });
  it("forces one side-effect-free tool, zero questions and a request output hard max", async () => {
    const model = {
      generate: vi.fn(async () => ({
        role: "assistant",
        contents: [
          {
            type: "tool_call",
            toolCallId: "1",
            name: "present_grounded_activity",
            arguments: { text: "整理顺利完成。" },
          },
        ],
      })),
    };
    const result = await new G2ProductionService(
      store(),
      { readVerifiedFacts: vi.fn(async () => page([fact]) as never) },
      model,
      128,
    ).request(request);
    expect(result).toEqual({
      status: "ok",
      providerAttempts: 1,
      reason: "grounded",
      text: "整理顺利完成。",
    });
    expect(model.generate).toHaveBeenCalledTimes(1);
    expect(model.generate.mock.calls[0][0]).toMatchObject({
      maxTokens: 128,
      toolChoice: { type: "tool", name: "present_grounded_activity" },
    });
    expect(model.generate.mock.calls[0][0].tools).toHaveLength(1);
  });
  it("rechecks consent/kill controls immediately before the only attempt", async () => {
    const model = { generate: vi.fn() },
      s = store({ beginAttempt: vi.fn(async () => false) });
    const result = await new G2ProductionService(
      s,
      { readVerifiedFacts: vi.fn(async () => page([fact]) as never) },
      model,
    ).request(request);
    expect(result).toMatchObject({
      providerAttempts: 0,
      reason: "revoked_before_attempt",
    });
    expect(model.generate).not.toHaveBeenCalled();
  });
  it("returns deterministic safe fallback on provider or schema failure", async () => {
    const model = {
      generate: vi.fn(async () => {
        throw new Error("private provider detail");
      }),
    };
    const result = await new G2ProductionService(
      store(),
      { readVerifiedFacts: vi.fn(async () => page([fact]) as never) },
      model,
    ).request(request);
    expect(result).toEqual({
      status: "fallback",
      providerAttempts: 1,
      reason: "model_unavailable",
      text: "这条近况暂时无法安全整理，请稍后再试。",
    });
    expect(JSON.stringify(result)).not.toContain("private provider detail");
  });
});
