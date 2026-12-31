import fs from "node:fs";
import path from "node:path";
import { loadEmaGlobalConfig } from "#penguin/project.js";
import type { ReadingPin } from "#world/reading/options.js";
import { placeStatus } from "#world/reading/places.js";

/** Only an explicitly selected, enabled shelf in a local persona directory. */
export function resolvePlacesTarget(args: readonly string[]): { dir: string; pin: ReadingPin } {
  const value = (key: string) => {
    const i = args.indexOf(key);
    return i >= 2 ? args[i + 1] : undefined;
  };
  const id = value("--persona");
  if (!id || !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$/.test(id))
    throw new Error("Explicit --persona ID required.");
  const cfg = loadEmaGlobalConfig(value("--config")),
    pin = cfg.activities?.personas[id];
  if (!pin?.publicShelf) throw new Error("Shelf disabled.");
  const dir = path.join(cfg.personasDir, id);
  if (!fs.lstatSync(dir).isDirectory()) throw new Error("Unknown persona directory.");
  return { dir, pin };
}

export async function runPlacesCli(args: string[]) {
  if (args[1] !== "list") throw new Error("Expected places list.");
  const { dir, pin } = resolvePlacesTarget(args);
  console.log(JSON.stringify(placeStatus(dir, pin)));
}
