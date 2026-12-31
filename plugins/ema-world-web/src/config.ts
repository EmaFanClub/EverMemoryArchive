import { splitList, worldStringList, type EmaGlobalConfig } from "@prism-shadow/EverMemoryArchive/world-sdk";

export function webSessions(cfg: EmaGlobalConfig) {
  return worldStringList(cfg, "web", "initial_sessions", ["default"]);
}

function webChannelId(value?: unknown) {
  return String(value || "web:chatroom:default").trim();
}

type Fields = Record<string, unknown>;
export const settings = {
  read(cfg: EmaGlobalConfig, agent: Fields) {
    return { channelId: webChannelId(agent.channel_id), initialSessions: webSessions(cfg) };
  },
  save(_cfg: EmaGlobalConfig, input: Fields, commit: (patch: (section: Fields) => void, agent?: Fields) => void) {
    commit(section => { section.initial_sessions = splitList(input.initialSessions || ["default"]); },
      input.channelId !== undefined ? { channel_id: webChannelId(input.channelId) } : undefined);
  },
};
