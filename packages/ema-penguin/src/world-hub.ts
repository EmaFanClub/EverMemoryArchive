/** Assemble the configured Penguin channel alongside installed Worlds. */
import fs from "node:fs";
import { createWorldHub, type SharedWorldHub, type WorldHubOptions } from "@prism-shadow/ema-world/world-hub.js";
import { worldDbPath } from "@prism-shadow/ema-world/settings.js";
import { channelSettings, loadEmaGlobalConfig, type EmaGlobalConfig } from "./project.js";
import { PenguinChannelWorld } from "./channel-world.js";

export type { SharedWorldHub };

export interface SharedWorldHubOptions extends WorldHubOptions {
  /** Use the same snapshot that the child passed to the factories. */
  config?: EmaGlobalConfig;
  configPath?: string;
}

export function createWorldHubInstance(options: SharedWorldHubOptions = {}): SharedWorldHub {
  return createWorldHub(options, () => {
    const cfg = options.config ?? loadEmaGlobalConfig(options.configPath);
    const { dataDir } = cfg.world;
    fs.mkdirSync(dataDir, { recursive: true });
    const channels = channelSettings.read(cfg).channels.filter(
      (c) => typeof c === "string" && c.trim() && c.trim() !== "default_channel",
    );
    const world = new PenguinChannelWorld({
      channels,
      passive: !process.env.PENGUIN_ORG_ID,
      stateFile: worldDbPath(cfg, "channel"),
    });
    return {
      dataDir,
      builtin: { worldId: "channel", world, name: "PenguinChannelWorld", installation: "ema/builtin/channel@1" },
    };
  });
}
