import { isDeepStrictEqual } from "node:util";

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
const MAX_BYTES = 4096;
const code = (v: unknown): v is string => typeof v === "string" && /^[a-zA-Z0-9_.:-]{1,128}$/.test(v);
const name = (v: unknown): v is string => typeof v === "string" && /^[a-zA-Z][a-zA-Z0-9_.:-]{0,63}$/.test(v);
const stamp = (n: unknown): n is number => Number.isSafeInteger(n) && Number(n) > 0 && Number(n) < 253402214400000;
const scoped = (s: MemoryScope) => !!s && code(s.actor) && code(s.space) && code(s.source);

/** Construct a fresh allowlisted row. Do not propagate arbitrary object fields. */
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
  return fold(input, scope, now, false).events;
}

/** One grant, one turn. The journal yields final receipts newest outcome first.
 * Refitting never reopens it. A truncated slice counts only known omissions. */
export function prepareEpisodes(input: Iterable<unknown>, scope: MemoryScope, now: number) {
  const grant = Object.freeze({actor:scope.actor, space:scope.space, source:scope.source});
  const {events,truncated} = fold(input, grant, now, true);
  return Object.freeze({scope:grant, now, events, truncated,
    slice: (maxBytes: number) => project(events, {maxBytes:Math.min(maxBytes,MAX_BYTES)})});
}

// Even a delayed result cannot have started after its outcome. Count only
// strictly newer starts, at least " HHMM+" and the ASCII action per row.
function covered(rows: Iterable<EpisodeReceipt | null>, nextAt: number) {
  let room = MAX_BYTES - prefixBytes;
  for (const e of rows) {
    if (e && e.startedAt > nextAt) room -= 6 + e.action.length;
    if (room <= 0) return true;
  }
  return false;
}

function fold(input: Iterable<unknown>, scope: MemoryScope, now: number, newestFirst: boolean) {
  if (!stamp(now) || !scoped(scope)) throw Error("invalid memory boundary");
  const byId = new Map<string, EpisodeReceipt | null>();
  let truncated = false;
  for (const item of input) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const row = receipt(item, scope);
    if (!row || row.at <= now - CONTINUOUS_WINDOW_MS || row.at > now) continue;
    const prev = byId.get(row.id);
    if (prev === undefined) {
      // Check in small batches, not on every row of a long-running activity.
      if (newestFirst && (byId.size >= 2048 || (byId.size % 16 === 0 && covered(byId.values(),row.at)))) {
        truncated = true;
        break;
      }
      byId.set(row.id, row);
    } else if (prev && !isDeepStrictEqual(prev, row)) byId.set(row.id, null);
  }
  const events = Object.freeze([...byId.values()].filter((r): r is EpisodeReceipt => r !== null)
    .sort((a,b) => a.startedAt - b.startedAt || a.at - b.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)));
  return {events,truncated};
}

const symbol = {completed:"+", cancelled:"!", failed:"-"};
const legend = "过去的活动片段（本地起始日/世界，时分，+完成 !中断 -失败；仅「共」表示共同参与）。";
const boundary = "只说有据的部分。未记不等于没发生，自己做过不代表对方在场。";
const restraint = "先接住眼前的话。无关就不提，不借旧事证明亲近，不拿过去推定现在的喜好或约定。";
const bytes = (s: string) => Buffer.byteLength(s, "utf8");
const prefixBytes = bytes(legend + boundary + restraint + "\n");

/** Small enough to prepend to a turn. Prefer one chronological suffix to
 * fragments of unrelated days. Keep pending requests and live facts separate.
 */
export function continuousMemory(input: readonly EpisodeReceipt[], scope: MemoryScope, now: number,
                                 options: MemoryOptions = {}): MemorySlice {
  return project(receiptWindow(input, scope, now), options);
}

function project(all: readonly EpisodeReceipt[], options: MemoryOptions): MemorySlice {
  const limit = options.maxBytes ?? MAX_BYTES;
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
  let room = limit - prefixBytes, count = 0;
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
