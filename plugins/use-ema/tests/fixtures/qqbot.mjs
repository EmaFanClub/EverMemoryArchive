// Synthetic transport: no accounts, network posts or model calls.
export const WORLD_ID = "qqbot";
export function createWorld({ dbPath, dispatchToCompanion, enrichPendingMessage }) {
  let lastReconfigured = null, probes = 0, observe, available, prepare, receipt;
  return {
    setDefaultPersona(id) { lastReconfigured = { ...lastReconfigured, defaultPersona: id ?? "" }; },
    bindContextPerception(sink) { observe = sink; },
    bindResponseGate(gate, start) { available = gate; prepare = start; },
    async ensureBatchFacesEnriched([first]) {
      const line = { text: "fixture" };
      receipt?.bind(line);
      return [{ ...first, metadata: { recentGroupContext: [line] } }];
    },
    start({ router }) {
      const handles = [
        router.serve("/world/qqbot/status", () => ({
          ok: true, dbPath, lastReconfigured, pid: process.pid, parent: process.ppid,
          gatewayState: lastReconfigured ? "ready" : "idle",
        })),
        router.serve("/world/qqbot/webhook", ctx => ({
          receivedRaw: ctx.rawBody, sig: ctx.headers.get("x-signature-ed25519"),
        })),
        router.serve("/world/qqbot/actions/probe", () => ++probes === 1
          ? { ok: false, error: "当前服务器 IP 未在 QQ 开放平台白名单中" }
          : { ok: true, gatewayUrl: "wss://api.sgroup.qq.com/websocket" }),
        router.serve("/world/qqbot/actions/reconfigure", ({ body }) => {
          lastReconfigured = body;
          return { ok: true, status: { gatewayState: "ready", appId: body.appId } };
        }),
        router.serve("/world/qqbot/incoming", async () => {
          const other = observe({ channel: "group", sender: "unmapped", reason: "reply-unavailable" });
          receipt = observe({ channel: "group", sender: "sender", reason: "reply-unavailable" });
          const reply = await dispatchToCompanion({ channelId: "group", messageId: "item", senderName: "sender", content: "hello" });
          const media = await enrichPendingMessage({ channelId: "group", messageId: "item", attachment: { kind: "sticker" } });
          return { reply, media, accepted: await receipt?.accepted, unmapped: await other?.accepted };
        }),
        router.serve("/world/qqbot/ack", async () => {
          if (!await available("group")) return false;
          const action = await prepare("group", true, "phone");
          if (!await action.valid()) { action.cancel(); return false; }
          await action.posted();
          receipt?.release();
          return true;
        }),
      ];
      return { dispose() { for (const h of handles) h.dispose(); } };
    },
  };
}
