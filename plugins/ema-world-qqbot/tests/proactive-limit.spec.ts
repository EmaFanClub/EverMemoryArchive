import { describe, it, expect, vi } from "vitest";
import { SqliteWorldStore } from "@prism-shadow/EverMemoryArchive";
import { QQPostBlocked, replyToQQBotChannel, type QQBotOutboundDeps } from "../src/outbound.js";
import type { QQBotRestClient } from "../src/rest.js";

describe("Local proactive quota", () => {
  const channel = "qqbot:group:fixture";
  function fixture(limit?: number) {
    const store = SqliteWorldStore.open(":memory:", "qqbot");
    const send = vi.fn(async () => ({ id: "test_" + ++sequence }));
    let sequence = 0;
    const deps: QQBotOutboundDeps = {
      getConfig: () => ({
        appId: "fixture",
        transport: "websocket",
        dbPath: ":memory:",
        sandbox: false,
        proactiveDailyLimit: limit,
      }),
      getRest: () => ({ sendGroupMessage: send }) as unknown as QQBotRestClient,
      store,
      now: () => Date.parse("2026-12-13T13:24:25+08:00"),
      resolveTtsSynthesizer: () => null,
      proactiveGroupPermissions: new Map(),
      liveFlowByChannel: new Map(),
      onReplyRecorded: () => {},
    };
    return {
      store,
      send,
      deps,
      post: () => replyToQQBotChannel(deps, channel, "test", { proactive: true }),
    };
  }
  it("does not reserve a hidden four-bubble budget or erase a previous counter", async () => {
    const { store, send, post } = fixture();
    try {
      for (let i = 0; i < 4; i++)
        expect(store.reserveDailyQuota("qqbot:fixture", "2026-12-13", 4)).toBe(true);
      const spy = vi.spyOn(store, "reserveDailyQuota");
      for (let i = 0; i < 6; i++) expect((await post()).mode).toBe("proactive");
      expect(spy).not.toHaveBeenCalled();
      expect(send).toHaveBeenCalledTimes(6);
      expect(store.reserveDailyQuota("qqbot:fixture", "2026-12-13", 4)).toBe(false);
    } finally {
      store.close();
    }
  });
  it.each([0, 1, 4])("honors an explicit local cap of %i", async (limit) => {
    const { store, send, post } = fixture(limit);
    try {
      for (let i = 0; i < limit; i++) await post();
      const refused = post();
      await expect(refused).rejects.toBeInstanceOf(QQPostBlocked);
      await expect(refused).rejects.toThrow("Proactive daily quota");
      expect(send).toHaveBeenCalledTimes(limit);
    } finally {
      store.close();
    }
  });
  it("does not turn normal replies into proactive sends and surfaces platform refusals without retry", async () => {
    const { store, send, deps, post } = fixture();
    try {
      await expect(replyToQQBotChannel(deps, channel, "test")).rejects.toThrow(/reply window/);
      expect(send).not.toHaveBeenCalled();
      send.mockRejectedValueOnce(new Error("platform refused"));
      const attempted = post();
      await expect(attempted).rejects.not.toBeInstanceOf(QQPostBlocked);
      await expect(attempted).rejects.toThrow("platform refused");
      expect(send).toHaveBeenCalledTimes(1);
    } finally {
      store.close();
    }
  });
  it("keeps a platform ACK distinct from a skipped local log write", async () => {
    const { store, send, post } = fixture();
    try {
      const other = "qqbot:group:other";
      store.appendMessage(other, { id: "test_1", world: "qqbot", partId: other,
        sender: { id: "peer", name: "peer" }, content: "existing", timestamp: 1 });
      expect(await post()).toMatchObject({ result: { id: "test_1" }, logPersisted: false });
      expect(send).toHaveBeenCalledTimes(1);
      expect(store.getChannelMessageById(channel, "test_1")).toBeNull();
    } finally { store.close(); }
  });
});
