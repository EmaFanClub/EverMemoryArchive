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
const proactiveKind = (k: EventKind) => k !== "chat" && k !== "defer";
function scheduleResult(status: unknown): Status {
  if (status === "superseded_by_inbound") return "superseded";
  if (status === "fired" || status === "pending" || status === "expired" || status === "failed") return status;
  return "cancelled";
}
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
  const deliveries = new Map<string, TrailEvent>();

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
  // A companion row can be silent. Only retain route, day and presence of speech,
  // never a sender, conversation, URL, title, free text, tool input or prompt.
  // Unlabelled history predates the split. Include it with Studio, never
  // attribute it to WebUI or pair its posts with arrivals from another source.
  const sources = pin
    ? [pin]
    : [
        { world: "studio", channelId: "studio:chat" },
        { world: "webui", channelId: "webui:chat" },
      ];
  const proactive = sources.map((): TrailEvent[] => []);
  const calendar = () => ({ first: Infinity, user: new Set<number>(), companion: new Set<number>() });
  const routeDays = sources.map(calendar);
  const activity = (log: typeof routeDays[number], at: number, role: "user" | "companion") => {
    if (!valid(at, now)) return;
    log.first = Math.min(log.first, at);
    if (at >= from) log[role].add(dateStart(at));
  };
  const routes = sources.map((s) => trailRoute(s.world, s.channelId));
  let turns: Row[] = [];
  dbRead("trajectory", (db) => {
    turns = sql(
      db,
      `SELECT * FROM turns WHERE route IN (${routes.map(() => "?").join(",")}) AND ended BETWEEN ? AND ?`,
      ...routes,
      from,
      now,
    );
  });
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
      // Include ACKs of wakes that crossed the left edge. Match by ID before clipping to the window.
      const since = turns.reduce((t, r) => r.wake ? Math.min(t, numberOf(r.started) || from) : t, from);
      const sends = sql(
        db,
        "SELECT id,sent_at_ms,adapter_message_id IS NOT NULL AS ack FROM proactive_deliveries WHERE " +
          where +
          " AND sent_at_ms BETWEEN ? AND ? ORDER BY sent_at_ms",
        ...route,
        since,
        now,
      );
      const plans = sql(
        db,
        "SELECT id,kind,status,created_at_ms,fire_at_ms,updated_at_ms FROM self_schedules WHERE persona_id=? AND " +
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
        const entry: TrailEvent = {
          kind: kind(p.kind),
          at,
          result: scheduleResult(p.status),
          planned: numberOf(p.created_at_ms),
          due: numberOf(p.fire_at_ms),
        };
        if (entry.result === "superseded") w.changed++;
        if (entry.result === "fired") scheduled.set(String(p.id), entry);
        events.push(entry);
      }
      for (const d of sends) {
        const at = numberOf(d.sent_at_ms);
        const token = String(d.id);
        const match = token.match(/^wakeup_(.+)_[0-9]+$/);
        const planned = match ? scheduled.get(match[1]) : undefined;
        // The schedule ID links one delivery; its ACK may precede the scheduler's commit.
        let event: TrailEvent;
        if (planned?.result === "fired") {
          event = planned;
          event.at = at;
          event.result = "posted";
        } else {
          event = { kind: "idle", at, result: "posted" };
          events.push(event);
        }
        event.receipt = d.ack === 1;
        deliveries.set(trailWake(token), event);
        const w = week(at);
        if (!w) continue;
        increment(w, "initiative", at);
        if (proactiveKind(event.kind)) proactive[0].push(event);
      }
    });
  }
  for (const r of turns) {
    const source = routes.indexOf(String(r.route));
    if (source < 0) continue;
    const existing = typeof r.wake === "string" ? deliveries.get(r.wake) : undefined;
    const at = existing?.at ?? numberOf(r.ended);
    const w = week(at);
    if (!w) continue;
    const posted = numberOf(r.posted),
      received = numberOf(r.received);
    const event: TrailEvent = existing ?? {
      kind: kind(r.kind),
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
      if (posted) activity(routeDays[source], at, "companion");
      if (received) activity(routeDays[source], event.started, "user");
      if (posted && proactiveKind(event.kind)) {
        if (event.result === "posted") proactive[source].push(event);
        increment(w, "initiative", at);
        bottom("initiative", at);
      }
    }
  }
  // Confirmed deliveries and unmatched legacy turns can interleave. The
  // streamed chat is in append order, not necessarily timestamp order.
  for (const posts of proactive) posts.sort((a, b) => a.at - b.at);
  try {
    const archived: typeof routeDays = [];
    const later = new Map<TrailEvent, number>();
    const history = new ActorStore(dir).scan(m => {
      if (!m || m.id === "msg_greeting_1" || (m.role !== "user" && m.role !== "companion")) return;
      const source = !pin && m.world === undefined && m.channel === undefined
        ? 0 : sources.findIndex(s => m.world === s.world && m.channel === s.channelId);
      const at = Date.parse(m.at);
      if (source < 0 || !valid(at, now)) return;
      const log = archived[source] ??= calendar();
      if (m.role === "companion" && (typeof m.text !== "string" || !m.text.trim())) return;
      activity(log, at, m.role);
      if (at < from || m.role !== "user") return;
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
    // Replace only routes present in the complete transcript, including silent turns.
    archived.forEach((log, source) => {
      routeDays[source] = log;
    });
    for (const [post, at] of later) {
      post.later = at;
      week(post.at)!.withInbound++;
    }
  } catch {
    warnings.push("chat");
  }
  // Independent World ACKs count with or without a chat archive.
  for (const post of deliveries.values()) {
    if (post.at >= from) activity(routeDays[0], post.at, "companion");
  }
  for (const log of routeDays) bottom("together", log.first);
  for (const w of weeks) {
    for (const { at } of w.days) {
      if (routeDays.some(log => log.user.has(at))) w.inboundDays++;
      if (routeDays.some(log => log.companion.has(at))) w.actorDays++;
      if (routeDays.some(log => log.user.has(at) && log.companion.has(at))) {
        increment(w, "together", at);
        events.push({ at, kind: "dialogue", result: "recorded" });
      }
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
