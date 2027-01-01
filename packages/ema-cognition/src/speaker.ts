import { createHash } from "node:crypto";
import type { EmaInput } from "@prism-shadow/ema-world/interfaces.js";
import { privateOrigin } from "@prism-shadow/ema-world/settings.js";
import type { ActorMessage, ActorStoreChat } from "@prism-shadow/ema-transcript/reader.js";

export function addressedElsewhere(input: EmaInput): boolean {
  return input.metadata?.partyAudience === "member" || input.metadata?.audience === "other";
}

export function normalizeFriendlySpeakerName(name: string | undefined, fallback: string) {
  const trimmed = typeof name === "string" ? name.trim() : "";
  return !trimmed || /^(?:obs:|[0-9a-f]{24,}$)/i.test(trimmed) ? fallback : trimmed;
}

/** A route-local display label, never proof of identity or authority. */
export function worldSpeaker(world: string, channel: string, senderId: string | undefined, senderName: string | undefined) {
  const name = normalizeFriendlySpeakerName(senderName, "");
  // Observer records can pair an obs:<id> key with the bare ID as a fallback name.
  if (name && name !== senderId && senderId !== "obs:" + name) return name;
  if (!senderId) return "对方";
  const key = JSON.stringify([world, channel, senderId]);
  return "访客·" + createHash("sha256").update(key).digest("hex").slice(0, 8);
}

// Labels only. Names on old incoming messages may lack a World; an outgoing
// destination must always be evidenced by that message's own confirmed route.
function channelName(world: string, channel: string) {
  if (world === "qqbot")
    return channel.startsWith("qqbot:group:") ? "QQ 群聊" : channel.startsWith("qqbot:c2c:") ? "QQ 私聊" : "QQ";
  return world === "web" ? "网页" : world === "bilibili" ? "哔哩哔哩" : world === "channel" ? "频道" : "外部";
}

export function studioSource(m: ActorMessage) {
  const world = typeof m.world === "string" ? m.world : "";
  const channel = typeof m.channel === "string" ? m.channel : "";
  const origin = privateOrigin(world, channel);
  if (origin || (!world && !channel && m.speaker === "player" && (!m.senderId || m.senderId === "player")))
    return { source: origin === "hd0" ? "Room" : origin === "webui" ? "工坊" : "本地对话" };
  return {
    name: worldSpeaker(world, channel, typeof m.senderId === "string" ? m.senderId : undefined, m.senderName),
    source: channelName(channel.startsWith("qqbot:") ? "qqbot" : world, channel),
  };
}

export function chatHistory({ personaId, agentId, title, updatedAt, messages }: ActorStoreChat) {
  return { personaId, agentId, title, updatedAt, messages: messages.map(m => {
    if (m.role === "user") {
      const byline = studioSource(m);
      return byline.name ? { ...m, byline } : m;
    }
    const { world, channel } = m;
    const destination = m.role === "companion" && m.speaker === personaId && typeof world === "string" && world &&
      typeof channel === "string" && channel && !privateOrigin(world, channel) ? channelName(world, channel) : undefined;
    return { ...m, destination };
  }) };
}
