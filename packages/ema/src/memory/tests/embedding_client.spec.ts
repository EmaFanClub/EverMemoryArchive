import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import {
  ModelExecutionGuard,
  normalizeModelExecutionPolicy,
  type ModelExecutionAdmissionStore,
  type ModelExecutionConfig,
  type ModelExecutionSnapshot,
} from "../../llm/execution_guard";

function memoryAdmission(
  config: ModelExecutionConfig = {},
): ModelExecutionAdmissionStore {
  const snapshot: ModelExecutionSnapshot = {
    policy: normalizeModelExecutionPolicy(config),
    state: { attempts: [], leases: [], consecutiveFailures: 0 },
  };
  return {
    initializeModelExecution: async () => structuredClone(snapshot),
    getModelExecution: async () => structuredClone(snapshot),
    updateModelExecutionPolicy: async (patch) => {
      snapshot.policy = normalizeModelExecutionPolicy({
        ...snapshot.policy,
        ...patch,
      });
      return structuredClone(snapshot);
    },
    tryAcquireModelExecution: async (attemptId, now) => {
      if (
        snapshot.policy.manualPaused ||
        (snapshot.state.circuitOpenUntil ?? 0) > now
      )
        return false;
      snapshot.state.leases = snapshot.state.leases.filter(
        (lease) => lease.expiresAt > now,
      );
      if (
        snapshot.state.leases.length >= snapshot.policy.maxConcurrent ||
        snapshot.state.attempts.length >= snapshot.policy.maxAttemptsPerWindow
      )
        return false;
      snapshot.state.leases.push({
        attemptId,
        expiresAt: now + snapshot.policy.leaseMs,
      });
      snapshot.state.attempts.push({ attemptId, at: now });
      return true;
    },
    renewModelExecution: async (attemptId, now) => {
      const lease = snapshot.state.leases.find(
        (item) => item.attemptId === attemptId,
      );
      if (!lease) return false;
      lease.expiresAt = now + snapshot.policy.leaseMs;
      return true;
    },
    settleModelExecution: async (attemptId, ok, now) => {
      const attempt = snapshot.state.attempts.find(
        (item) => item.attemptId === attemptId,
      );
      if (attempt && attempt.ok === undefined)
        Object.assign(attempt, { ok, settledAt: now });
      snapshot.state.leases = snapshot.state.leases.filter(
        (lease) => lease.attemptId !== attemptId,
      );
    },
    releaseModelExecution: async (attemptId) => {
      snapshot.state.leases = snapshot.state.leases.filter(
        (lease) => lease.attemptId !== attemptId,
      );
    },
  };
}

const streamingResponse = vi.fn();
const autoLLMClient = vi.fn(() => ({ streamingResponse }));

vi.mock("@prismshadow/agenthub", () => ({
  AutoLLMClient: autoLLMClient,
}));

describe("EmbeddingClient", () => {
  beforeEach(() => {
    const guard = new ModelExecutionGuard();
    guard.configure(memoryAdmission());
    ModelExecutionGuard.setGlobalForTests(guard);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  test("requests embeddings through AgentHub", async () => {
    const { EmbeddingClient } = await import("../embedding_client");
    streamingResponse.mockImplementation(async function* () {
      yield {
        role: "assistant",
        event_type: "stop",
        content_items: [{ type: "embedding", embedding: [0.1, 0.2] }],
        usage_metadata: null,
        finish_reason: "stop",
      };
    });

    const client = new EmbeddingClient({
      model: "gemini-embedding-2",
      baseUrl: "https://generativelanguage.googleapis.com",
      apiKey: "gemini-key",
    });

    await expect(
      client.createEmbedding(undefined, " memory ", {
        exitId: "ema.memory.index.embedding",
        kind: "embedding",
        naturalKey: "test:memory",
        stage: "production",
        stageApproval:
          "ema-stage-approval:production:ema.memory.index.embedding",
      }),
    ).resolves.toEqual([0.1, 0.2]);

    expect(autoLLMClient).toHaveBeenCalledWith({
      model: "gemini-embedding-2",
      apiKey: "gemini-key",
      baseUrl: "https://generativelanguage.googleapis.com",
      clientType: "gemini-embedding",
    });
    expect(streamingResponse).toHaveBeenCalledWith({
      messages: [
        {
          role: "user",
          content_items: [{ type: "text", text: "memory" }],
        },
      ],
      signal: expect.any(AbortSignal),
      config: {
        embedding_config: { dimensions: 3072 },
      },
    });
  });

  test("manual pause blocks embedding provider at the same shared boundary", async () => {
    const { EmbeddingClient } = await import("../embedding_client");
    const guard = new ModelExecutionGuard();
    guard.configure(memoryAdmission({ manualPaused: true }));
    ModelExecutionGuard.setGlobalForTests(guard);
    const client = new EmbeddingClient({
      model: "gemini-embedding-2",
      baseUrl: "https://generativelanguage.googleapis.com",
      apiKey: "gemini-key",
    });

    await expect(
      client.createEmbedding(undefined, "memory", {
        exitId: "ema.memory.index.embedding",
        kind: "embedding",
        naturalKey: "test:memory",
        stage: "production",
        stageApproval:
          "ema-stage-approval:production:ema.memory.index.embedding",
      }),
    ).rejects.toMatchObject({
      code: "MODEL_EXECUTION_PAUSED",
      retryable: false,
    });
    expect(streamingResponse).not.toHaveBeenCalled();
  });

  test("uses explicit dimensions when provided by the caller", async () => {
    const { EmbeddingClient } = await import("../embedding_client");
    streamingResponse.mockImplementation(async function* () {
      yield {
        role: "assistant",
        event_type: "stop",
        content_items: [{ type: "embedding", embedding: [0.1] }],
        usage_metadata: null,
        finish_reason: "stop",
      };
    });
    const client = new EmbeddingClient({
      model: "gemini-embedding-2",
      baseUrl: "https://generativelanguage.googleapis.com",
      apiKey: "gemini-key",
    });

    await client.createEmbedding(768, "memory", {
      exitId: "ema.memory.index.embedding",
      kind: "embedding",
      naturalKey: "test:memory",
      stage: "production",
      stageApproval: "ema-stage-approval:production:ema.memory.index.embedding",
    });

    expect(streamingResponse).toHaveBeenCalledWith(
      expect.objectContaining({
        config: {
          embedding_config: { dimensions: 768 },
        },
      }),
    );
  });

  test("returns undefined for blank input", async () => {
    const { EmbeddingClient } = await import("../embedding_client");
    const client = new EmbeddingClient({
      model: "gemini-embedding-2",
      baseUrl: "https://generativelanguage.googleapis.com",
      apiKey: "gemini-key",
    });

    await expect(
      client.createEmbedding(undefined, "  ", {
        exitId: "ema.memory.index.embedding",
        kind: "embedding",
        naturalKey: "test:memory",
        stage: "production",
        stageApproval:
          "ema-stage-approval:production:ema.memory.index.embedding",
      }),
    ).resolves.toBe(undefined);

    expect(streamingResponse).not.toHaveBeenCalled();
  });

  test("rejects empty embedding responses", async () => {
    const { EmbeddingClient } = await import("../embedding_client");
    streamingResponse.mockImplementation(async function* () {
      yield {
        role: "assistant",
        event_type: "stop",
        content_items: [],
        usage_metadata: null,
        finish_reason: "stop",
      };
    });
    const client = new EmbeddingClient({
      model: "gemini-embedding-2",
      baseUrl: "https://generativelanguage.googleapis.com",
      apiKey: "gemini-key",
    });

    await expect(client.probe()).rejects.toThrow(
      "Embedding provider returned an empty vector.",
    );
  });
});
