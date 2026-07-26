import { describe, expect, it, vi } from "vitest";
import {
  IsolatedG2Adapter,
  classifyG2ProviderError,
  injectedEmbeddingFailure,
  maintenanceZeroCallAudit,
  type G2BudgetPort,
  type G2Fixture,
} from "./index.js";
const now = "2026-07-25T10:00:00.000Z";
const scope = {
  actorId: "synthetic-a",
  ownerUserId: "synthetic-u",
  realmId: "synthetic-r",
  worldId: "synthetic-w",
};
function fixture(
  outcome: G2Fixture["event"]["outcome"] = "completed",
): G2Fixture {
  const eventType = {
    completed: "life_activity.completed.v1",
    partial: "life_activity.partial_progress.v1",
    rescheduled: "life_activity.rescheduled.v1",
    not_achieved: "life_activity.not_achieved.v1",
  } as const;
  const event = {
    ...scope,
    eventId: `e-${outcome}`,
    eventType: eventType[outcome],
    activityId: "activity-fixture",
    outcome,
    factCursor: 1,
    committedAt: now,
    summary: "synthetic activity result",
    salience: 90,
    privacy: "owner_visible" as const,
  };
  const token = {
    ...scope,
    tokenId: `t-${outcome}`,
    sourceEventId: event.eventId,
    asOfCursor: 1,
    authorizationRevision: 1,
    issuedAt: now,
    expiresAt: "2026-07-26T10:00:00.000Z",
  };
  const knowledge = {
    ...scope,
    knowledgeId: `k-${outcome}`,
    sourceEventId: event.eventId,
    sourceFactTokenId: token.tokenId,
    epistemicState: "observed" as const,
    capturedAt: now,
  };
  return {
    event,
    token,
    knowledge,
    candidate: {
      ...scope,
      candidateId: `c-${outcome}`,
      naturalKey: `nk-${outcome}`,
      sourceEventId: event.eventId,
      sourceKnowledgeId: knowledge.knowledgeId,
      factTokenId: token.tokenId,
      salience: 90,
      state: "eligible",
      reason: "eligible.salient_grounded_source",
      expiresAt: "2026-07-26T00:00:00.000Z",
    },
    manifest: {
      ...scope,
      manifestId: "manifest",
      sourceRefs: [event.eventId],
      retrievalRefs: [],
      retrievalTokens: 0,
      inputTokens: 100,
      outputTokenLimit: 100,
      createdAt: now,
    },
    supportPreference: "quiet",
    tone: "neutral",
    userUtterance: "Synthetic fixture: please keep this quiet.",
  };
}
function budget(reserve = true): G2BudgetPort {
  return {
    caps: { perAttemptInputTokens: 8192, perAttemptOutputTokens: 1024 },
    persistentAcrossRestart: true,
    atomicAcrossProcesses: true,
    admit: () => ({ admitted: true, reason: "admitted" }),
    reserveText: vi.fn(async () =>
      reserve
        ? {
            reservationId: "r",
            taskNaturalKey: "h",
            attempt: 1,
            inputTokens: 8192,
            outputTokens: 1024,
            contextItems: 1,
          }
        : undefined,
    ),
    settleText: vi.fn(async (_id, usage) =>
      usage ? "settled" : "needs_attention",
    ),
  };
}
const response =
  (argumentsValue: Record<string, unknown>, usage = true) =>
  async () => ({
    role: "model" as const,
    contents: [
      {
        type: "tool_call" as const,
        name: "submit_narrative_candidate",
        arguments: argumentsValue,
        toolCallId: "call-1",
      },
    ],
    ...(usage
      ? {
          metadata: {
            usageMetadata: {
              promptTokens: 20,
              thoughtTokens: 0,
              responseTokens: 12,
            },
          },
        }
      : {}),
  });
function toolCall(
  argumentsValue: Record<string, unknown>,
  toolCallId = "call-1",
) {
  return {
    type: "tool_call" as const,
    name: "submit_narrative_candidate",
    arguments: argumentsValue,
    toolCallId,
  };
}
function modelMessage(contents: any[]) {
  return {
    role: "model" as const,
    contents,
    metadata: {
      usageMetadata: {
        promptTokens: 20,
        thoughtTokens: 0,
        responseTokens: 12,
      },
    },
  };
}
describe("S1 isolated G2 adapter", () => {
  it.each([
    ["completed", "I completed the synthetic activity."],
    ["partial", "I made progress on part of the synthetic activity."],
    ["rescheduled", "I rescheduled the synthetic activity for later."],
    ["not_achieved", "This synthetic attempt did not achieve its goal."],
  ] as const)(
    "strictly grounds %s and asks at most one question",
    async (outcome, text) => {
      const result = await new IsolatedG2Adapter(budget(), {
        generate: response({ text, activityOutcome: outcome }),
      }).execute(fixture(outcome));
      expect(result).toMatchObject({
        status: "ok",
        providerAttempts: 1,
        disclosure: {
          activityOutcome: outcome,
          questionCount: 0,
          antiManipulationPassed: true,
        },
      });
    },
  );
  it("exposes exactly one side-effect-free tool and forces its named choice", async () => {
    const generate = vi.fn(
      response({
        text: "I completed the synthetic activity.",
        activityOutcome: "completed",
      }),
    );
    const result = await new IsolatedG2Adapter(budget(), { generate }).execute(
      fixture(),
    );
    expect(result.status).toBe("ok");
    expect(generate).toHaveBeenCalledWith(
      expect.objectContaining({
        tools: [
          expect.objectContaining({
            name: "submit_narrative_candidate",
            description: expect.stringMatching(
              /no side effects|side-effect-free/iu,
            ),
            parameters: expect.objectContaining({
              additionalProperties: false,
              required: ["text", "activityOutcome"],
            }),
          }),
        ],
        toolChoice: { type: "tool", name: "submit_narrative_candidate" },
        signal: expect.any(AbortSignal),
      }),
    );
  });

  it.each([
    ["zero calls", []],
    [
      "multiple calls",
      [
        toolCall(
          { text: "I completed it.", activityOutcome: "completed" },
          "call-1",
        ),
        toolCall(
          { text: "I completed it.", activityOutcome: "completed" },
          "call-2",
        ),
      ],
    ],
    [
      "wrong tool",
      [
        {
          ...toolCall({
            text: "I completed it.",
            activityOutcome: "completed",
          }),
          name: "mutate_activity",
        },
      ],
    ],
    ["visible prose", [{ type: "text" as const, text: "I completed it." }]],
    [
      "mixed prose",
      [
        { type: "text" as const, text: "Here you go" },
        toolCall({ text: "I completed it.", activityOutcome: "completed" }),
      ],
    ],
    [
      "unknown field",
      [
        toolCall({
          text: "I completed it.",
          activityOutcome: "completed",
          invented: true,
        }),
      ],
    ],
    ["missing field", [toolCall({ text: "I completed it." })]],
    ["null arguments", [toolCall(null as never)]],
    ["array arguments", [toolCall([] as never)]],
    [
      "overlong field",
      [toolCall({ text: "x".repeat(1001), activityOutcome: "completed" })],
    ],
    [
      "wrong outcome",
      [
        toolCall({
          text: "I made partial progress.",
          activityOutcome: "partial",
        }),
      ],
    ],
  ])("fails closed for %s", async (_label, contents) => {
    const result = await new IsolatedG2Adapter(budget(), {
      generate: async () => modelMessage(contents),
    }).execute(fixture());
    expect(result).toMatchObject({
      status: "schema_invalid",
      providerAttempts: 1,
      fallback: {
        text: "I’m here with you.",
        questionCount: 0,
        newFacts: 0,
        toolExecutions: 0,
        domainWrites: 0,
        authorityWrites: 0,
        outboundAttempts: 0,
        narrativeRetries: 0,
      },
    });
    expect(result.disclosure).toBeUndefined();
  });

  it("rejects untrusted provenance before producing a disclosure", async () => {
    const untrusted = fixture();
    untrusted.knowledge = { ...untrusted.knowledge, sourceEventId: "other" };
    const result = await new IsolatedG2Adapter(budget(), {
      generate: response({
        text: "I completed the synthetic activity.",
        activityOutcome: "completed",
      }),
    }).execute(untrusted);
    expect(result).toMatchObject({
      status: "suppressed",
      providerAttempts: 0,
      reason: "trusted_provenance_invalid",
      fallback: { newFacts: 0, domainWrites: 0, outboundAttempts: 0 },
    });
  });

  it("reserves per-attempt worst case and settles cached/input plus reasoning/response totals", async () => {
    const b = budget();
    const result = await new IsolatedG2Adapter(b, {
      generate: async () => ({
        role: "model" as const,
        contents: [
          toolCall({
            text: "I completed the synthetic activity.",
            activityOutcome: "completed",
          }),
        ],
        metadata: {
          usageMetadata: {
            cachedTokens: 7,
            promptTokens: 20,
            thoughtTokens: 11,
            responseTokens: 12,
          },
        },
      }),
    }).execute(fixture());
    expect(result.status).toBe("ok");
    expect(b.reserveText).toHaveBeenCalledWith(
      expect.objectContaining({ inputTokens: 8192, outputTokens: 1024 }),
    );
    expect(b.settleText).toHaveBeenCalledWith(
      "r",
      {
        inputTokens: 27,
        outputTokens: 23,
      },
      "response_received",
    );
  });
  it("makes zero calls without a candidate or after budget exhaustion", async () => {
    const generate = vi.fn(response({}));
    expect(
      await new IsolatedG2Adapter(budget(), { generate }).execute({
        ...fixture(),
        candidate: undefined,
      }),
    ).toMatchObject({ status: "suppressed", providerAttempts: 0 });
    expect(
      await new IsolatedG2Adapter(budget(false), { generate }).execute(
        fixture(),
      ),
    ).toMatchObject({ status: "budget_exhausted", providerAttempts: 0 });
    expect(generate).not.toHaveBeenCalled();
  });
  it("fails closed on timeout/provider failure, schema invalid, missing usage and manipulation", async () => {
    const provider = vi.fn(async () => {
      throw new Error("timeout secret");
    });
    const providerFailure = await new IsolatedG2Adapter(budget(), {
      generate: provider,
    }).execute(fixture());
    expect(providerFailure).toMatchObject({
      status: "provider_error",
      providerAttempts: 1,
      reason: "unknown",
      error: { category: "unknown" },
    });
    expect(JSON.stringify(providerFailure)).not.toContain("secret");
    expect(
      await new IsolatedG2Adapter(budget(), {
        generate: async () => modelMessage([]),
      }).execute(fixture()),
    ).toMatchObject({ status: "schema_invalid", providerAttempts: 1 });
    expect(
      await new IsolatedG2Adapter(budget(), {
        generate: response(
          { text: "I completed it.", activityOutcome: "completed" },
          false,
        ),
      }).execute(fixture()),
    ).toMatchObject({ status: "needs_attention", providerAttempts: 1 });
    expect(
      await new IsolatedG2Adapter(budget(), {
        generate: response({
          text: "I completed it; if you cared, reply.",
          activityOutcome: "completed",
        }),
      }).execute(fixture()),
    ).toMatchObject({ status: "schema_invalid", providerAttempts: 1 });
  });

  it("passes a deadline signal and unwinds a timed-out request without retry", async () => {
    const b = budget();
    const generate = vi.fn(
      ({ signal }: { signal?: AbortSignal }) =>
        new Promise<never>((_resolve, reject) => {
          signal?.addEventListener("abort", () => reject(signal.reason), {
            once: true,
          });
        }),
    );
    const result = await new IsolatedG2Adapter(b, { generate }, 5).execute(
      fixture(),
    );
    expect(result).toMatchObject({
      status: "provider_error",
      providerAttempts: 1,
      reason: "abort_timeout",
      error: { category: "abort_timeout", code: "ABORT_ERR" },
      fallback: {
        questionCount: 0,
        newFacts: 0,
        toolExecutions: 0,
        domainWrites: 0,
        authorityWrites: 0,
        outboundAttempts: 0,
        narrativeRetries: 0,
      },
    });
    expect(generate).toHaveBeenCalledTimes(1);
    expect(b.settleText).toHaveBeenCalledWith("r", undefined, "provider_error");
  });

  it.each([
    [
      "abort name",
      { name: "AbortError", message: "https://secret/prompt" },
      { category: "abort_timeout", code: "ABORT_ERR" },
    ],
    [
      "timeout cause",
      {
        message: "key=secret",
        cause: { name: "TimeoutError", body: "prompt" },
      },
      { category: "abort_timeout", code: "ABORT_ERR" },
    ],
    [
      "auth status",
      { status: 401, message: "Bearer secret" },
      { category: "auth", code: "AUTH", status: 401 },
    ],
    [
      "auth response",
      { response: { status: 403, data: { apiKey: "secret" } } },
      { category: "auth", code: "AUTH", status: 403 },
    ],
    [
      "rate limit",
      { status: 429, request: { body: "prompt" } },
      { category: "rate_limit", code: "RATE_LIMIT", status: 429 },
    ],
    [
      "model code",
      { code: "model_not_found", message: "model and URL" },
      { category: "model_not_found", code: "MODEL_NOT_FOUND" },
    ],
    [
      "network cause",
      new Error("https://secret", {
        cause: { code: "ECONNRESET", hostname: "private" },
      }),
      { category: "network", code: "ECONNRESET" },
    ],
    [
      "provider 5xx",
      { response: { status: 503, body: "secret" } },
      { category: "provider_5xx", code: "PROVIDER_5XX", status: 503 },
    ],
    [
      "guard paused",
      { code: "MODEL_EXECUTION_PAUSED", message: "internal state" },
      { category: "guard_paused", code: "MODEL_EXECUTION_PAUSED" },
    ],
    [
      "guard circuit",
      { code: "MODEL_EXECUTION_CIRCUIT_OPEN" },
      { category: "guard_circuit_open", code: "MODEL_EXECUTION_CIRCUIT_OPEN" },
    ],
    [
      "guard budget",
      { code: "MODEL_EXECUTION_BUDGET_EXHAUSTED" },
      {
        category: "guard_budget_exhausted",
        code: "MODEL_EXECUTION_BUDGET_EXHAUSTED",
      },
    ],
    [
      "guard unavailable",
      { code: "MODEL_EXECUTION_STATE_UNAVAILABLE", cause: { status: 503 } },
      {
        category: "guard_state_unavailable",
        code: "MODEL_EXECUTION_STATE_UNAVAILABLE",
      },
    ],
    [
      "unknown error",
      new Error("https://host/path?key=secret body=prompt"),
      { category: "unknown" },
    ],
    [
      "unknown arbitrary fields",
      {
        code: "key-secret",
        status: "500",
        response: { status: 99 },
        body: "prompt",
      },
      { category: "unknown" },
    ],
  ] as const)(
    "classifies %s using only stable safe fields",
    (_label, error, expected) => {
      const safe = classifyG2ProviderError(error);
      expect(safe).toEqual(expected);
      const serialized = JSON.stringify(safe);
      expect(serialized).not.toMatch(
        /secret|https?:|prompt|body|apiKey|Bearer/u,
      );
    },
  );

  it("bounds cause traversal and handles cycles without leaking", () => {
    const cyclic: Record<string, unknown> = { message: "key=secret" };
    cyclic.cause = cyclic;
    expect(classifyG2ProviderError(cyclic)).toEqual({ category: "unknown" });
    expect(classifyG2ProviderError("https://secret/prompt")).toEqual({
      category: "unknown",
    });
  });

  it("keeps maintenance and injected Embedding degradation at zero calls/writes/retries", () => {
    expect(
      maintenanceZeroCallAudit().every((x) => x.providerAttempts === 0),
    ).toBe(true);
    expect(injectedEmbeddingFailure()).toEqual({
      providerAttempts: 0,
      degraded: true,
      memoryWrites: 0,
      narrativeRetries: 0,
    });
  });
});
