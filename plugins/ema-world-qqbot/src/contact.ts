import type { EmaGlobalConfig, EmaRouter } from "@prism-shadow/EverMemoryArchive/world-sdk";
import { contactFor, qqBotConfig, qqChannelPersona } from "./config.js";
import { privateChannel } from "./delivery.mjs";

export const contact = {
  recipient(cfg: EmaGlobalConfig, channel: string) {
    return qqChannelPersona(qqBotConfig(cfg).personaByOpenId, channel);
  },
  route: contactFor,
  delivery: privateChannel,
  async passive(router: Pick<EmaRouter, "read">, channel: string, actor: string, account?: string): Promise<"open" | "closed" | "unknown"> {
    const status = await router.read<{configured:boolean; gatewayState:string; defaultPersona:string; appId:string}>(
      "/world/qqbot/status", {method:"GET"},
    );
    if (!account || status?.configured !== true || status.gatewayState !== "ready" ||
        status.defaultPersona !== actor || String(status.appId) !== account) return "unknown";
    const live = await router.read<{world:string; channels:{channelId:string; passiveReplyActive:boolean}[]}>(
      "/world/qqbot/channels", {method:"GET"},
    );
    const row = live?.world === "qqbot" && Array.isArray(live.channels)
      ? live.channels.find(item => item.channelId === channel) : undefined;
    return typeof row?.passiveReplyActive === "boolean" ? row.passiveReplyActive ? "open" : "closed" : "unknown";
  },
};
