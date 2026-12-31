import fs from "node:fs";
import path from "node:path";
import { loadEmaGlobalConfig } from "./project.js";
import type { ReadingPin } from "@prism-shadow/ema-world/reading/options.js";

/** Only an explicitly selected, enabled shelf in a local persona directory. */
export function resolvePlacesTarget(id: string | undefined, configPath?: string): { dir: string; pin: ReadingPin } {
  if (!id || !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$/.test(id))
    throw new Error("Explicit --persona ID required.");
  const cfg = loadEmaGlobalConfig(configPath),
    pin = cfg.activities?.personas[id];
  if (!pin?.publicShelf) throw new Error("Shelf disabled.");
  const dir = path.join(cfg.personasDir, id);
  if (!fs.lstatSync(dir).isDirectory()) throw new Error("Unknown persona directory.");
  return { dir, pin };
}
