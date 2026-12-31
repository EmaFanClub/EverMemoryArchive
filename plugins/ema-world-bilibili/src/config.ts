import { splitList, worldStringList, type EmaGlobalConfig } from "@prism-shadow/EverMemoryArchive/world-sdk";

export function bilibiliTargets(cfg: EmaGlobalConfig) {
  return {
    rooms: worldStringList(cfg, "bilibili", "rooms"),
    videoTargets: worldStringList(cfg, "bilibili", "video_targets"),
    dmTargets: worldStringList(cfg, "bilibili", "dm_targets"),
  };
}

type Fields = Record<string, unknown>;
export const settings = {
  read: bilibiliTargets,
  save(_cfg: EmaGlobalConfig, input: Fields, commit: (patch: (section: Fields) => void) => void) {
    commit(section => {
      section.rooms = splitList(input.rooms);
      section.video_targets = splitList(input.videoTargets);
      section.dm_targets = splitList(input.dmTargets);
    });
  },
};
