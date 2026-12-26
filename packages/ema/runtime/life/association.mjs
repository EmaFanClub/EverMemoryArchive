// The attention policy sees scoped, opaque references only. No words from
// the reader, memories, observer or wish are used to invent an association.
import { lingeringCommand } from "../../src/cognition/lingering.ts";
import { ACTOR } from "./identity.mjs";
import { lingering } from "./reading-awareness.mjs";
import { reflection } from "./memory.mjs";

export const TARGETS = Object.freeze(lingeringCommand({op:"catalog"}).targets);
const scope = l => ({world:"hd0",actor:l?.binding?.persona??ACTOR});
export { effect } from "../../src/worlds/resident.ts";

function reference(l, kind, key, target, since, span) {
  return {...scope(l), kind, key, target, since, until:since+span};
}

function* evidence(l, now) {
  for (const [key,v] of Object.entries(lingering.live(l.lingering,now))) {
    if (v.kind === "wish" && TARGETS.includes(v.target))
      yield reference(l,"concern",key,v.target,v.born,lingering.WISH_SPAN);
  }
  for (const m of reflection.clean(l.retrospect,now).memories) {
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
      q.onMind[key] = lingering.present(l.lingering[key],now);
  }
}
