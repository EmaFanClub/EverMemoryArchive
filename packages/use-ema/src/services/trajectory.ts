import fs from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { ActorStore } from "@prism-shadow/EverMemoryArchive";
import { readingRoute } from "./reading.js";
import {
  decodeAttempts,
  trailRoute,
  trailWake,
  type Attempt,
  type TurnKind,
} from "./trajectory-store.js";

type Pin = { world: string; channelId: string; scope: string };
type Metric = "explore" | "initiative" | "memory" | "together";
type Counts = Record<Metric, number>;
type EventKind =
  TurnKind | "dialogue" | "archive" | "page" | "browse" | "inspect" | "watch" | "listen" | "other";
type Status =
  | "posted"
  | "quiet"
  | "failed"
  | "pending"
  | "cancelled"
  | "superseded"
  | "expired"
  | "fired"
  | "recorded";
export type TrailEvent = {
  at: number;
  kind: EventKind;
  result: Status;
  planned?: number;
  due?: number;
  later?: number;
  receipt?: boolean;
  previous?: number;
  fromPage?: number;
  via?: "byline" | "section" | "revisit";
  actions?: Attempt[];
  started?: number;
  received?: number;
  posted?: number;
  shown?: number;
  reaction?: boolean;
  count?: number;
};
function numberOf(value: unknown) {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : 0;
}
const kinds: TurnKind[] = ["chat", "idle", "defer", "commitment", "thought", "self_activity"];
const kind = (v: unknown): EventKind => kinds.find((x) => x === v) ?? "other";
function dateStart(at: number, offset = 0) {
  const d = new Date(at);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + offset);
  return d.getTime();
}
type Row = Record<string, unknown>;
function sql(db: DatabaseSync, statement: string, ...values: (string | number)[]): Row[] {
  return db.prepare(statement).all(...values);
}
const valid = (at: number, now: number) => at > 0 && at <= now;

// Date bins are consecutive seven-day windows, not calendar week numbers.
// Unknown coverage stays unknown. The oldest retained observation only establishes
// a lower bound: a missing point is not evidence that nothing happened.
export function getTrajectory(
  dir: string,
  id: string,
  pin: Pin | undefined,
  span: number,
  now = Date.now(),
) {
  const n = [4, 8, 12].includes(span) ? span : 4;
  const weeks = Array.from({ length: n }, (_, i) => ({
    from: dateStart(now, 1 - 7 * (n - i)),
    to: Math.min(now, dateStart(now, 1 - 7 * (n - 1 - i)) - 1),
    totals: { explore: 0, initiative: 0, memory: 0, together: 0 } as Counts,
    days: Array.from({ length: 7 }, (_, j) => ({
      at: dateStart(now, 1 - 7 * (n - i) + j),
      explore: 0,
      initiative: 0,
      memory: 0,
      together: 0,
    })),
    page: 0,
    related: 0,
    browse: 0,
    inspect: 0,
    watch: 0,
    listen: 0,
    returned: 0,
    changed: 0,
    withInbound: 0,
    inboundDays: 0,
    actorDays: 0,
    omitted: 0,
  }));
  const first: Counts = { explore: 0, initiative: 0, memory: 0, together: 0 };
  const from = weeks[0].from;
  const bottom = (key: Metric, at: number) => {
    if (valid(at, now) && (!first[key] || at < first[key])) first[key] = at;
  };
  const week = (at: number) => weeks.find((w) => w.from <= at && at <= w.to);
  const increment = (w: (typeof weeks)[number], key: Metric, at: number) => {
    w.totals[key]++;
    const day = w.days.find((d) => d.at === dateStart(at));
    if (day) day[key]++;
  };
  const events: TrailEvent[] = [];
  const warnings: string[] = [];
  const statuses = new Map<string, TrailEvent>();

  function dbRead(name: string, f: (db: DatabaseSync) => void) {
    const file = join(dir, name + ".sqlite");
    if (!fs.existsSync(file)) return;
    let db: DatabaseSync | undefined;
    try {
      if (!fs.lstatSync(file).isFile()) throw new Error();
      db = new DatabaseSync(file, { readOnly: true });
      db.exec("BEGIN");
      f(db);
      db.exec("COMMIT");
    } catch {
      warnings.push(name);
    } finally {
      db?.close();
    }
  }
  // Derive conversation days only from route-local role/time metadata. Never
  // return a sender, conversation, URL, title, free text, tool input or prompt.
  // Unlabelled history predates the split. Include it with Studio, never
  // attribute it to WebUI or pair its posts with arrivals from another source.
  const sources = pin
    ? [pin]
    : [
        { world: "studio", channelId: "studio:chat" },
        { world: "webui", channelId: "webui:chat" },
      ];
  const talk = new Map<number, number[]>();
  const proactive = sources.map((): TrailEvent[] => []);
  const activity = (source: number, at: number, user: boolean) => {
    if (!valid(at, now)) return;
    bottom("together", at);
    if (at < from) return;
    const day = dateStart(at);
    const flags = talk.get(day) ?? [];
    flags[source] = (flags[source] ?? 0) | (user ? 1 : 2);
    talk.set(day, flags);
  };
  if (pin) {
    const route = [pin.world, pin.channelId, pin.scope];
    dbRead("activities", (db) => {
      const where = "world=? AND channel_id=? AND scope=?";
      const early = sql(
        db,
        "SELECT min(sent_at_ms) t FROM proactive_deliveries WHERE " + where,
        ...route,
      )[0];
      bottom("initiative", numberOf(early?.t));
      const sends = sql(
        db,
        "SELECT id,sent_at_ms,adapter_message_id IS NOT NULL AS ack FROM proactive_deliveries WHERE " +
          where +
          " AND sent_at_ms BETWEEN ? AND ? ORDER BY sent_at_ms",
        ...route,
        from,
        now,
      );
      const plans = sql(
        db,
        "SELECT id,kind,status,created_at_ms,fire_at_ms,updated_at_ms,fired_at_ms FROM self_schedules WHERE persona_id=? AND " +
          where +
          " AND updated_at_ms BETWEEN ? AND ?",
        id,
        ...route,
        from,
        now,
      );
      const scheduled = new Map<string, TrailEvent>();
      for (const p of plans) {
        const at = numberOf(p.updated_at_ms);
        const w = week(at);
        if (!w) continue;
        const s: Status =
          p.status === "superseded_by_inbound"
            ? "superseded"
            : p.status === "fired"
              ? "fired"
              : p.status === "pending"
                ? "pending"
                : p.status === "expired"
                  ? "expired"
                  : p.status === "failed"
                    ? "failed"
                    : "cancelled";
        if (s === "superseded") w.changed++;
        const entry: TrailEvent = {
          kind: kind(p.kind),
          at,
          result: s,
          planned: numberOf(p.created_at_ms),
          due: numberOf(p.fire_at_ms),
        };
        if (s === "fired" && p.fired_at_ms === at) scheduled.set(String(p.id), entry);
        events.push(entry);
      }
      for (const d of sends) {
        const at = numberOf(d.sent_at_ms),
          w = week(at);
        if (!w) continue;
        const token = String(d.id);
        const match = token.match(/^wakeup_(.+)_[0-9]+$/);
        const planned = match ? scheduled.get(match[1]) : undefined;
        // Link only by the scheduler's exact key AND commit time, never mere proximity.
        let event: TrailEvent;
        if (planned && planned.at === at && planned.result === "fired") {
          event = planned;
          event.result = "posted";
        } else {
          event = { kind: "idle", at, result: "posted" };
          events.push(event);
        }
        event.receipt = d.ack === 1;
        statuses.set(trailWake(token), event);
        increment(w, "initiative", at);
        if (event.kind !== "chat" && event.kind !== "defer") proactive[0].push(event);
        activity(0, at, false);
      }
    });
  }
  {
    const routes = sources.map((s) => trailRoute(s.world, s.channelId));
    dbRead("trajectory", (db) => {
      const rows = sql(
        db,
        `SELECT * FROM turns WHERE route IN (${routes.map(() => "?").join(",")}) AND ended BETWEEN ? AND ? ORDER BY ended`,
        ...routes,
        from,
        now,
      );
      for (const r of rows) {
        const source = routes.indexOf(String(r.route));
        if (source < 0) continue;
        const at = numberOf(r.ended),
          w = week(at);
        if (!w) continue;
        const k = kind(r.kind);
        const existing = typeof r.wake === "string" ? statuses.get(r.wake) : undefined;
        const posted = numberOf(r.posted),
          received = numberOf(r.received);
        const event: TrailEvent = existing ?? {
          kind: k,
          at,
          result: r.failed ? "failed" : posted ? "posted" : "quiet",
        };
        event.started = numberOf(r.started);
        event.received = received;
        event.posted = posted;
        event.shown = numberOf(r.shown);
        event.reaction = r.reaction === 1;
        event.actions = decodeAttempts(r.actions);
        if (!existing) {
          events.push(event);
          if (posted && k !== "chat" && k !== "defer") {
            if (event.result === "posted") proactive[source].push(event);
            increment(w, "initiative", at);
            bottom("initiative", at);
          }
        }
        if (posted) activity(source, at, false);
        if (received) activity(source, event.started, true);
      }
    });
  }
  // Keep only day/role evidence and the first later arrival for each post.
  // A corrupt tail or mismatched owner invalidates the whole projection.
  for (const posts of proactive) posts.sort((a, b) => a.at - b.at);
  try {
    const days = new Map<string, [number, number, boolean]>();
    const later = new Map<TrailEvent, number>();
    let earliest = Infinity;
    const history = new ActorStore(dir).scan(m => {
      if (!m || m.id === "msg_greeting_1" || (m.role !== "user" && m.role !== "companion")) return;
      const source = !pin && m.world === undefined && m.channel === undefined
        ? 0 : sources.findIndex(s => m.world === s.world && m.channel === s.channelId);
      const at = Date.parse(m.at);
      if (source < 0 || !valid(at, now)) return;
      earliest = Math.min(earliest, at);
      if (at < from) return;
      days.set(`${source}:${dateStart(at)}:${m.role}`, [source, at, m.role === "user"]);
      if (m.role !== "user") return;
      const posts = proactive[source];
      let lo = 0, hi = posts.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (posts[mid].at < at) lo = mid + 1;
        else hi = mid;
      }
      const prior = posts[lo - 1];
      if (prior && posts[lo]?.at !== at && at <= prior.at + 3600000)
        later.set(prior, Math.min(at, later.get(prior) ?? Infinity));
    });
    if (history?.personaId && history.personaId !== id) throw new Error();
    bottom("together", earliest);
    for (const args of days.values()) activity(...args);
    for (const [post, at] of later) {
      post.later = at;
      week(post.at)!.withInbound++;
    }
  } catch {
    warnings.push("chat");
  }
  for (const [day, flags] of talk) {
    const w = week(day);
    if (!w) continue;
    if (flags.some((f) => f & 1)) w.inboundDays++;
    if (flags.some((f) => f & 2)) w.actorDays++;
    if (flags.includes(3)) {
      increment(w, "together", day);
      events.push({ at: day, kind: "dialogue", result: "recorded" });
    }
  }
  // Independent of tool-call observations: count only served selections, not
  // headlines, retries within a wake or the public list endpoint.
  if (pin) {
    dbRead("reading", (db) => {
      const pages = sql(
        db,
        "SELECT at,item,via,prior FROM pages WHERE route=? AND at BETWEEN ? AND ? ORDER BY at",
        readingRoute(pin),
        dateStart(now, -83),
        now,
      );
      const last = new Map<string, number>();
      for (const row of pages) {
        const at = numberOf(row.at);
        if (!at || typeof row.item !== "string" || !/^[0-9a-f]{64}$/.test(row.item)) continue;
        bottom("explore", at);
        const before = last.get(row.item);
        last.set(row.item, at);
        const w = week(at);
        if (!w) continue;
        w.page++;
        increment(w, "explore", at);
        const entry: TrailEvent = { at, kind: "page", result: "recorded" };
        const prior = numberOf(row.prior);
        if (
          prior &&
          prior < at &&
          (row.via === "byline" || row.via === "section" || row.via === "revisit")
        ) {
          entry.fromPage = prior;
          entry.via = row.via;
          if (row.via !== "revisit") w.related++;
        }
        if (before && dateStart(before) !== dateStart(at)) {
          w.returned++;
          entry.previous = before;
        }
        events.push(entry);
      }
    });
  }

  // Only actual leisure ledger records count here, never recommendations,
  // scheduled intentions, manual tests, media supplied by a user or headlines.
  dbRead("budget", (db) => {
    const map = new Map<string, "browse" | "inspect" | "watch" | "listen">([
      ["world_browse", "browse"],
      ["world_inspect", "inspect"],
      ["world_watch_frames", "watch"],
      ["world_listen_full", "listen"],
      ["world_listen_clip", "listen"],
    ]);
    const where =
      "track='leisure' AND trigger='idle_wakeup' AND category IN ('world_browse','world_inspect','world_watch_frames','world_listen_full','world_listen_clip')";
    bottom(
      "explore",
      numberOf(sql(db, "SELECT min(created_at_ms) t FROM budget_ledger WHERE " + where)[0]?.t),
    );
    const rows = sql(
      db,
      "SELECT created_at_ms,category,item_id FROM budget_ledger WHERE " +
        where +
        " AND created_at_ms BETWEEN ? AND ? ORDER BY created_at_ms",
      dateStart(now, -83),
      now,
    );
    const last = new Map<string, number>();
    for (const r of rows) {
      const at = numberOf(r.created_at_ms),
        w = week(at),
        k = map.get(String(r.category));
      if (!k) continue;
      const key =
        r.item_id && r.item_id !== "home" ? (k === "browse" ? "q:" : "v:") + r.item_id : null;
      const before = key ? last.get(key) : undefined;
      if (key) last.set(key, at);
      if (!w) continue;
      w[k]++;
      increment(w, "explore", at);
      const entry: TrailEvent = { at, kind: k, result: "recorded" };
      if (before && dateStart(before) !== dateStart(at)) {
        w.returned++;
        entry.previous = before;
      }
      events.push(entry);
    }
  });
  // Count only archive creation timestamps, not text or internal annotations.
  dbRead("cold-archive", (db) => {
    const grouped = new Map<number, { n: number; at: number }>();
    const firstDate = sql(db, "SELECT min(archived_at) stamp FROM cold_archive_scenes")[0]?.stamp;
    bottom("memory", Date.parse(String(firstDate)));
    const rows = sql(
      db,
      "SELECT archived_at FROM cold_archive_scenes WHERE archived_at>=? AND archived_at<=?",
      new Date(from).toISOString(),
      new Date(now).toISOString(),
    );
    for (const r of rows) {
      const at = Date.parse(String(r.archived_at)),
        w = week(at);
      if (!w) continue;
      increment(w, "memory", at);
      const day = dateStart(at),
        val = grouped.get(day) ?? { n: 0, at };
      val.n++;
      val.at = Math.max(val.at, at);
      grouped.set(day, val);
    }
    for (const { n, at } of grouped.values())
      events.push({ at, kind: "archive", count: n, result: "recorded" });
  });
  const visible: TrailEvent[] = [];
  const sizes = new Map<number, number>();
  for (const e of events.sort((a, b) => b.at - a.at)) {
    const w = week(e.at);
    if (!w) continue;
    const size = sizes.get(w.from) ?? 0;
    if (size >= 240) {
      w.omitted++;
      continue;
    }
    sizes.set(w.from, size + 1);
    visible.push(e);
  }
  return { now, first, weeks, events: visible, warnings, pinned: Boolean(pin) };
}
export type Trajectory = ReturnType<typeof getTrajectory>;
