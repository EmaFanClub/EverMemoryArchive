/**
 * @prism-shadow/ema - Social Media Channel & Node Primitives
 *
 * Implements core primitives defined in RFC-0002 (Social Media Channel Architecture):
 * - EmaNode: Entities inhabiting external social worlds (person, bot, organization)
 * - EmaChannel: Interaction / publication channels extended per World
 * - EmaChannelItem: Cached items inside channels with relative temporal grounding
 * - EmaActionDoc: Hierarchical action documentation schema
 * - Read-through caching helpers & agent-adapted relative timestamps
 */

import { createHash } from "node:crypto";
import type { EmaGlobalConfig } from "./config-types.js";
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
  // QQ observer records can pair an obs:<id> key with the bare ID as a fallback name.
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

/** The official and observer IDs must identify one peer on one pinned route. */
export function contactFor(world: string, channel: string, persona: string, config?: EmaGlobalConfig): SharedRoute | undefined {
  const pin = config?.activities?.personas?.[persona];
  if (world !== "qqbot" || !pin || pin.world !== world || pin.channelId !== channel ||
      pin.allowRouteDrift !== false || config?.world?.bindings?.[world] !== persona) return;
  const q = config.world.qqbot, groups = q?.observerGroups, links = q?.observerGroupMap;
  if (!q?.appId || q.defaultPersona !== persona || !channel.startsWith("qqbot:group:") ||
      !Array.isArray(groups) || groups.length !== 1 || !groups[0] || !links || Object.keys(links).length !== 1 ||
      String(links[channel] ?? links[channel.slice("qqbot:group:".length)]) !== String(groups[0])) return;
  const people = Object.entries(q.observerUserMap ?? {}).filter(([, id]) => String(id) !== String(q.observerBotUserId));
  if (people.length !== 1) return;
  const [official, observer] = people[0]!;
  if (!official || !observer || official.startsWith("obs:") || official.startsWith("bot:")) return;
  return { world, channel, account: JSON.stringify([String(q.appId), String(groups[0])]), people: [official, "obs:" + observer] };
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

/**
 * Guard that verifies the calling agent's identity is present in the environment.
 * Refuses dispatch without PENGUIN_AGENT_ID.
 */
export function assertAgentIdentity(env: Record<string, string | undefined> = process.env): string {
  const agentId = env.PENGUIN_AGENT_ID?.trim();
  if (!agentId) {
    throw new Error(
      "refusing to dispatch without an agent identity; channel send would run as the server owner",
    );
  }
  return agentId;
}

/**
 * Temporal context anchoring relative calculations for LLM agents.
 */
export interface EmaTemporalContext {
  /** ISO-8601 / RFC-3339 reference time */
  readonly time: string;
  /** Millisecond epoch timestamp */
  readonly timestampMs: number;
  /** Optional active timezone name */
  readonly timezone?: string;
}

export type EmaRelativeTimeString = string;

/**
 * Formats relative time adapted for LLM agent cognitive grounding:
 * "<N> <unit> ago (<S> seconds ago)" or "just now (0 seconds ago)"
 */
export function formatAgentRelativeTime(
  targetMs: number,
  referenceMs: number = Date.now(),
): EmaRelativeTimeString {
  const deltaSec = Math.max(0, Math.floor((referenceMs - targetMs) / 1000));
  if (deltaSec < 60) {
    return `just now (${deltaSec} seconds ago)`;
  }
  const minutes = Math.floor(deltaSec / 60);
  if (minutes < 60) {
    return `${minutes} minute${minutes > 1 ? "s" : ""} ago (${deltaSec} seconds ago)`;
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    return `${hours} hour${hours > 1 ? "s" : ""} ago (${deltaSec} seconds ago)`;
  }
  const days = Math.floor(hours / 24);
  return `${days} day${days > 1 ? "s" : ""} ago (${deltaSec} seconds ago)`;
}

/**
 * Wraps items in an anchored temporal envelope.
 */
export interface EmaTemporalEnvelope<T> {
  readonly context: EmaTemporalContext;
  readonly items: T[];
}

export function createTemporalEnvelope<T>(
  items: T[],
  referenceMs: number = Date.now(),
  timezone?: string,
): EmaTemporalEnvelope<T> {
  return {
    context: {
      time: new Date(referenceMs).toISOString(),
      timestampMs: referenceMs,
      timezone,
    },
    items,
  };
}

/**
 * Node: An entity or actor inhabiting a social media world.
 */
export interface EmaNode {
  readonly id: string;
  readonly world: string;
  /** Node category */
  readonly node_kind: "person" | "bot" | "organization" | string;
  readonly name: string;
  readonly handle?: string;
  readonly avatarUrl?: string;
  /** Channel IDs associated with or owned by this node */
  readonly channelIds?: string[];
  readonly metadata?: Record<string, unknown>;
}

/**
 * Common Channel Interface: Base contract implemented by all Worlds.
 * Each world extends channel_kind for platform-specific loci.
 */
export interface EmaChannel {
  readonly id: string;
  readonly world: string;
  /** Specific channel kind defined by each world (e.g. "space", "dynamic", "video", "live_room", "forum") */
  readonly channel_kind: string;
  /** Owning node ID if applicable */
  readonly ownerNodeId?: string;
  readonly name: string;
  readonly description?: string;
  /** IDs of linked or interconnected channels */
  readonly linkedChannelIds?: string[];
  readonly metadata?: Record<string, unknown>;
}

/**
 * Common item inside a Channel (e.g. post, dynamic, video, comment).
 */
export interface EmaChannelItem {
  readonly id: string;
  readonly channelId: string;
  readonly authorNodeId: string;
  readonly name?: string;
  readonly content: string;
  readonly createdAtIso: string;
  readonly createdAt: EmaRelativeTimeString;
  readonly fetchedAtMs: number;
  readonly fetchedAt: EmaRelativeTimeString;
  readonly parentItemId?: string;
  readonly url?: string;
  readonly metadata?: Record<string, unknown>;
}

export interface EmaActionParameterDoc {
  readonly type: "string" | "number" | "boolean" | "object" | "array";
  readonly required: boolean;
  readonly description: string;
  readonly default?: unknown;
}

/**
 * Self-documenting action metadata schema.
 */
export interface EmaActionDoc {
  /** Hierarchical dot-separated action name: e.g. "comment.like", "post.publish" */
  readonly name: string;
  readonly description: string;
  readonly parameters: Record<string, EmaActionParameterDoc>;
  readonly rateLimit?: string;
  readonly example?: Record<string, unknown>;
}
