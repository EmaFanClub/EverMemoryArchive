import { existsSync, readFileSync } from "node:fs";
import type { CliCommandData } from "@prismshadow/penguin-core/cli";
import { installedCommand } from "../installed.js";

type Contribution = CliCommandData & {
  name: string;
  checkout: string;
  usage: string;
  aliases?: string[];
  world?: string;
};

const manifest = new URL("./plugins.json", import.meta.url);
const entries: Contribution[] = existsSync(manifest) ? JSON.parse(readFileSync(manifest, "utf8")) : [];
export const plugins = entries.map(entry => ({ ...entry, load: installedCommand(entry, manifest) }));

export async function worldPresentation(targetPath: string) {
  const world = /^\/world\/([^/?]+)\//i.exec(targetPath)?.[1].toLowerCase();
  return world ? plugins.find(plugin => plugin.world === world)?.load?.() : undefined;
}
