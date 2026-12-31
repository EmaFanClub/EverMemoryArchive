// Provisioned beside the installed entry, never derived from a request.
import { homedir } from "node:os";
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { basename, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { digest, read, owned, record, key } from "./io.ts";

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
  const BINDING = record(entries) && Object.hasOwn(entries,ACTOR) ? entries[ACTOR] : undefined;
  if (!/^[a-z][a-z0-9_-]{0,63}$/.test(ACTOR) || !record(BINDING) ||
      typeof BINDING.service !== "string" || !/^ema-[a-z0-9-]+-life$/.test(BINDING.service) ||
      typeof BINDING.root !== "string" || !/^[a-z0-9_-]+(?:\/[a-z0-9_-]+)+$/.test(BINDING.root) ||
      basename(BINDING.root) !== ACTOR) throw Error("invalid resident binding");
  // A stale "current" link must not return a different resident's data.
  const {EMA_EXPECTED_SERVICE:service,EMA_EXPECTED_ACTOR:actor}=process.env;
  if (service!==undefined && (!INSTALLED || BINDING.service!==service) ||
      actor!==undefined && (!INSTALLED || ACTOR!==actor)) throw Error("resident mismatch");
  const STATE = join(".local/share", BINDING.service, "state");
  const PERSONA = join(".penguin/data/projects/default_project/agents/system_agent/app/data/ema", BINDING.root);
  return {actor:ACTOR,installed:INSTALLED,state:STATE,persona:PERSONA};
}

// Validate the data path independently of the installed code path. Recheck
// on reads as well: a running stream can outlive a bad directory switch.
export function stateHome({state,installed}: Pick<ReturnType<typeof installation>, "state" | "installed">) {
  const home=join(ROOT,state);
  if (realpathSync(home)!==home || (installed && !owned(home,true))) throw Error("invalid state directory");
  return home;
}

type Grant = [string, { v: 1; actor: string; space: string; source: string }];

// Resolve a paired directory only from the installed identity, never a request.
export function privateGrant(home: string, root = ROOT, {state,persona} = installation()): Grant | null {
  try {
    if (home!==join(root,state) || realpathSync.native(home)!==home) return null;
    const actor=join(root,persona), key=digest(actor);
    const dir=join(root,".local/share/ema/actor-spaces",key), grant=join(dir,"grant.json");
    if (!lstatSync(actor).isDirectory() || realpathSync.native(actor)!==actor ||
        realpathSync.native(dir)!==dir || !owned(dir,true) || !owned(grant)) return null;
    const binding={v:1,actor:basename(actor),space:"studio:chat",source:digest(home)} as const;
    if (isDeepStrictEqual(read(grant),{...binding,project:"default_project",key})) return [dir,binding];
  } catch { /* A malformed or missing grant authorizes nothing. */ }
  return null;
}

export function permitted([dir,binding]: Grant, request: unknown, now: number) {
  const grant=join(dir,"shared-access.json");
  if (!record(request)) return false;
  if (process.platform==="win32") {
    const s=lstatSync(grant,{throwIfNoEntry:false});
    if (!s?.isFile() || s.nlink!==1 || s.size>8192) return false;
  } else if (!owned(grant)) return false;
  const g=read(grant);
  return record(g) && Object.entries(binding).every(([k,v])=>g[k]===v) && g.key===basename(dir) &&
    g.project==="default_project" && key(g.route) && g.route===request.route &&
    typeof g.since==="number" && Number.isSafeInteger(g.since) && g.since>0 && g.since<=now && request.since===g.since;
}
