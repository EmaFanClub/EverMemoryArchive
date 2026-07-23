import { describe, expect, test, vi } from "vitest";
import { ConversationContinuityService, focusInterval } from "../service";
import type { Server } from "../../server";

describe("ConversationContinuityService", () => {
  test("backs focus off and resets attention on user input", async () => {
    const conversation: any = { id: 2, actorId: 1, attention: undefined };
    const server = {
      dbService: {
        conversationDB: {
          getConversation: vi.fn(async () => structuredClone(conversation)),
          updateConversationAttention: vi.fn(async (_id, value) => {
            conversation.attention = structuredClone(value);
            return true;
          }),
          updateConversationRealismState: vi.fn(async (_id, value) => {
            conversation.realismState = structuredClone(value);
            return true;
          }),
        },
      },
    } as unknown as Server;
    const service = new ConversationContinuityService(server);

    expect(await service.recordFocusHeartbeat(2, 1000)).toBe(5 * 60_000);
    expect(await service.recordFocusHeartbeat(2, 2000)).toBe(10 * 60_000);
    await service.recordUserMessage({
      kind: "chat",
      conversationId: 2,
      msgId: 3,
      channelMessageId: "3",
      speaker: { session: "qq-chat-u", uid: "u", name: "u" },
      inputs: [{ type: "text", text: "我以为你会把我忘了" }],
      time: 3000,
    });

    expect(conversation.attention.consecutiveUnansweredFocuses).toBe(0);
    expect(conversation.realismState.preferredActs).toEqual([
      "emotionally_validate",
      "acknowledge",
    ]);
  });

  test("bounds exponential focus interval", () => {
    expect(focusInterval(1)).toBe(5 * 60_000);
    expect(focusInterval(2)).toBe(10 * 60_000);
    expect(focusInterval(99)).toBe(4 * 60 * 60_000);
  });
});
