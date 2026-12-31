import { createHash } from "node:crypto";
import type { ActorBinding } from "./cognition/actor-turn.js";
import { constants, lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { withSnapshot } from "./cognition/history-window.js";

export function normalizeFriendlySpeakerName(name: string | undefined, fallback: string) {
  const trimmed = typeof name === "string" ? name.trim() : "";
  return !trimmed || /^(?:obs:|[0-9a-f]{24,}$)/i.test(trimmed) ? fallback : trimmed;
}

/** A route-local display label, never proof of identity or authority. */
export function worldSpeaker(world: string, channel: string, senderId: string | undefined, senderName: string | undefined) {
  const name = normalizeFriendlySpeakerName(senderName, "");
  // Observer records can pair an obs:<id> key with the bare ID as a fallback name.
  if (name && name !== senderId && senderId !== "obs:" + name) return name;
  if (!senderId) return "对方";
  const key = JSON.stringify([world, channel, senderId]);
  return "访客·" + createHash("sha256").update(key).digest("hex").slice(0, 8);
}

export type SharedRoute = {world:string; channel:string; account:string; people:readonly string[]};
export function sharedRoute(p: SharedRoute) {
  if (!p || typeof p.world !== "string" || !/^[a-zA-Z][a-zA-Z0-9._-]{0,39}$/.test(p.world) ||
      !Array.isArray(p.people) || !p.people.length ||
      [p.channel,p.account,...p.people].some(id => typeof id !== "string" || !id.trim())) return "";
  return createHash("sha256").update(JSON.stringify([p.world,p.channel,p.account,[...p.people].sort()])).digest("hex");
}

/** Verify a mounted route, or an existing digest from an older caller. */
export function contactGrant(b: ActorBinding, g: Record<string, unknown>, target: SharedRoute | string, at: number) {
  const route = typeof target === "string" ? target : sharedRoute(target);
  const since = g?.since;
  if (!/^[a-f0-9]{64}$/.test(route) || !Number.isSafeInteger(at) ||
      g?.v !== 1 || g.key !== b.key || g.actor !== b.persona || g.space !== b.space ||
      g.source !== b.source || g.project !== b.project || g.route !== route ||
      typeof since !== "number" || !Number.isSafeInteger(since) || since <= 0 || since > at) return;
  return { route, since };
}

// One private read for the current turn. Only local recall lacks a live peer.
// The commit path always takes a fresh reading, even in the same millisecond.
const verified = Symbol();
export type ContactAccess = {
  [verified]: ActorBinding; at:number; route:string; since:number; offset:unknown; activities:unknown;
};
export function sharedAccess(b:ActorBinding, target:SharedRoute|null, at=Date.now(), seen?:ContactAccess): ContactAccess|undefined {
  if (seen?.[verified] === b && seen.at === at && target && seen.route === sharedRoute(target)) return seen;
  const file = join(b.privateDir, "shared-access.json");
  if (!constants.O_NOFOLLOW && !lstatSync(file).isFile()) throw Error("untrusted");
  const g = withSnapshot(file, true, (fd,size) =>
    size <= 8192 ? JSON.parse(readFileSync(fd, "utf8")) : undefined);
  if (!g) throw Error("untrusted");
  const match = contactGrant(b, g, target === null ? g.route : target, at);
  return match && Object.freeze({ [verified]: b, at, ...match, offset:g.offset, activities:Object.freeze(g.activities) });
}

export type ContactInput = {id:string; at:number; sender:string; content:string};
export function contactInputs(route:SharedRoute|null, grant:ContactAccess, inputs:readonly ContactInput[]) {
  return inputs.length <= 10 && inputs.every(m =>
    Number.isSafeInteger(m.at) && m.at >= grant.since && m.at <= grant.at + 1000 && grant.at - m.at <= 15*60000 &&
    typeof m.id === "string" && m.id && m.content?.trim() &&
    (route ? route.people.includes(m.sender) : m.sender === "player"));
}
