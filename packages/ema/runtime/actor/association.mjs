import { recallAssociations } from "../../src/cognition/semantic-memory.ts";
import { describeWorldFacts } from "../../src/world-actions.ts";
import { hd0ChangeFacts } from "../../src/worlds/hd0-actions.ts";
// The attention policy sees scoped, opaque references only. No words from
// the reader, memories, observer or wish are used to invent an association.
import { lingering } from "./reading-awareness.mjs";

export function* evidence(l) {
  const actor=l.binding?.persona??"offline";
  // Restore/commit already checked the entries. Perception expires each link
  // at its original deadline, without decoding private text on every tick.
  for (const [key,{kind,target,born:since}] of Object.entries(l.lingering))
    if (kind==="wish" && lingering.TARGETS.has(target))
      yield {world:"hd0",actor,kind:"concern",key,target,since,until:since+lingering.WISH_SPAN};
  for (const {id,anchor:target,at:since} of l.retrospect?.memories??[])
    if (lingering.TARGETS.has(target))
      yield {world:"hd0",actor,kind:"experience",key:"r"+id,target,since,until:since+21600};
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
  if (q.visitor && q.visitor.at!=="room") {
    add("person","companion");
    if (typeof q.visitor.weather==="string") add("weather",q.visitor.weather);
  }
  for (const key of new Set((q.nearbyChanges??[]).map(x=>x.object))) add("object",key);
  if (!cues.length) return;
  const {recalled,graph}=recallAssociations({
    scope:l.associations.scope,now:Math.trunc(now),graph:l.associations,cues,
  });
  if (!recalled.length) return;
  q.memories=[...new Set(recalled.map(row=>row.motif))];
  for (const m of graph.links) if (recalled.some(x=>x.id===m.id)) m.seen=Math.trunc(now);
  return graph;
}
