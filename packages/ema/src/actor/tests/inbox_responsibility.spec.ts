import { describe, expect, test, vi } from "vitest";
import { Actor } from "../actor";

function makeActor() {
  const actor = Object.create(Actor.prototype) as any;
  actor.inboxWaiters = new Map();
  actor.currentWorker = { abortOwnedWork: vi.fn(async () => undefined) };
  actor.enqueueChannelEvent = vi.fn(async () => undefined);
  return actor;
}
const message: any = {
  kind: "chat",
  channel: "web",
  session: "web-chat-1",
  channelMessageId: "m",
  speaker: { uid: "1", name: "u" },
  inputs: [{ type: "text", text: "hi" }],
};
describe("Actor durable Inbox responsibility", () => {
  test("enqueue does not resolve responsibility before worker commit", async () => {
    const actor = makeActor();
    const claim = {
      signal: new AbortController().signal,
      assertLive: vi.fn(async () => undefined),
    };
    let settled = false;
    const result = actor
      .processInboxInput(message, 1, 7, "inbox-1", claim)
      .then((value: unknown) => {
        settled = true;
        return value;
      });
    await vi.waitFor(() =>
      expect(actor.enqueueChannelEvent).toHaveBeenCalled(),
    );
    expect(settled).toBe(false);
    actor.inboxWaiters.get("inbox-1").resolve({ outcome: "responded" });
    await expect(result).resolves.toEqual({ outcome: "responded" });
  });
  test("claim loss rejects queued responsibility and aborts worker", async () => {
    const actor = makeActor();
    const controller = new AbortController();
    const result = actor.processInboxInput(message, 1, 7, "inbox-1", {
      signal: controller.signal,
      assertLive: vi.fn(async () => undefined),
    });
    await vi.waitFor(() =>
      expect(actor.enqueueChannelEvent).toHaveBeenCalled(),
    );
    controller.abort();
    await expect(result).rejects.toThrow("heartbeat was lost");
    expect(actor.currentWorker.abortOwnedWork).toHaveBeenCalled();
  });
  test.each([21, 100])(
    "real SessionQueue overflow of %s stops evicted claims for durable retry",
    async (count) => {
      const server: any = {
        memoryManager: { persistChatMessage: vi.fn(async () => undefined) },
        dbService: {
          conversationDB: {
            getConversation: vi.fn(async () => ({
              id: 1,
              actorId: 1,
              session: "web-chat-1",
            })),
          },
        },
        controller: {
          runtime: { publishStatus: vi.fn(async () => undefined) },
          chat: { publishConversationTyping: vi.fn(async () => undefined) },
        },
      };
      const actor: any = await Actor.create(1, server);
      const promises: Promise<unknown>[] = [];
      for (let i = 0; i < count; i++) {
        promises.push(
          actor
            .processInboxInput(message, 1, i + 1, `inbox-${i}`, {
              signal: new AbortController().signal,
              assertLive: vi.fn(async () => undefined),
            })
            .then(
              (value: unknown) => ({ ok: true, value }),
              (error: Error) => ({ ok: false, error }),
            ),
        );
      }
      await vi.waitFor(() =>
        expect(actor.sessionManager.listQueuedInputs(1)).toHaveLength(20),
      );
      expect(actor.sessionManager.listQueuedInputs(1)).toHaveLength(20);
      const evicted = (await Promise.all(
        promises.slice(0, count - 20),
      )) as Array<any>;
      expect(
        evicted.every(
          (result) =>
            !result.ok && result.error.message === "INBOX_QUEUE_CAPACITY_RETRY",
        ),
      ).toBe(true);
      expect(actor.inboxWaiters.size).toBe(20);
      await actor.dispose();
      await Promise.all(promises);
      expect(actor.inboxWaiters.size).toBe(0);
    },
  );
});
