import { existsSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";

// Reuse an existing grant-bound file in place. New archives have one neutral feed.
export function episodePath(directory: string) {
  const old = join(directory, "continuous-life.json");
  return existsSync(old) ? old : join(directory, "episodes.json");
}

/**
 * The unranked reference arm. Every timestamp is Unix ms; at is when the
 * outcome became knowable, NOT a predicted end. Scope comes from a grant,
 * never from an utterance. Worlds translate receipts, not plans, into facts.
 */
export type MemoryScope = Readonly<{ actor: string; space: string; source: string }>;
export type EpisodeReceipt = MemoryScope & Readonly<{
  /** Unique inside this grant, including across World adapters. */
  id: string;
  world: string;
  startedAt: number;
  at: number;
  action: string;
  outcome: "completed" | "cancelled" | "failed";
  participant: "self" | "together";
}>;
export interface MemoryMechanism {
  id: string;
  /** Optional filters can only remove evidence. No prompt writing or reordering. */
  select(events: readonly EpisodeReceipt[]): readonly string[];
}
export type MemoryOptions = {
  maxBytes?: number;
  mechanisms?: readonly MemoryMechanism[];
  /** Drop optional stages by name. Policy, chronology and bounds cannot be dropped. */
  remove?: readonly string[];
  /** For deterministic replay; live callers use the host's civil time. */
  utcOffsetMinutes?: number;
};
export interface MemorySlice {
  text: string;
  events: readonly EpisodeReceipt[];
  bytes: number;
  omitted: number;
  filtered: number;
  overBudget: number;
  active: readonly string[];
}
export const CONTINUOUS_WINDOW_MS = 72 * 60 * 60 * 1000;
const code = (v: unknown): v is string => typeof v === "string" && /^[a-zA-Z0-9_.:-]{1,128}$/.test(v);
const name = (v: unknown): v is string => typeof v === "string" && /^[a-zA-Z][a-zA-Z0-9_.:-]{0,63}$/.test(v);
const stamp = (n: unknown): n is number => Number.isSafeInteger(n) && Number(n) > 0 && Number(n) < 253402214400000;
const scoped = (s: MemoryScope) => !!s && code(s.actor) && code(s.space) && code(s.source);

/** Construct a fresh allowlisted row. Do not propagate arbitrary object fields. */
export function episodeReceipt(raw: unknown, scope: MemoryScope): EpisodeReceipt | undefined {
  return scoped(scope) && raw && typeof raw === "object" ? receipt(raw, scope) : undefined;
}

function receipt(raw: object, scope: MemoryScope): EpisodeReceipt | undefined {
  const {actor, space, source, id, world, action, at, startedAt, participant, outcome} =
    raw as Partial<EpisodeReceipt>;
  if (actor !== scope.actor || space !== scope.space || source !== scope.source ||
      !code(id) || !name(world) || !name(action) || !stamp(at) || !stamp(startedAt) || startedAt > at ||
      (participant !== "self" && participant !== "together") ||
      (outcome !== "completed" && outcome !== "cancelled" && outcome !== "failed")) return;
  return Object.freeze({actor, space, source, id, world, action, at, startedAt, participant, outcome});
}

/** Fold an append-only receipt stream, independent of the presentation budget.
 * Re-deliveries are idempotent. Quarantine conflicting terminal receipts rather
 * than treating the latest packet as the truth. Check time BEFORE deduplication.
 */
export function receiptWindow(input: readonly unknown[], scope: MemoryScope, now: number) {
  if (!stamp(now) || !scoped(scope)) throw Error("invalid memory boundary");
  return fold(input, scope, now);
}

function fold(input: readonly unknown[], scope: MemoryScope, now: number, asOf?: number) {
  const byId = new Map<string, EpisodeReceipt | null>();
  for (const item of input) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const row = receipt(asOf === undefined ? item : {...scope, ...item}, scope);
    if (!row || row.at <= now - CONTINUOUS_WINDOW_MS || row.at > (asOf ?? now)) continue;
    const prev = byId.get(row.id);
    if (prev === undefined) byId.set(row.id, row);
    else if (prev && !isDeepStrictEqual(prev, row)) byId.set(row.id, null);
  }
  return Object.freeze([...byId.values()].filter((r): r is EpisodeReceipt => r !== null)
    .sort((a,b) => a.startedAt - b.startedAt || a.at - b.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)));
}

const symbol = {completed:"+", cancelled:"!", failed:"-"};
const legend = "过去的活动片段（本地起始日/世界，时分，+完成 !中断 -失败；仅「共」表示共同参与）。";
const boundary = "只说有据的部分。未记不等于没发生，自己做过不代表对方在场。";
const restraint = "先接住眼前的话。无关就不提，不借旧事证明亲近，不拿过去推定现在的喜好或约定。";
const bytes = (s: string) => Buffer.byteLength(s, "utf8");

/** Small enough to prepend to a turn. Prefer one chronological suffix to
 * fragments of unrelated days. Keep pending requests and live facts separate.
 */
export function continuousMemory(input: readonly EpisodeReceipt[], scope: MemoryScope, now: number,
                                 options: MemoryOptions = {}): MemorySlice {
  return project(receiptWindow(input, scope, now), options);
}

function project(all: readonly EpisodeReceipt[], options: MemoryOptions): MemorySlice {
  const limit = options.maxBytes ?? 4096;
  const offset = options.utcOffsetMinutes;
  if (!Number.isSafeInteger(limit) || limit < 0 ||
      (offset !== undefined && (!Number.isInteger(offset) || Math.abs(offset) > 840)))
    throw Error("invalid memory budget or offset");
  const mechanisms = options.mechanisms ?? [];
  const ids = new Set(mechanisms.map(m => m.id));
  if (ids.size !== mechanisms.length || [...ids].some(k => !name(k) || k === "restraint") ||
      options.remove?.some(k => k !== "restraint" && !ids.has(k))) throw Error("invalid memory mechanism");
  const active: string[] = [];
  let selected = all;
  for (const m of mechanisms) {
    if (options.remove?.includes(m.id)) continue;
    const keep = new Set(m.select(selected));
    selected = Object.freeze(selected.filter(e => keep.has(e.id)));
    active.push(m.id);
  }
  const guard = !options.remove?.includes("restraint");
  if (guard) active.push("restraint");
  const prefix = legend + boundary + (guard ? restraint : "") + "\n";
  // Matched pairs must see the same evidence even at a byte boundary.
  let room = limit - bytes(legend + boundary + restraint + "\n"), count = 0;
  const parts: string[] = [];
  let heading = "";
  for (let i = selected.length - 1; i >= 0; i--) {
    const e = selected[i]!;
    const local = offset ?? -new Date(e.startedAt).getTimezoneOffset();
    const iso = new Date(e.startedAt + local * 60000).toISOString();
    const label = iso.slice(0,10) + "/" + e.world;
    const item = " " + iso.slice(11,16).replace(":","") + symbol[e.outcome] +
      (e.participant === "together" ? "共" : "") + e.action;
    const used = bytes(item) + (label === heading ? 0 : bytes(label) + (heading ? 1 : 0));
    if (used > room) break;
    if (heading && heading !== label) parts.push("\n" + heading);
    heading = label;
    parts.push(item);
    room -= used;
    count++;
  }
  const text = count ? prefix + heading + parts.reverse().join("") : "";
  return {text, events:Object.freeze(selected.slice(selected.length - count)), bytes:bytes(text),
    omitted:all.length-count, filtered:all.length-selected.length, overBudget:selected.length-count,
    active:Object.freeze(active)};
}

/** The host binds a feed to one installed actor + private space. The wire
 * envelope is the only authority: individual rows may not change its grant.
 * asOf checks availability; elapsed time is always measured against now.
 */
export function readEpisodeFeed(raw: unknown, scope: MemoryScope, now: number) {
  if (!raw || typeof raw !== "object" || !scoped(scope) || !stamp(now)) return;
  const feed = raw as Record<string,unknown>;
  if (feed.v !== 1 || feed.source !== scope.source || feed.actor !== scope.actor ||
      feed.space !== scope.space || !stamp(feed.asOf) || feed.asOf > now ||
      !Array.isArray(feed.events) || feed.events.length > 2048 ||
      typeof feed.truncated !== "boolean") return;
  // Freeze the grant and fold once; fitting the same turn to another byte budget
  // must not re-read the feed or re-authorize a mutated caller object.
  const grant = Object.freeze({actor:scope.actor, space:scope.space, source:scope.source});
  const events = fold(feed.events, grant, now, feed.asOf);
  return Object.freeze({scope:grant, events, truncated:feed.truncated,
    slice: (maxBytes: number) => project(events, {maxBytes})});
}
