import type { EmaInput } from "@prism-shadow/ema-world/interfaces.js";
import { addressedElsewhere } from "@prism-shadow/ema-cognition/speaker.js";
import type { EmaRouter } from "@prism-shadow/ema-world";
import { contactFor, qqBotConfig, qqChannelPersona, type QQSettings } from "./config.js";
import { privateChannel } from "./delivery.ts";

export const contact = (appId: string) => ({
  recipient(cfg: QQSettings, channel: string) {
    return qqChannelPersona(qqBotConfig(cfg).personaByOpenId, channel);
  },
  route: contactFor.bind(null, appId),
  delivery: privateChannel.bind(null, appId),
  async screen({actor,channel,account,people,since}: {
    actor:string; channel:string; account:string; people:readonly string[]; since:number;
  }, read:(uri:string)=>Promise<unknown>) {
    const bot="bot:"+account;
    const live=await read("/world/qqbot/status") as {configured:boolean;gatewayState:string;defaultPersona:string;appId:string};
    if(!live?.configured || live.gatewayState!=="ready" || live.defaultPersona!==actor ||
       "bot:"+live.appId!==bot)return;
    const page=await read("/world/qqbot/channels/"+encodeURIComponent(channel)+"/items?limit=30") as
      {world:string;channelId:string;items:EmaInput[]};
    if(page?.world!=="qqbot"||page.channelId!==channel||!Array.isArray(page.items))return;
    const rows:{side:"self"|"peer"; at:number; text:string}[]=[], seen=new Set<string>();
    for(const m of page.items.slice(0,30)){
      if(m?.world!=="qqbot"||m.partId!==channel||typeof m.id!=="string"||!m.id||seen.has(m.id)||
        !Number.isSafeInteger(m.timestamp)||m.timestamp<since||m.timestamp>Date.now()+1000||
        m.metadata?.recalled||m.metadata?.draft||addressedElsewhere(m))continue;
      const self=m.metadata?.direction==="outbound";
      if(self?m.sender?.id!==bot:!people.includes(m.sender?.id)||m.sender?.id===bot)continue;
      const raw=typeof m.content==="string"?m.content.trim():"";
      const text=raw?raw.slice(0,1000):m.attachments?.length?"[附件]":"";
      if(!text)continue;
      seen.add(m.id);
      rows.push({side:self?"self":"peer",at:m.timestamp,text});
    }
    return rows.sort((a,b)=>a.at-b.at).slice(-12);
  },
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
});
