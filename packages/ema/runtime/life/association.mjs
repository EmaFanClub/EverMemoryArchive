// The attention policy sees scoped, opaque references only. No words from
// the reader, memories, observer or wish are used to invent an association.
import { evaluateWorldAttention } from "../../src/cognition/world-attention.ts";
import { lingeringCommand } from "../../src/cognition/lingering.ts";
import { ACTOR } from "./identity.mjs";
import { lingering } from "./reading.mjs";
import { reflection } from "./memory.mjs";

export const TARGETS = Object.freeze(lingeringCommand({op:"catalog"}).targets);
const scope = {world:"hd0", actor:ACTOR};
const results = new Map(Object.entries({
  brew:"tea", drink:"tea", refill:"tea", tea:"tea", cook:"dishes", meal:"dishes",
  clear:"dishes", lamp:"lamp", curtain:"curtain", climate:"cooler", collect:"rack", laundry:"rack",
}));

// Anchor a completed action to its result, not the tool that produced it.
export function effect(action) {
  if (typeof action !== "string") return null;
  const verb = action.split("_",1)[0];
  const target = "plant." + action.slice(verb.length+1);
  if (["water","wipe","check"].includes(verb) && TARGETS.includes(target)) return target;
  return results.get(verb) ?? null;
}

function reference(kind, key, target, since, span) {
  return {...scope, kind, key, target, since, until:since+span};
}

function* evidence(l, now) {
  for (const [key,v] of Object.entries(lingering.live(l.lingering,now))) {
    if (v.kind === "wish" && TARGETS.includes(v.target))
      yield reference("concern",key,v.target,v.born,lingering.WISH_SPAN);
  }
  for (const m of reflection.clean(l.retrospect,now).memories) {
    if (TARGETS.includes(m.anchor)) yield reference("experience","r"+m.id,m.anchor,m.at,21600);
  }
}

// Only the transition consuming this specific handoff can supply its ticket.
export function take(prior, current, {fixture,field,before,after}) {
  const ticket = prior.handoffs?.[fixture];
  if (!ticket || Object.hasOwn(current.handoffs ?? {},fixture)) return null;
  if (!(field === "otherCupMl" && after < before || field === "guestPlate" && before === 1 && after === 2)) return null;
  const instance = "g" + ticket.rev;
  return {...reference("delivery",instance,fixture,ticket.at,7200), instance};
}

export function match(l, rows, tickets, now) {
  if (!rows.length) return [];
  const targets = new Set(rows.map(x => x.object));
  const observed = Array.from(targets, target => tickets.has(target)
    ? {target, instance:tickets.get(target).instance} : {target});
  const spent = l.attended.filter(x => x.until > now).map(x => x.key);
  const refs = [...tickets.values(), ...evidence(l,now)].filter(x => targets.has(x.target));
  if (!refs.length) return [];
  const { links } = evaluateWorldAttention({...scope, now, observed, evidence:refs, changes:1, spent});
  return refs.filter(x => links.some(v => v.key === x.key && v.target === x.target && v.kind === x.kind));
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
