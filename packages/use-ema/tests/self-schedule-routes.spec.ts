import type { WorldClient } from "../src/world-client.js";
import { describe, expect, it, vi } from "vitest";
import { postWorldMessages, SimpleEmaRouter } from "@prism-shadow/EverMemoryArchive";
import { createUseEmaRoutes } from "../src/routes.js";
import { enqueueCompanionTurn } from "../src/services/chat-session.js";

const channel = "qqbot:group:TEST";

function qqPost(fields: Record<string, unknown>): RequestInit {
  return {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ channelId: channel, ...fields }),
  };
}

function createFakeWorldHub(): { hub: WorldClient; posted: Array<Record<string, unknown>> } {
  const router = new SimpleEmaRouter();
  const posted: Array<Record<string, unknown>> = [];
  router.serve("/world/qqbot/actions/message.post", (ctx) => {
    const body = (ctx.body ?? {}) as Record<string, unknown>;
    posted.push(body);
    if (body.message === "reject") return { ok: false };
    if (body.message === "no-id") return { ok: true };
    return { ok: true, result: { id: `msg_${posted.length}` } };
  });
  return {
    hub: { router } as unknown as WorldClient,
    posted,
  };
}

describe("Use-EMA Outbound Proactive HTTP Hard Brake", () => {
  it("blocks --proactive POST with HTTP 429 when QuietPolicy denies, while passing normal replies and recording allowed proactive posts", async () => {
    const { hub, posted } = createFakeWorldHub();
    let allowProactive = false;
    let recordedCount = 0;

    const app = createUseEmaRoutes({
      worldClient: hub,
      checkProactiveOutboundBrake: () => {
        if (!allowProactive) {
          return {
            allow: false,
            reason: "quiet_policy_blocked:quiet_hours",
            nextAllowedAtMs: 1796970000000,
          };
        }
        return {
          allow: true,
          reason: "allowed",
          recordDeliveryAfterSend: (id) => {
            expect(id).toBe("msg_2");
            recordedCount += 1;
          },
        };
      },
    });

    const base = "http://localhost/api/plugins/@penguinharness/use-ema/world/qqbot/actions/message.post";

    // 1. Blocked proactive post during quiet hours -> HTTP 429, never hits World handler
    const blockedRes = await app.fetch(
      new Request(base, qqPost({ proactive: true, message: "半夜乱发" })),
    );
    expect(blockedRes.status).toBe(429);
    const blockedBody = (await blockedRes.json()) as Record<string, unknown>;
    expect(blockedBody.blocked).toBe(true);
    expect(String(blockedBody.error)).toContain("quiet_hours");
    expect(posted).toHaveLength(0);
    expect(recordedCount).toBe(0);

    // 2. Normal reactive reply (proactive omitted) passes straight through even during quiet hours
    const reactiveRes = await app.fetch(
      new Request(base, qqPost({ message: "收到啦" })),
    );
    expect(reactiveRes.status).toBe(200);
    expect(posted).toHaveLength(1);
    expect(recordedCount).toBe(0);

    // 3. Allowed proactive post passes and invokes recordDeliveryAfterSend
    allowProactive = true;
    const allowedRes = await app.fetch(
      new Request(base, qqPost({ proactive: true, message: "早呀" })),
    );
    expect(allowedRes.status).toBe(200);
    expect(posted).toHaveLength(2);
    for (const message of ["reject", "no-id"]) {
      await app.fetch(new Request(base, qqPost({ proactive: true, message })));
    }
    expect(posted).toHaveLength(4);
    expect(recordedCount).toBe(1);
  });

  it.each(["blocked", "uncertain"])("counts only a real batch prefix after a %s tail", async flag => {
    const messages = ["first", "second"];
    const prefix = await postWorldMessages(async (_, init) => {
      if (init.method === "GET") return {};
      if (JSON.parse(String(init.body)).message === "first") return { ok: true, channelId: channel, result: { id: "one" } };
      return { ok: false, [flag]: true };
    }, { world: "qqbot", channel, messages, delayMs: 0 });
    expect(prefix).toMatchObject({ messageIds: ["one"], partial: true, [flag]: true });
    const router = new SimpleEmaRouter(), record = vi.fn();
    const path = "/world/qqbot/actions/message.post";
    router.serve(path, () => prefix);
    const app = createUseEmaRoutes({ worldClient: { router } as unknown as WorldClient,
      checkProactiveOutboundBrake: () => ({ allow: true, reason: "allowed", recordDeliveryAfterSend: record }) });
    for (const input of [{ content: "first" }, { messages }]) {
      await app.request(path, qqPost({ proactive: true, ...input }));
      expect(record.mock.calls).toEqual("messages" in input ? [["one"]] : []);
    }
  });

  it("returns the actual World ACK even if its follow-up accounting fails", async () => {
    const { hub, posted } = createFakeWorldHub();
    const record = vi.fn(() => { throw Error("private-fixture"); });
    const app = createUseEmaRoutes({
      worldClient: hub,
      checkProactiveOutboundBrake: () => ({ allow: true, reason: "allowed", recordDeliveryAfterSend: record }),
    });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const response = await app.request(
        "/world/qqbot/actions/message.post",
        qqPost({ proactive: true, message: "已发出" }),
      );
      expect(posted).toHaveLength(1);
      expect(record).toHaveBeenCalledWith("msg_1");
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ ok: true, result: { id: "msg_1" } });
      expect(warn).toHaveBeenCalledOnce();
      expect(JSON.stringify(warn.mock.calls)).not.toMatch(/private-fixture|已发出/);
    } finally { warn.mockRestore(); }
  });

  it("cancels a queued observation immediately without releasing the running turn or overtaking it", async () => {
    const id = "queue", entered = Promise.withResolvers<void>(), gate = Promise.withResolvers<void>();
    const active = new AbortController(), queued = new AbortController();
    const calls: string[] = [];
    const first = enqueueCompanionTurn(id, async () => {
      entered.resolve();
      await gate.promise;
      calls.push("finished");
    }, undefined, active.signal).then(() => calls.push("returned"), () => calls.push("abandoned"));
    await entered.promise;
    const second = enqueueCompanionTurn(id, async () => calls.push("started"), undefined, queued.signal)
      .catch(reason => calls.push(reason.message));
    queued.abort(Error("paused"));
    active.abort();
    const third = enqueueCompanionTurn(id, async () => calls.push("next"));
    try {
      await new Promise<void>(resolve => setImmediate(resolve));
      expect(calls).toEqual(["paused"]);
    } finally {
      gate.resolve();
      await Promise.all([first, second, third]);
    }
    expect(calls).toEqual(["paused", "finished", "returned", "next"]);
  });

  it("enqueueCompanionTurn propagates caller rejection without leaking an unhandled rejection on the tracked chain", async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => {
      unhandled.push(reason);
    };
    process.on("unhandledRejection", onUnhandled);
    try {
      await expect(
        enqueueCompanionTurn("test-unhandled-persona", async () => {
          throw new Error("HTTP 503: penguin-server is starting");
        }),
      ).rejects.toThrow(/penguin-server is starting/);
      await new Promise((r) => setTimeout(r, 25));
      expect(unhandled).toHaveLength(0);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });
});
