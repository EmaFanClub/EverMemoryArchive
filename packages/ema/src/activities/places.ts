import { fetchHttpsPublicPinned, validatePublicHttpsFeedUrl } from "./net-guard.js";
import type { BrowseSurfFeedOptions } from "./surf-feeds.js";
import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { readPlaces, writePlaces } from "./shelf-store.js";
import type { EmaInput } from "#world/interfaces.js";
import { requireStringArray, type EmaPersonaActivityConfig as Pin } from "../config-types.js";
import type { RouteKey, EmaPersonaInterestConfig } from "./types.js";

// A place is neither an input channel nor a user identity. The capability to
// read it comes from an installed source, not from the spelling of a message.
type Op = "feed" | "remove" | "prefer" | "pause" | "restore" | "forget";
type Request = { op: Op; name: string; topic?: string };
const label = /^[\p{L}\p{N}][\p{L}\p{N}\x20_.-]{0,39}$/u;
const norm = (s: string) => s.normalize("NFKC").toLowerCase().replace(/\s+/g, "");
export function parsePlaceOptions(entry: Record<string, unknown>) {
  const raw = entry.place_guides,
    aliases = entry.place_aliases;
  const opts: Pick<Pin, "placeGuides" | "placeAliases" | "placeFeeds" | "placeAddress"> = {};
  const invalid = () => new Error("[EMA Config Panic] Invalid place_guides or place_aliases.");
  const id = (s: unknown): s is string =>
    typeof s === "string" &&
    s.length > 0 &&
    s.length <= 200 &&
    s.trim() === s &&
    !/[\p{Cc}\p{Cf}]/u.test(s);
  if (entry.place_feeds !== undefined) {
    if (typeof entry.place_feeds !== "boolean") throw invalid();
    opts.placeFeeds = entry.place_feeds;
  }
  if (entry.place_address !== undefined) {
    if (typeof entry.place_address !== "string" || !label.test(entry.place_address))
      throw invalid();
    opts.placeAddress = entry.place_address.normalize("NFKC");
  }
  if (raw !== undefined) {
    if (!Array.isArray(raw) || raw.length > 16) throw invalid();
    opts.placeGuides = raw.map((g) => {
      if (!g || !id(g.world) || !id(g.channel_id) || !id(g.sender_id)) throw invalid();
      return { world: g.world, channelId: g.channel_id, senderId: g.sender_id };
    });
  }
  if (aliases !== undefined) {
    if (!aliases || typeof aliases !== "object" || Array.isArray(aliases)) throw invalid();
    const used = new Set(["b站", "bilibili"]);
    opts.placeAliases = {};
    for (const [host, name] of Object.entries(aliases)) {
      if (
        !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host) ||
        typeof name !== "string" ||
        !label.test(name) ||
        name.includes(".") ||
        used.has(norm(name))
      )
        throw invalid();
      used.add(norm(name));
      opts.placeAliases[host] = name;
    }
  }
  return opts;
}
// Public reading subscriptions do not require an account or an installed social World.
export function parseReadingInterests(rawInt: Record<string, unknown>, personaId: string, sourcePath: string): EmaPersonaInterestConfig {
  const topics =
    rawInt.topics !== undefined
      ? requireStringArray(
          rawInt.topics,
          `activities.personas.${personaId}.interests.topics`,
          sourcePath,
        ).filter(Boolean)
      : [];
  if (
    rawInt.bilibili_enabled !== undefined &&
    typeof rawInt.bilibili_enabled !== "boolean"
  ) {
    throw new Error(
      `[EMA Config Panic] activities.personas.${personaId}.interests.bilibili_enabled must be boolean in ${sourcePath}`,
    );
  }
  if (
    rawInt.max_items_per_browse !== undefined &&
    (typeof rawInt.max_items_per_browse !== "number" ||
      !Number.isInteger(rawInt.max_items_per_browse) ||
      rawInt.max_items_per_browse < 1 ||
      rawInt.max_items_per_browse > 10)
  ) {
    throw new Error(
      `[EMA Config Panic] Invalid max_items_per_browse in ${sourcePath} (expected integer 1..10)`,
    );
  }
  let rssFeeds: string[] | undefined;
  if (rawInt.rss_feeds !== undefined) {
    const rawFeeds = requireStringArray(
      rawInt.rss_feeds,
      `activities.personas.${personaId}.interests.rss_feeds`,
      sourcePath,
    ).filter(Boolean);
    rssFeeds = rawFeeds.map((u) => validatePublicHttpsFeedUrl(u));
  }
  return {
    topics,
    ...(rawInt.bilibili_enabled !== undefined
      ? { bilibiliEnabled: rawInt.bilibili_enabled }
      : {}),
    ...(rssFeeds ? { rssFeeds } : {}),
    ...(typeof rawInt.max_items_per_browse === "number"
      ? { maxItemsPerBrowse: rawInt.max_items_per_browse }
      : {}),
  };
}

export type Provider = { key: string; label: string; options: BrowseSurfFeedOptions };
export function configuredSources(pin: Pin): Provider[] {
  if (!pin.publicShelf) return [];
  const out: Provider[] = [];
  if (pin.interests?.bilibiliEnabled)
    out.push({ key: "bili", label: "B站", options: { source: "bilibili_popular" } });
  for (const rssUrl of [...new Set(pin.interests?.rssFeeds)].slice(0, 5)) {
    const key = createHash("sha256").update(rssUrl).digest("hex").slice(0, 18);
    out.push({ key, label: new URL(rssUrl).hostname, options: { source: "rss", rssUrl } });
  }
  return out;
}
function resolve(map: Map<string, string>, raw: string) {
  const name = norm(raw);
  for (const [host, label] of map) {
    if (name === norm(host) || name === norm(label) || (host === "B站" && name === "bilibili"))
      return host;
  }
  return undefined;
}
function parse(s: string, address?: string): Request | "list" | undefined {
  if (s.length > 260 || /[\p{Cc}\p{Cf}]/u.test(s)) return;
  let line = s
    .trim()
    .normalize("NFKC")
    .replace(/[。!~]+$/, "")
    .trim();
  if (address && line.startsWith(address + ",")) line = line.slice(address.length + 1).trim();
  const add = line.match(/^(?:订阅公开源|\/feed)(?:\s*:\s*|\s+)(\S+)\s+(\S+)$/u);
  if (add && label.test(add[1])) return { op: "feed", name: add[1], topic: add[2] };
  const remove = line.match(/^(?:取消订阅|\/unfeed)(?:\s*:\s*|\s+)(\S+)$/u);
  if (remove && label.test(remove[1])) return { op: "remove", name: remove[1] };
  if (/^(?:能逛哪里|你能逛哪里|看看去处|\/places)\??$/.test(line)) return "list";
  const match = line.match(
    /^(推荐你去逛|推荐去逛|去逛|先别逛|别再逛|恢复|取消推荐|\/visit|\/pause|\/resume|\/forget)(?:\s*:\s*|\s+)(.+)$/iu,
  );
  const casual = line.match(
    /^(?:你)?(?:以后)?(?:多去|可以去|推荐你去|去)\s*([^?。!,]+?)\s*(?:逛逛|看看|逛一逛)(?:吧|呀|啦)?$/u,
  );
  const stop = line.match(/^(?:你)?(?:以后)?(?:先别逛|别再逛)\s*([^?。!,:]+?)了(?:吧)?$/u);
  if (!match && !casual && !stop) return;
  const op: Op =
    stop || /^(?:先别逛|别再逛|\/pause)$/i.test(match?.[1] ?? "")
      ? "pause"
      : /^(?:恢复|\/resume)$/i.test(match?.[1] ?? "")
        ? "restore"
        : /^(?:取消推荐|\/forget)$/i.test(match?.[1] ?? "")
          ? "forget"
          : "prefer";
  const parts = (match?.[2] ?? casual?.[1] ?? stop![1]).split("/").map((s) => s.trim());
  const [name, topic] = parts;
  if (
    parts.length > 2 ||
    !label.test(name) ||
    (parts.length === 2 && (op !== "prefer" || !label.test(topic)))
  )
    return;
  return { op, name, ...(topic ? { topic } : {}) };
}
type Row = { k: string; name: string; state: string; topic: string; updated: number };
export const readingRoute = (pin: RouteKey) =>
  createHash("sha256")
    .update(JSON.stringify([pin.world, pin.channelId, pin.scope]))
    .digest("hex");
function entries(db: DatabaseSync, pin: Pin): Row[] {
  return db
    .prepare(
      "SELECT k,name,state,topic,updated FROM directions WHERE scope=? ORDER BY updated DESC LIMIT 64",
    )
    .all(readingRoute(pin)) as Row[];
}
function rows(dir: string, pin: Pin) {
  return pin.publicShelf ? readPlaces(dir, db => entries(db, pin)) ?? [] : [];
}

// Only an explicit opt-in subscription can add a URL. Ordinary messages, names,
// topics, saved links and article contents are never interpreted as addresses.
function publicFeed(raw: string) {
  try {
    if (!/^https:\/\/[a-z0-9.-]+\/[a-z0-9._/-]+$/i.test(raw) || raw.length > 180) return;
    const url = new URL(validatePublicHttpsFeedUrl(raw));
    if (
      !/\.[a-z]{2,}$/i.test(url.hostname) ||
      /(^|\.)(t\.me|telegram\.me|telegram\.org)$/i.test(url.hostname)
    )
      return;
    if (!/(?:^|[./_-])(?:rss2?|atom|feed)(?:[./_-]|$)|\.xml$/i.test(url.pathname)) return;
    return url;
  } catch {
    return;
  }
}
function catalog(pin: Pin, all: Row[]) {
  const providers = configuredSources(pin);
  const labels = new Map<string, string>();
  for (const provider of providers)
    labels.set(provider.label, pin.placeAliases?.[provider.label] ?? provider.label);
  if (pin.publicShelf && pin.placeFeeds)
    for (const entry of all.filter((r) => r.state === "feed").slice(0, 5)) {
      const u = publicFeed(entry.topic);
      if (!u || !label.test(entry.name) || labels.has(u.hostname) || resolve(labels, entry.name))
        continue;
      labels.set(u.hostname, entry.name);
      const key = createHash("sha256").update(u.href).digest("hex").slice(0, 18);
      providers.push({
        key,
        label: u.hostname,
        options: {
          source: "rss",
          rssUrl: u.href,
          fetchTextImpl: (_url, headers, signal) =>
            fetchHttpsPublicPinned(u.href, { signal, headers, timeoutMs: 5500, maxBytes: 512 * 1024 }),
        },
      });
    }
  return { providers, labels };
}
function change(dir: string, pin: Pin, request: Request, at: number) {
  if (request.op === "feed" || request.op === "remove") {
    if (!pin.placeFeeds) return "此处未开放订阅变更。";
    if (request.op === "feed" && !publicFeed(request.topic ?? ""))
      return "未添加。请使用无查询参数的公开 HTTPS RSS 或 Atom 地址。";
  }
  return writePlaces(dir, db => {
    const target = readingRoute(pin),
      all = entries(db, pin);
    const { labels } = catalog(pin, all),
      key = resolve(labels, request.name);
    const name = key ?? request.name;
    const put = (k: string, n: string, state: string, detail: string) => {
      db.prepare(
        "INSERT OR REPLACE INTO directions(scope,k,name,state,topic,updated) VALUES(?,?,?,?,?,?)",
      ).run(target, k, n, state, detail, at);
    };
    if (request.op === "feed") {
      const url = publicFeed(request.topic ?? "");
      if (!url) return "未添加。";
      if (request.name.includes(".") || key || labels.has(url.hostname))
        return "来源或名称已占用，未覆盖。";
      if (all.filter((r) => r.state === "feed").length >= 5 || all.length >= 64)
        return "订阅已满，未添加。";
      put("feed:" + url.hostname, name, "feed", url.href);
      return "已登记公开源。本次没有访问，尚未验证是否可读。";
    }
    if (request.op === "remove") {
      const found = all.find((r) => r.state === "feed" && r.k === "feed:" + key);
      if (!key || !found || found.updated > at) return "没有可以取消的自订来源。";
      db.prepare("DELETE FROM directions WHERE scope=? AND (k=? OR name=?)").run(
        target,
        found.k,
        key,
      );
      return "已取消自订来源，书架不再显示它的缓存。";
    }
    const mode = request.op === "pause" || request.op === "restore" ? "pause" : "prefer";
    const old = all.find(
      (r) =>
        r.state === mode &&
        (norm(r.name) === norm(name) || (key && resolve(labels, r.name) === key)),
    );
    if (old && old.updated > at) return "较新的偏好已存在，忽略旧事件。";
    if (request.op === "restore" || request.op === "forget") {
      if (!old) return "没有对应的要求需要撤回。";
      db.prepare("DELETE FROM directions WHERE scope=? AND k=?").run(target, old.k);
      return "已撤回这条浏览偏好。";
    }
    if (!key && mode === "pause") return "这个地方没有接入，无需暂停。";
    if (!old && all.length >= 64) return "去处记录已满，未修改。";
    put(old?.k ?? mode + ":" + norm(name), name, mode, request.topic ?? "");
    if (!key) return "只记为想去的地方，尚无这个来源，不能声称已接入或看过。";
    if (mode === "pause") return "已暂停在书架上显示该来源。";
    if (all.some((r) => r.state === "pause" && resolve(labels, r.name) === key))
      return "已记下推荐；该来源仍暂停，暂不在书架显示。";
    return "已记下推荐。这次只更新了偏好，没有打开内容。";
  });
}

export function placePlan(dir: string, pin: Pin) {
  const all = rows(dir, pin);
  const { providers, labels } = catalog(pin, all);
  const preferred: { source: string; topic: string }[] = [],
    paused: string[] = [],
    wanted: string[] = [];
  for (const r of all) {
    if (r.state === "feed") continue;
    const source = resolve(labels, r.name);
    if (!source) {
      if (r.state === "prefer") wanted.push(r.name);
      continue;
    }
    if (r.state === "prefer") preferred.push({ source, topic: r.topic });
    if (r.state === "pause") paused.push(source);
  }
  return {
    providers: providers.filter((p) => !paused.includes(p.label)),
    status: { configured: Object.fromEntries(labels), preferred, paused, wanted },
  };
}
export function placeStatus(dir: string, pin: Pin) {
  return placePlan(dir, pin).status;
}

/** Accept explicit suggestions only from operator-bound world / channel / sender
 * triples. No raw chat, history or sender is stored. Feed addresses require separate opt-in. */
export function receivePlaceGuidance(
  dir: string,
  pin: Pin,
  events: ReadonlyArray<EmaInput>,
): string[] {
  if (!pin.publicShelf || !pin.placeGuides?.length) return [];
  const out: string[] = [];
  for (const ev of events) {
    if (
      !pin.placeGuides.some(
        (g) => g.world === ev.world && g.channelId === ev.partId && g.senderId === ev.sender.id,
      )
    )
      continue;
    if (ev.replyTo || ev.attachments?.length || !Number.isSafeInteger(ev.timestamp)) continue;
    const req = parse(ev.content, pin.placeAddress);
    if (!req) continue;
    if (req === "list") {
      const status = placeStatus(dir, pin);
      out.push(
        "仅列出已配置的来源和状态，不代表实际读过：" +
          JSON.stringify({
            configured: status.configured,
            paused: status.paused,
            preferred: status.preferred.map((p) => p.source),
          }),
      );
    } else out.push(change(dir, pin, req, ev.timestamp));
  }
  return out;
}
