import { recallAssociations } from "../../src/cognition/semantic-memory.ts";
import { describeWorldFacts } from "../../src/world-actions.ts";
import { hd0ChangeFacts } from "../../src/worlds/hd0-actions.ts";
// The attention policy sees scoped, opaque references only. No words from
// the reader, memories, observer or wish are used to invent an association.
import { lingering } from "./reading-awareness.mjs";
import { reflection } from "./memory.mjs";

export const TARGETS = Object.freeze([...lingering.TARGETS]);
const scope = l => ({world:"hd0",actor:l?.binding?.persona??"offline"});
export { effect } from "../../src/worlds/resident.ts";

function reference(l, kind, key, target, since, span) {
  return {...scope(l), kind, key, target, since, until:since+span};
}

function* evidence(l, now) {
  for (const [key,v] of Object.entries(lingering.live(l.lingering,now,l.library))) {
    if (v.kind === "wish" && TARGETS.includes(v.target))
      yield reference(l,"concern",key,v.target,v.born,lingering.WISH_SPAN);
  }
  for (const m of reflection.clean(l.retrospect,now,l.library).memories) {
    if (TARGETS.includes(m.anchor)) yield reference(l,"experience","r"+m.id,m.anchor,m.at,21600);
  }
}

export function sample(l,perception,now) {
  const spent = l.attended.filter(x=>x.until>now).map(x=>x.key);
  return perception.sample(now,scope(l),[...evidence(l,now)],spent);
}

export function annotate(l, q, links, now) {
  for (const {target,kind,key} of links) {
    for (const x of q.nearbyChanges) {
      if (x.object === target && !x.via?.includes(kind)) (x.via ??= []).push(kind);
    }
    // The inspector receives the finite reason, never a wish or its key.
    if (kind === "concern" && Object.hasOwn(l.lingering,key))
      q.onMind[key] = lingering.present(l.lingering[key],now,l.library);
  }
}

// A related change can share its observation with unrelated, incidental facts.
export function cue(change) {
  if (!change || change.kind==="none") return;
  const selected=change.kind==="group" ? change.rows : change.rows.filter(x=>x.via?.length);
  return describeWorldFacts(hd0ChangeFacts(selected)) || undefined;
}

// Older actors could explicitly associate a private word with a scene. Keep
// those memories until their original expiry, never recreate the old editor.
export function recall(l,q,now) {
  if (!l.associations) return;
  const cues=[];
  const add=(kind,ref)=>cues.push({alias:"s"+cues.length,kind,ref,live:true});
  const c=l.contact;
  if (c.enabled && q.visitor && ["near","beside"].includes(q.contact) && now-c.sampled<9) {
    add("person","companion");
    if (c.sky) add("weather",c.sky);
  }
  for (const key of new Set((q.nearbyChanges??[]).map(x=>x.object))) add("object",key);
  const {recalled,graph}=recallAssociations({
    scope:l.associations.scope,now:Math.trunc(now),graph:l.associations,cues,
  });
  if (!recalled.length) return;
  q.memories=[...new Set(recalled.map(row=>row.motif))];
  for (const m of graph.links) if (recalled.some(x=>x.id===m.id)) m.seen=Math.trunc(now);
  return graph;
}
