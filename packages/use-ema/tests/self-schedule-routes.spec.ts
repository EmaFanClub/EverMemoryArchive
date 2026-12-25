import type { WorldClient } from "../src/world-client.js";
import { describe, expect, it } from "vitest";
import { SimpleEmaRouter } from "@prism-shadow/EverMemoryArchive";
import { createUseEmaRoutes } from "../src/routes.js";
import { enqueueCompanionTurn } from "../src/services/chat-session.js";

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
      new Request(base, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          channelId: "qqbot:group:TEST",
          proactive: true,
          message: "半夜乱发",
        }),
      }),
    );
    expect(blockedRes.status).toBe(429);
    const blockedBody = (await blockedRes.json()) as Record<string, unknown>;
    expect(blockedBody.blocked).toBe(true);
    expect(String(blockedBody.error)).toContain("quiet_hours");
    expect(posted).toHaveLength(0);
    expect(recordedCount).toBe(0);

    // 2. Normal reactive reply (proactive omitted) passes straight through even during quiet hours
    const reactiveRes = await app.fetch(
      new Request(base, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          channelId: "qqbot:group:TEST",
          message: "收到啦",
        }),
      }),
    );
    expect(reactiveRes.status).toBe(200);
    expect(posted).toHaveLength(1);
    expect(recordedCount).toBe(0);

    // 3. Allowed proactive post passes and invokes recordDeliveryAfterSend
    allowProactive = true;
    const allowedRes = await app.fetch(
      new Request(base, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          channelId: "qqbot:group:TEST",
          proactive: true,
          message: "早呀",
        }),
      }),
    );
    expect(allowedRes.status).toBe(200);
    expect(posted).toHaveLength(2);
    for (const message of ["reject", "no-id"]) {
      await app.fetch(new Request(base, { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ channelId: "qqbot:group:TEST", proactive: true, message }) }));
    }
    expect(posted).toHaveLength(4);
    expect(recordedCount).toBe(1);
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
