import { setImmediate } from "node:timers/promises";
import type { EmaCtx, EmaInput } from "@prism-shadow/ema-world/interfaces.js";
import { SqliteWorldStore } from "@prism-shadow/ema-world/worlds/sqlite-store.js";
import { createQQBotRestClient, createQQBotTokenManager, createQQBotWorld } from "../../../../plugins/ema-world-qqbot/src/index.js";

// Only transport is local. The installed adapter owns routing, reply windows and receipts.
export function mountQQ(ctx: EmaCtx) {
  const group = "TEST_GROUP_001", outbound: string[] = [];
  const config = {
    dbPath: ":memory:", transport: "passive" as const, sandbox: true, appId: "fixture", appSecret: "fixture",
    observerToken: "fixture", observerContextMessages: 6, observerGroupMap: { [group]: "700" },
  };
  const auth = createQQBotTokenManager({
    ...config, fetchImpl: async () => Response.json({ access_token: "fixture", expires_in: 7200 }),
  });
  const rest = createQQBotRestClient({
    auth, apiBaseUrl: "https://qq.invalid",
    async fetchImpl(url, init) {
      if (init?.method !== "POST" || String(url) !== "https://qq.invalid/v2/groups/" + group + "/messages")
        throw Error("Unexpected QQ destination");
      outbound.push(JSON.parse(String(init.body)).content);
      return Response.json({ id: "ack-" + outbound.length });
    },
  });
  let seq = 0, received: EmaInput | undefined;
  const store = SqliteWorldStore.open(":memory:", "qqbot");
  const world = createQQBotWorld({ config, store, auth, rest, onInbound(input) { received = input; } });
  const handle = world.start(ctx);
  return {
    channelId: "qqbot:group:" + group, outbound,
    async say(text: string, mentioned = true, sender = "user_primary"): Promise<EmaInput | undefined> {
      received = undefined;
      if (mentioned) await world.handleInboundEvent({
        eventType: "GROUP_AT_MESSAGE_CREATE",
        data: { id: "in-" + ++seq, group_openid: group, author: { member_openid: sender }, content: text, timestamp: new Date().toISOString() },
      });
      else world.ingestObserverPush({
        post_type: "message", message_type: "group", group_id: "700", user_id: sender, message_id: ++seq, raw_message: text,
      }, { authenticatedSource: true });
      await setImmediate(); // QQ publishes onInbound after persistence.
      return received;
    },
    close() { handle.dispose(); store.close(); },
  };
}
