import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { actorDigest } from "@prism-shadow/ema-actor/cognition/actor-session.js";
import type { ActorBinding } from "@prism-shadow/ema-actor";
import { withSnapshot } from "@prism-shadow/ema-core/snapshot.js";
import type { Actors } from "./actor-host.js";

/** A separate installation grant, not a token in user text or a request flag.
 * No discovery, no data for other worlds and no writes while resolving. */
export function actorBinding(directory:string,project:string,space:string,
  root=join(homedir(),".local","share","ema","actor-spaces")): ActorBinding|undefined {
  const dir=resolve(directory),persona=basename(dir),key=actorDigest(dir);
  if (![persona, project, space].every(v => typeof v === "string" && /^[\w:.-]{1,100}$/.test(v))) return;
  const privateDir=join(root,key);
  try {
    if(realpathSync(dir)!==dir || realpathSync(privateDir)!==resolve(privateDir))return;
    const st=lstatSync(privateDir);
    if(!st.isDirectory()||process.getuid&&(st.uid!==process.getuid()||(st.mode&0o077)))return;
    const g=withSnapshot<Record<string,unknown> | undefined>(join(privateDir,"grant.json"),true,(fd,size)=>
      size<=4096 ? JSON.parse(readFileSync(fd,"utf8")) : undefined);
    if(g?.v!==1||g.actor!==persona||g.project!==project||g.key!==key||g.space!==space||
       typeof g.source!=="string"||!/^[a-f0-9]{64}$/.test(g.source))return;
    return {directory:dir,persona,key,project,space,privateDir,source:g.source};
  }catch{return;}
}

export function currentBinding(binding: ActorBinding): boolean {
  const { directory, project, space, privateDir } = binding;
  return isDeepStrictEqual(actorBinding(directory, project, space, dirname(privateDir)), binding);
}

// Missing ownership and a revoked managed grant are different: only the first
// permits an independent installation to supply a contact.
export function managedBinding(directory: string, project: string, actors?: Actors) {
  if (!actors) return;
  const id = basename(directory);
  const { state } = actors.status(id);
  if (state === "unmanaged") return;
  const root = actors.space(id);
  const binding = root ? actorBinding(directory, project, "studio:chat", root) : undefined;
  return { binding, root, offline: state !== "online" };
}

export function boundActor(directory: string, project: string, actors?: Actors) {
  const managed = managedBinding(directory, project, actors);
  return managed ? managed.binding : actorBinding(directory, project, "studio:chat");
}
