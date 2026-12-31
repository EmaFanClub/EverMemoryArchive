import { Bind, Module, type Plugin } from "@prismshadow/penguin-core/plugin";
import { HD0World } from "../runtime/world.mjs";

export const PACKAGE_NAME = "@penguinharness/ema-world-room-hd0";
export const WORLD_ID = "hd0";

@Module({
  contributes: {
    "PluginLibraryModule.cards": [
      {
        id: "ema-world-room-hd0.card",
        title: "EMA World · HD0",
        titleZh: "EMA 世界 · HD0 住处",
        shortDescription: "Run the resident's home without keeping a Room viewer open.",
        shortDescriptionZh: "让伙伴在住处生活，无需一直打开房间。插件不含第三方素材。",
        category: "learning-life",
        preinstall: false,
      },
    ],
    "UseEmaPlugin.worlds": [
      {
        id: "ema-world-room-hd0.world",
        worldId: "hd0",
        displayName: "HD0 住处",
        packageName: "@penguinharness/ema-world-room-hd0",
      },
    ],
  },
})
export class EmaRoomHd0Plugin {
  @Bind("ema-world-room-hd0.world") world = () => ({ moduleUrl: import.meta.url });
}

// The World child supplies the private IPC port. A viewer is never its owner.
export function createWorld({ publishScene }: { publishScene?: ConstructorParameters<typeof HD0World>[0] }) {
  if (typeof publishScene !== "function") throw Error("HD0 requires the host scene port");
  return new HD0World(publishScene);
}

const plugin: Plugin = { modules: [EmaRoomHd0Plugin] };
export default plugin;
