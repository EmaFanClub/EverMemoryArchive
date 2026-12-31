/**
 * RFC 0010: one actor, observations rather than personality modes.
 * The caller supplies authority. Events never grant access or select an identity.
 * Rebuild from committed sources; this is not another transcript or a task queue.
 */
import { readFileSync, realpathSync, lstatSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { homedir } from "node:os";
import { withSnapshot } from "./history-window.js";
import { copies } from "./private-quote.js";
import { actorDigest } from "./actor-session.js";
import { row, list, code, clip, type CurrentActivity, type Episode } from "./actor-evidence.js";
export { actorDigest } from "./actor-session.js";
export { privateOrigin, actorHistory, actorEvidence, type ActorEvidence } from "./actor-evidence.js";

export {sharedWorldTurn,sharedPrivateTurn,sharedRecall,sharedRoute,sharedHint} from "./shared-moments.js";
export type {SharedRecall,SharedRoute} from "./shared-moments.js";
export const ACTOR_EVENTS=Object.freeze(["message","arrival","call","clock","presence"] as const);
export type ActorEvent=typeof ACTOR_EVENTS[number];
export interface ActorBinding {
  directory: string;
  persona: string;
  space: string;
  key: string;
  source: string;
  project: string;
  privateDir: string;
}

/** A separate installation grant, not a token in user text or a request flag.
 * No discovery, no data for other worlds and no writes while resolving. */
export function actorBinding(directory:string,project:string,space:string,
  root=join(homedir(),".local","share","ema","actor-spaces")): ActorBinding|undefined {
  const dir=resolve(directory),persona=basename(dir),key=actorDigest(dir);
  if(!code(persona)||!code(project)||!code(space))return;
  const privateDir=join(root,key);
  try {
    if(realpathSync(dir)!==dir || realpathSync(privateDir)!==resolve(privateDir))return;
    const st=lstatSync(privateDir);
    if(!st.isDirectory()||process.getuid&&(st.uid!==process.getuid()||(st.mode&0o077)))return;
    const g=withSnapshot(join(privateDir,"grant.json"),true,(fd,size)=>
      size<=4096 ? row(JSON.parse(readFileSync(fd,"utf8"))) : undefined);
    if(g?.v!==1||g.actor!==persona||g.project!==project||g.key!==key||g.space!==space||
       typeof g.source!=="string"||!/^[a-f0-9]{64}$/.test(g.source))return;
    return {directory:dir,persona,key,project,space,privateDir,source:g.source};
  }catch{return;}
}

/** Only a memory-bearing frame also takes the verified events. */
export function actorCurrent(binding:ActorBinding,now:number,body:unknown,into?:Episode[]):CurrentActivity | undefined {
  const snap=row(body);
  const valid=(t:unknown):t is number=>typeof t==="number" && Number.isSafeInteger(t) && t<=now+1000 && t>=now-86400000;
  if (snap.v!==1 || snap.actor!==binding.persona || snap.space!==binding.space ||
      snap.source!==binding.source || !valid(snap.at)) return;
  if (into) {
    for (const raw of list(snap.events)) {
      const {kind,at,text}=row(raw);
      if (!valid(at) || at>snap.at || !(kind==="activity" || kind==="displayed" || kind==="reflection")) continue;
      const t=clip(text,108);
      if (t) into.push({kind,at,text:t});
    }
    into.sort((a,b)=>a.at-b.at);
  }
  const c=row(snap.current), place=code(c.place), activity=code(c.activity), book=clip(c.book,64);
  if (now-snap.at<=120000 && place && activity) return {at:snap.at,place,activity,...(book?{book}:{}),
    ...(typeof c.page==="number" && Number.isSafeInteger(c.page) && c.page>=0 ? {page:c.page} : {})};
  return undefined;
}

/** Utterance permission belongs to the host. The projection only identifies
 * words actually present; the same check also covers explicit quotations. */
export function echoesPrivate(text:string, ...words:(readonly string[])[]) {
  return Array.from(text).length>=4 && copies(text,words);
}
