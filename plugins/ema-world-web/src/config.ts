import { splitList, worldStringList, type WorldSettings } from "@prism-shadow/ema-world/settings.js";

export function webSessions(cfg: WorldSettings) {
  return worldStringList(cfg, "web", "initial_sessions", ["default"]);
}

function webChannelId(value?: unknown) {
  return String(value || "web:chatroom:default").trim();
}

type Fields = Record<string, unknown>;
export const settings = {
  read(cfg: WorldSettings, agent: Fields) {
    return { channelId: webChannelId(agent.channel_id), initialSessions: webSessions(cfg) };
  },
  save(_cfg: WorldSettings, input: Fields, commit: (patch: (section: Fields) => void, agent?: Fields) => void) {
    commit(section => { section.initial_sessions = splitList(input.initialSessions || ["default"]); },
      input.channelId !== undefined ? { channel_id: webChannelId(input.channelId) } : undefined);
  },
};
