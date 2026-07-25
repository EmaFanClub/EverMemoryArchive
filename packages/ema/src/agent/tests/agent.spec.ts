import { describe, expect, test, vi } from "vitest";

import { Agent, checkCompleteMessages } from "../agent";
import type { LLMClient } from "../../llm";
import type { Message } from "../../llm/schema";
import { KeepSilenceTool } from "../../tools/keep_silence_tool";
import { LifeActivityResultTool } from "../../tools/life_activity_result_tool";
import { ExecSkillTool } from "../../tools/exec_skill_tool";

describe("Agent helpers", () => {
  test("checkCompleteMessages returns true for final text response", () => {
    const messages: Message[] = [
      {
        role: "model",
        contents: [{ type: "text", text: "done" }],
      },
    ];

    expect(checkCompleteMessages(messages)).toBe(true);
  });

  test("checkCompleteMessages returns false when model still has tool calls", () => {
    const messages: Message[] = [
      {
        role: "model",
        contents: [
          {
            type: "tool_call",
            toolCallId: "call-1",
            name: "get_skill",
            arguments: { name: "schedule-skill" },
          },
        ],
      },
    ];

    expect(checkCompleteMessages(messages)).toBe(false);
  });

  test("checkCompleteMessages rejects empty history", () => {
    expect(() => checkCompleteMessages([])).toThrow("Message history is empty");
  });

  test("passes state trace id to LLM generation", async () => {
    const traceId = "actors/actor_1/chat/42/2026-05-15/2026-05-15_10-30-12-123";
    const generate = vi.fn().mockResolvedValue({
      role: "model",
      contents: [{ type: "text", text: "done" }],
    });
    const llm = {
      setRetryCallback: vi.fn(),
      generate,
    } as unknown as LLMClient;
    const agent = new Agent(llm);

    await agent.runWithState({
      traceId,
      systemPrompt: "system prompt",
      messages: [{ role: "user", contents: [{ type: "text", text: "hi" }] }],
      tools: [],
    });

    expect(generate).toHaveBeenCalledWith(
      expect.objectContaining({
        traceId,
      }),
    );
  });

  test("emits LLM usage after a successful model response with usage context", async () => {
    const generate = vi.fn().mockResolvedValue({
      role: "model",
      contents: [{ type: "text", text: "done" }],
      metadata: {
        usageMetadata: {
          cachedTokens: 1,
          promptTokens: 2,
          thoughtTokens: 3,
          responseTokens: 4,
        },
      },
    });
    const llm = {
      config: { model: "gpt-5.5" },
      setRetryCallback: vi.fn(),
      generate,
    } as unknown as LLMClient;
    const agent = new Agent(llm);
    const usageEvents: unknown[] = [];
    (agent.events as any).on("llmUsageReceived", (event: unknown) => {
      usageEvents.push(event);
    });

    await agent.runWithState({
      usageContext: {
        actorId: 1,
        conversationId: 42,
        source: "chat",
      },
      systemPrompt: "system prompt",
      messages: [{ role: "user", contents: [{ type: "text", text: "hi" }] }],
      tools: [],
    });

    expect(usageEvents).toEqual([
      {
        createdAt: expect.any(Number),
        model: "gpt-5.5",
        usageContext: {
          actorId: 1,
          conversationId: 42,
          source: "chat",
        },
        usageMetadata: {
          cachedTokens: 1,
          promptTokens: 2,
          thoughtTokens: 3,
          responseTokens: 4,
        },
      },
    ]);
  });

  test("discards a resolved model response when the run was aborted", async () => {
    let resolveGenerate:
      | ((value: Awaited<ReturnType<LLMClient["generate"]>>) => void)
      | undefined;
    const generate = vi.fn(
      () =>
        new Promise<Awaited<ReturnType<LLMClient["generate"]>>>((resolve) => {
          resolveGenerate = resolve;
        }),
    );
    const llm = {
      setRetryCallback: vi.fn(),
      generate,
    } as unknown as LLMClient;
    const agent = new Agent(llm);
    const messages: Message[] = [
      { role: "user", contents: [{ type: "text", text: "hi" }] },
    ];
    const runFinished = new Promise<Parameters<typeof agent.events.emit>[1]>(
      (resolve) => {
        agent.events.once("runFinished", resolve);
      },
    );

    const runPromise = agent.runWithState({
      systemPrompt: "system prompt",
      messages,
      tools: [],
    });
    await Promise.resolve();
    await agent.abort();
    resolveGenerate?.({
      role: "model",
      contents: [{ type: "text", text: "stale response" }],
    });

    await runPromise;

    await expect(runFinished).resolves.toMatchObject({
      ok: false,
      msg: "Aborted",
    });
    expect(messages).toEqual([
      { role: "user", contents: [{ type: "text", text: "hi" }] },
    ]);
    expect(generate.mock.calls[0]?.[0].signal?.aborted).toBe(true);
  });

  test("emits keep silence and completes the run after keep_silence", async () => {
    const messages: Message[] = [
      { role: "user", contents: [{ type: "text", text: "hi" }] },
    ];
    const generate = vi
      .fn()
      .mockResolvedValueOnce({
        role: "model",
        contents: [
          {
            type: "tool_call",
            toolCallId: "call-1",
            name: "keep_silence",
            arguments: {
              think:
                "这轮没有明确需要我接话的内容，先停住；如果用户继续追问，再进入具体回应。",
            },
          },
        ],
      })
      .mockResolvedValueOnce({
        role: "model",
        contents: [{ type: "text", text: "done" }],
      });
    const llm = {
      setRetryCallback: vi.fn(),
      generate,
    } as unknown as LLMClient;
    const agent = new Agent(llm);
    const keepSilenceEvents: unknown[] = [];
    (agent.events as any).on("keepSilenceReceived", (event: unknown) => {
      keepSilenceEvents.push(event);
    });

    await agent.runWithState({
      systemPrompt: "system prompt",
      messages,
      tools: [new KeepSilenceTool()],
    });

    expect(keepSilenceEvents).toEqual([
      {
        think:
          "这轮没有明确需要我接话的内容，先停住；如果用户继续追问，再进入具体回应。",
      },
    ]);
    expect(generate).toHaveBeenCalledTimes(1);
    expect(
      messages.some(
        (message) =>
          message.role === "user" &&
          message.contents.some((content) => content.type === "tool_result"),
      ),
    ).toBe(false);
    expect(checkCompleteMessages(messages)).toBe(true);
  });

  test("finishes with the submitted structured life activity result", async () => {
    const generate = vi.fn().mockResolvedValueOnce({
      role: "model",
      contents: [
        {
          type: "tool_call",
          toolCallId: "call-activity-result",
          name: "submit_life_activity_result",
          arguments: {
            outcome: "completed",
            result: "按成功标准完成阅读并形成观点",
            evidence: [
              {
                type: "observation",
                summary: "全文各章节均已读取并记录观点",
              },
            ],
          },
        },
      ],
    });
    const llm = {
      setRetryCallback: vi.fn(),
      generate,
    } as unknown as LLMClient;
    const agent = new Agent(llm);
    const finished = new Promise<Parameters<typeof agent.events.emit>[1]>(
      (resolve) => agent.events.once("runFinished", resolve),
    );

    await agent.runWithState({
      systemPrompt: "system prompt",
      messages: [{ role: "user", contents: [{ type: "text", text: "read" }] }],
      tools: [new LifeActivityResultTool()],
      toolContext: { data: { lifeActivityId: 7 } },
    });

    await expect(finished).resolves.toMatchObject({
      ok: true,
      msg: "life_activity_result",
      lifeActivityAttemptResult: {
        outcome: "completed",
        result: "按成功标准完成阅读并形成观点",
      },
    });
    expect(generate).toHaveBeenCalledTimes(1);
  });

  test("passes keep_silence group stop-following requests through the event", async () => {
    const generate = vi.fn().mockResolvedValueOnce({
      role: "model",
      contents: [
        {
          type: "tool_call",
          toolCallId: "call-1",
          name: "keep_silence",
          arguments: {
            think: "这个群聊暂时不用继续跟进，等有人明确叫我时再参与。",
            stop_following_group: true,
          },
        },
      ],
    });
    const llm = {
      setRetryCallback: vi.fn(),
      generate,
    } as unknown as LLMClient;
    const agent = new Agent(llm);
    const keepSilenceEvents: unknown[] = [];
    (agent.events as any).on("keepSilenceReceived", (event: unknown) => {
      keepSilenceEvents.push(event);
    });

    await agent.runWithState({
      systemPrompt: "system prompt",
      messages: [{ role: "user", contents: [{ type: "text", text: "hi" }] }],
      tools: [new KeepSilenceTool()],
      toolContext: {
        conversationId: 7,
        server: {
          dbService: {
            conversationDB: {
              getConversation: vi.fn(async () => ({
                id: 7,
                actorId: 1,
                session: "qq-group-1000",
              })),
            },
          },
        } as any,
      },
    });

    expect(keepSilenceEvents).toEqual([
      {
        think: "这个群聊暂时不用继续跟进，等有人明确叫我时再参与。",
        stopFollowingGroup: true,
      },
    ]);
  });
});

describe("bounded agent runs", () => {
  test("stops a rollup immediately after tool validation failure", async () => {
    const generate = vi.fn().mockResolvedValue({
      role: "model",
      contents: [
        {
          type: "tool_call",
          toolCallId: "bad-1",
          name: "missing_rollup_tool",
          arguments: {},
        },
      ],
    });
    const agent = new Agent({
      setRetryCallback: vi.fn(),
      generate,
    } as unknown as LLMClient);
    const finished = new Promise<Parameters<typeof agent.events.emit>[1]>(
      (resolve) => agent.events.once("runFinished", resolve),
    );
    await agent.runWithState({
      runLimits: { maxSteps: 4, stopOnToolFailure: true },
      systemPrompt: "roll up",
      messages: [{ role: "user", contents: [{ type: "text", text: "go" }] }],
      tools: [],
    });
    await expect(finished).resolves.toMatchObject({ ok: false });
    expect(generate).toHaveBeenCalledTimes(1);
  });

  test("completes successfully after a successful tool and final no-tool response", async () => {
    const execute = vi.fn(async () => ({ success: true, content: "done" }));
    const generate = vi
      .fn()
      .mockResolvedValueOnce({
        role: "model",
        contents: [
          {
            type: "tool_call",
            toolCallId: "one-tool",
            name: "side_effect",
            arguments: {},
          },
        ],
      })
      .mockResolvedValueOnce({
        role: "model",
        contents: [{ type: "text", text: "complete" }],
        metadata: { finishReason: "STOP" },
      });
    const agent = new Agent({
      setRetryCallback: vi.fn(),
      generate,
    } as unknown as LLMClient);
    const finished = new Promise<Parameters<typeof agent.events.emit>[1]>(
      (resolve) => agent.events.once("runFinished", resolve),
    );

    await agent.runWithState({
      runLimits: { maxSteps: 4, stopOnToolFailure: true },
      systemPrompt: "roll up",
      messages: [{ role: "user", contents: [{ type: "text", text: "go" }] }],
      tools: [
        {
          name: "side_effect",
          description: "test",
          parameters: {},
          execute,
        },
      ],
    });

    await expect(finished).resolves.toMatchObject({ ok: true, msg: "STOP" });
    expect(generate).toHaveBeenCalledTimes(2);
    expect(execute).toHaveBeenCalledOnce();
  });

  test("fails a multi-tool rollup response after one provider attempt without executing tools", async () => {
    const execute = vi.fn(async () => ({ success: true }));
    const generate = vi.fn().mockResolvedValue({
      role: "model",
      contents: [
        {
          type: "tool_call",
          toolCallId: "first",
          name: "side_effect",
          arguments: {},
        },
        {
          type: "tool_call",
          toolCallId: "second",
          name: "side_effect",
          arguments: {},
        },
      ],
    });
    const agent = new Agent({
      setRetryCallback: vi.fn(),
      generate,
    } as unknown as LLMClient);

    await agent.runWithState({
      runLimits: { maxSteps: 4, stopOnToolFailure: true },
      systemPrompt: "roll up",
      messages: [{ role: "user", contents: [{ type: "text", text: "go" }] }],
      tools: [
        {
          name: "side_effect",
          description: "test",
          parameters: {},
          execute,
        },
      ],
    });

    expect(generate).toHaveBeenCalledTimes(1);
    expect(execute).not.toHaveBeenCalled();
  });

  test("fails a disallowed rollup skill after one provider attempt without executing it", async () => {
    const execute = vi.fn(async () => ({ success: true }));
    const generate = vi.fn().mockResolvedValue({
      role: "model",
      contents: [
        {
          type: "tool_call",
          toolCallId: "forbidden",
          name: "exec_skill",
          arguments: { skill_name: "world-exploration-skill" },
        },
      ],
    });
    const agent = new Agent({
      setRetryCallback: vi.fn(),
      generate,
    } as unknown as LLMClient);

    await agent.runWithState({
      runLimits: { maxSteps: 4, stopOnToolFailure: true },
      systemPrompt: "roll up",
      messages: [{ role: "user", contents: [{ type: "text", text: "go" }] }],
      tools: [
        new ExecSkillTool({
          "world-exploration-skill": { execute } as any,
        }),
      ],
      toolContext: {
        allowedSkillNames: new Set(["update-short-term-memory-skill"]),
      },
    });

    expect(generate).toHaveBeenCalledTimes(1);
    expect(execute).not.toHaveBeenCalled();
  });

  test("honors a per-run provider-turn upper bound", async () => {
    const generate = vi.fn().mockResolvedValue({
      role: "model",
      contents: [
        {
          type: "tool_call",
          toolCallId: "loop",
          name: "unknown",
          arguments: {},
        },
      ],
    });
    const agent = new Agent({
      setRetryCallback: vi.fn(),
      generate,
    } as unknown as LLMClient);
    await agent.runWithState({
      runLimits: { maxSteps: 3 },
      systemPrompt: "bounded",
      messages: [{ role: "user", contents: [{ type: "text", text: "go" }] }],
      tools: [],
    });
    expect(generate).toHaveBeenCalledTimes(3);
  });
});
