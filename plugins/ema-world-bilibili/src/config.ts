import { splitList, worldStringList, type WorldSettings } from "@prism-shadow/ema-world/settings.js";

export function bilibiliTargets(cfg: WorldSettings) {
  return {
    rooms: worldStringList(cfg, "bilibili", "rooms"),
    videoTargets: worldStringList(cfg, "bilibili", "video_targets"),
    dmTargets: worldStringList(cfg, "bilibili", "dm_targets"),
  };
}

type Fields = Record<string, unknown>;
export const settings = {
  read: bilibiliTargets,
  save(_cfg: WorldSettings, input: Fields, commit: (patch: (section: Fields) => void) => void) {
    commit(section => {
      section.rooms = splitList(input.rooms);
      section.video_targets = splitList(input.videoTargets);
      section.dm_targets = splitList(input.dmTargets);
    });
  },
};
