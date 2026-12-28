// Provisioned beside the installed entry, never derived from a request.
import { homedir } from "node:os";
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { read, owned, record, key } from "../io.mjs";

export const ROOT = homedir();
// Only old paired readers have a machine-local identity. Importing the
// plugin must not inspect an installation or switch the current actor.
export function installation(directory=import.meta.dirname) {
  const file = join(directory, "installed-resident");
  const marker = lstatSync(file, {throwIfNoEntry:false});
  if (marker && (!marker.isFile() || marker.nlink !== 1 || marker.size > 128)) throw Error("invalid marker");
  const INSTALLED = !!marker;
  const ACTOR = INSTALLED ? readFileSync(file, "utf8").trim() : "offline";
  const entries = INSTALLED ? read(join(directory,"identities.json")) :
    {offline:{root:"fixtures/offline",label:"Offline",service:"ema-offline-life"}};
  const BINDING = entries?.[ACTOR];
  if (!/^[a-z][a-z0-9_-]{0,63}$/.test(ACTOR) || !Object.hasOwn(entries,ACTOR) ||
      typeof BINDING?.service !== "string" || !/^ema-[a-z0-9-]+-life$/.test(BINDING.service) ||
      typeof BINDING.root !== "string" || !/^[a-z0-9_-]+(?:\/[a-z0-9_-]+)+$/.test(BINDING.root) ||
      basename(BINDING.root) !== ACTOR) throw Error("invalid resident binding");
  // A stale "current" link must not return a different resident's data.
  if (process.env.EMA_EXPECTED_SERVICE!==undefined &&
      (!INSTALLED || BINDING.service!==process.env.EMA_EXPECTED_SERVICE)) throw Error("resident mismatch");
  const STATE = join(".local/share", BINDING.service, "state");
  const PERSONA = join(".penguin/data/projects/default_project/agents/system_agent/app/data/ema", BINDING.root);
  return {actor:ACTOR,installed:INSTALLED,state:STATE,persona:PERSONA};
}

// Validate the data path independently of the installed code path. Recheck
// on reads as well: a running stream can outlive a bad directory switch.
export function stateHome() {
  const {state,installed}=installation();
  const home=join(ROOT,state);
  if (realpathSync(home)!==home || (installed && !owned(home,true))) throw Error("invalid state directory");
  return home;
}

export function permitted([path,binding],request,now) {
  const grant=join(dirname(path),"shared-access.json");
  if (!record(request)) return false;
  if (process.platform==="win32") {
    const s=lstatSync(grant,{throwIfNoEntry:false});
    if (!s?.isFile() || s.nlink!==1 || s.size>8192) return false;
  } else if (!owned(grant)) return false;
  const g=read(grant);
  return record(g) && Object.keys(binding).every(k=>g[k]===binding[k]) && g.key===basename(dirname(path)) &&
    g.project==="default_project" && key(g.route) && g.route===request.route &&
    Number.isSafeInteger(g.since) && g.since>0 && g.since<=now && request.since===g.since;
}
