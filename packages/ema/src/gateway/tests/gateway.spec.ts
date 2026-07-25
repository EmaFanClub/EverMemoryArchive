import { describe, expect, test, vi } from "vitest";

import type { ActorChatResponse } from "../../actor";
import { Gateway } from "../gateway";

function createResponse(session: string): ActorChatResponse {
  return {
    kind: "chat",
    actorId: 1,
    conversationId: 1,
    msgId: 1,
    session,
    ema_reply: {
      kind: "text",
      think: "thinking",
      content: "你好",
    },
  };
}

describe("Gateway", () => {
  test("dispatchActorResponse sends through the resolved channel", async () => {
    const server = {
      runtimeIsolation: { realm: "default" },
      dbService: {
        conversationDB: {
          getConversation: vi
            .fn()
            .mockResolvedValue({ id: 1, actorId: 1, session: "web-chat-1" }),
        },
      },
      outboxService: {
        enqueueResponse: vi.fn().mockResolvedValue({
          duplicate: false,
          entity: { outboxId: "outbox-1", status: "pending" },
        }),
      },
      outboxWorker: { kick: vi.fn() },
    };
    const gateway = new Gateway(server as never);
    const send = vi.fn().mockResolvedValue(undefined);
    vi.spyOn(gateway.channelRegistry, "getChannel").mockReturnValue({
      name: "web",
      send,
    } as never);

    const result = await gateway.dispatchActorResponse(
      createResponse("web-chat-1"),
    );

    expect(result).toEqual({
      ok: true,
      msg: "persisted",
      outboxId: "outbox-1",
      state: "pending",
    });
    expect(send).not.toHaveBeenCalled();
    expect(server.outboxWorker.kick).toHaveBeenCalledTimes(1);
  });

  test("dispatchActorResponse rejects invalid sessions", async () => {
    const gateway = new Gateway({} as never);

    const result = await gateway.dispatchActorResponse(
      createResponse("invalid-session"),
    );

    expect(result).toEqual({
      ok: false,
      msg: "Invalid session.",
    });
  });
});
