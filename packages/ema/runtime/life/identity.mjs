// Provisioned beside the installed entry, never derived from a request.
import { homedir } from "node:os";
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { basename, join } from "node:path";
import { read, digest, owned } from "./io.mjs";

export const ROOT = homedir();
const file = join(import.meta.dirname, "installed-resident");
const marker = lstatSync(file, {throwIfNoEntry:false});
if (marker && (!marker.isFile() || marker.nlink !== 1 || marker.size > 128)) throw Error("invalid marker");
export const INSTALLED = !!marker;
export const ACTOR = INSTALLED ? readFileSync(file, "utf8").trim() : "offline";
const entries = INSTALLED ? read(join(import.meta.dirname,"identities.json")) :
  {offline:{root:"fixtures/offline",label:"Offline",service:"ema-offline-life"}};
export const BINDING = entries?.[ACTOR];
if (!/^[a-z][a-z0-9_-]{0,63}$/.test(ACTOR) || !Object.hasOwn(entries,ACTOR) ||
    typeof BINDING?.service !== "string" || !/^ema-[a-z0-9-]+-life$/.test(BINDING.service) ||
    typeof BINDING.root !== "string" || !/^[a-z0-9_-]+(?:\/[a-z0-9_-]+)+$/.test(BINDING.root) ||
    basename(BINDING.root) !== ACTOR) throw Error("invalid resident binding");
// A stale "current" link must not return a different resident's data.
if (process.env.EMA_EXPECTED_SERVICE!==undefined &&
    (!INSTALLED || BINDING.service!==process.env.EMA_EXPECTED_SERVICE)) throw Error("resident mismatch");
export const STATE = join(".local/share", BINDING.service, "state");
export const PERSONA = join(".penguin/data/projects/default_project/agents/system_agent/app/data/ema", BINDING.root);
export const SCOPE = digest(JSON.stringify([BINDING.root,"default_project","studio:chat"]));

// Validate the data path independently of the installed code path. Recheck
// on reads as well: a running stream can outlive a bad directory switch.
export function stateHome() {
  const home=join(ROOT,STATE);
  if (realpathSync(home)!==home || (INSTALLED && !owned(home,true))) throw Error("invalid state directory");
  return home;
}
