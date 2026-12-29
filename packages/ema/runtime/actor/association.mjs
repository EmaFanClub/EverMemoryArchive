import { recallAssociations } from "../../src/cognition/semantic-memory.ts";
import { describeWorldFacts } from "../../src/world-actions.ts";
import { hd0ChangeFacts } from "../../src/worlds/hd0-actions.ts";
import { visibleVisitor } from "./contact.mjs";
// The attention policy sees scoped, opaque references only. No words from
// the reader, memories, observer or wish are used to invent an association.
import { lingering } from "./reading-awareness.mjs";

export const TARGETS = lingering.TARGETS;
export { effect } from "../../src/worlds/resident.ts";

export function evidence(l) {
  const actor=l.binding?.persona??"offline", links=[];
  function link(kind,key,target,since,span) {
    if (TARGETS.has(target)) links.push({world:"hd0",actor,kind,key,target,since,until:since+span});
  }
  // Restore/commit already checked the entries. Perception expires each link
  // at its original deadline, without decoding private text on every tick.
  for (const [key,v] of Object.entries(l.lingering)) {
    if (v.kind==="wish") link("concern",key,v.target,v.born,lingering.WISH_SPAN);
  }
  for (const m of l.retrospect?.memories??[]) link("experience","r"+m.id,m.anchor,m.at,21600);
  return links;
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
  if (!l.associations || !l.binding) return;
  const cues=[];
  const add=(kind,ref)=>cues.push({alias:"s"+cues.length,kind,ref,live:true});
  const c=l.contact;
  if (c.enabled && visibleVisitor(l,now) && now>=c.sampled && now-c.sampled<9) {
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
