import { afterEach, describe, it, expect } from "vitest";
import {
  mkdtempSync,
  rmSync,
  writeFileSync,
  readFileSync,
  existsSync,
  readdirSync,
  mkdirSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import { ActorStore } from "@prism-shadow/ema-transcript/store.js";
import { ACTOR_STORE_FILE } from "@prism-shadow/ema-transcript/reader.js";
import { readingRoute, recordPageReceipt } from "@prism-shadow/ema-world/reading/index.js";
import { decodeAttempts, getTrajectory } from "@prism-shadow/EverMemoryArchive/management/trajectory";
import { noteTurn, type TurnMeta } from "@prism-shadow/EverMemoryArchive/actors/trajectory-store";
import { handleWorkbenchRequest } from "../src/module.js";
const id = "sample",
  pin = { world: "qqbot", channelId: "room-X", scope: "bound" };
const at = new Date(2026, 11, 14, 12, 30).getTime(),
  day = 86400000;
const marker = "NEVER-EXPOSE-THIS";
const dirs: string[] = [];
function dir() {
  const d = mkdtempSync(join(tmpdir(), "ema-footprints-"));
  dirs.push(d);
  mkdirSync(join(d, id));
  return join(d, id);
}
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});
const meta: TurnMeta = {
  world: "qqbot",
  channel: "room-X",
  started: at - 1500,
  ended: at,
  preview: false,
  kind: "idle",
  posted: 1,
  received: 0,
  shown: 2,
  reaction: true,
  failed: false,
  wakeId: "wakeup_job_222",
};
function db(d: string, name: string, sql: string) {
  const s = new DatabaseSync(join(d, name + ".sqlite"));
  try {
    s.exec(sql);
  } finally {
    s.close();
  }
}
function deliveries(d: string) {
  db(
    d,
    "activities",
    `CREATE TABLE proactive_deliveries(id text,world text,channel_id text,scope text,sent_at_ms integer,adapter_message_id text,message_preview text);
 INSERT INTO proactive_deliveries VALUES ('wakeup_job_222','qqbot','room-X','bound',${at},'ok','${marker}'),('foreign','qqbot','room-Y','bound',${at},NULL,'${marker}');`,
  );
}
function plans(d: string) {
  deliveries(d);
  db(
    d,
    "activities",
    `CREATE TABLE self_schedules(id text,persona_id text,world text,channel_id text,scope text,kind text,status text,created_at_ms integer,fire_at_ms integer,updated_at_ms integer,fired_at_ms integer,note text);
 INSERT INTO self_schedules VALUES ('job','sample','qqbot','room-X','bound','commitment','fired',${at - 90000},${at - 4000},${at},${at},'${marker}'),
 ('job2','sample','qqbot','room-X','bound','thought','superseded_by_inbound',${at - 140000},${at - 6000},${at - 7000},NULL,'${marker}');`,
  );
}
const chat = (d: string, messages: unknown[]) =>
  writeFileSync(join(d, "chat-session.json"), JSON.stringify({ personaId: id, messages }));
const msg = (t: number, fields: object = {}) => ({
  world: pin.world,
  channel: pin.channelId,
  role: "user",
  at: new Date(t).toISOString(),
  text: marker,
  os: marker,
  senderId: marker,
  ...fields,
});
describe("ordinary-user trajectory", () => {
  it("reads only the committed store, preserving arrival order and discarding a damaged projection", () => {
    const d = dir();
    deliveries(d);
    const messages = [5000, 1000].map(ms => ({
      ...msg(at + ms), id: String(ms), role: "user" as const, speaker: marker,
    }));
    new ActorStore(d).reset({
      personaId: id, agentId: "test", resetId: "sample", title: marker, updatedAt: messages[0].at, messages,
    });
    chat(d, [msg(at + 10)]);
    const before = readdirSync(d);
    const report = getTrajectory(d, id, pin, 4, at + 6000);
    expect(report.warnings).toEqual([]);
    expect(report.events.find(x => x.later)?.later).toBe(at + 1000);
    expect(JSON.stringify(report)).not.toContain(marker);
    expect(readdirSync(d)).toEqual(before);
    writeFileSync(join(d, ACTOR_STORE_FILE), "damaged");
    const damaged = getTrajectory(d, id, pin, 4, at + 6000);
    expect(damaged.warnings).toContain("chat");
    expect(damaged.events.some(x => x.later)).toBe(false);
  });
  it("keeps distinct deliveries and later arrivals without projecting retired plans", () => {
    const d = dir();
    plans(d);
    db(
      d,
      "activities",
      `INSERT INTO proactive_deliveries VALUES ('wakeup_job_333','qqbot','room-X','bound',${at + 3000},NULL,'…')`,
    );
    chat(d, [msg(at + 1200, { channel: "room-Y" }), msg(at + 50000)]);
    const r = getTrajectory(d, id, pin, 4, at + 60000);
    expect(r.weeks.at(-1)?.totals).toMatchObject({ initiative: 2, together: 1 });
    expect(r.weeks.at(-1)?.withInbound).toBe(1);
    const sent = r.events.filter((e) => e.result === "posted");
    expect(sent).toEqual([
      { kind: "idle", at: at + 3000, result: "posted", receipt: false, later: at + 50000 },
      { kind: "idle", at, result: "posted", receipt: true },
    ]);
    expect(r.events.filter(e => e.kind !== "dialogue")).toEqual(sent);
    expect(r.events.filter((e) => e.later)).toHaveLength(1);
    expect(JSON.stringify(r)).not.toContain(marker);
  });
  it("does not associate different IDs even when they have identical timestamps", () => {
    const d = dir();
    plans(d);
    noteTurn(d, { ...meta, kind: "thought", wakeId: "different", posted: 0 });
    chat(d, [msg(at + 3600001)]);
    const r = getTrajectory(d, id, pin, 4, at + 3700000);
    expect(r.events.filter(e => e.kind !== "dialogue")).toMatchObject([
      { kind: "idle", at, result: "posted", receipt: true },
      { kind: "thought", at, result: "quiet", posted: 0 },
    ]);
    expect(r.events.some(x => x.later)).toBe(false);
  });
  it("matches a recorded turn to its delivery once and never persists command text, drafts or destinations", () => {
    const d = dir();
    plans(d);
    const calls = [
      { toolName: "mcp__ema__act", decision: "deny", arguments: { choice: marker } },
      { toolName: "mcp__ema__recall", arguments: { query: marker } },
      { toolName: "exec_command", command: "ema world get /world/bilibili/actions/browse " + marker },
      { toolName: "exec_command", command: "ema sticker save " + marker },
    ] as const;
    const ended = at + day;
    db(d, "activities", `UPDATE self_schedules SET updated_at_ms=${ended}, fired_at_ms=${ended} WHERE id='job'`);
    for (let i = 0; i < 2; i++) noteTurn(d, { ...meta, ended, kind: "thought", posted: 2 }, calls);
    noteTurn(d, { ...meta, channel: "room-Y", wakeId: "foreign" });
    chat(d, [msg(ended + 1000)]);
    const r = getTrajectory(d, id, pin, 4, ended + 5000);
    const e = r.events.filter((x) => x.result === "posted");
    expect(e).toHaveLength(1);
    expect(e[0]).toMatchObject({ at, posted: 2, receipt: true, kind: "thought" });
    expect(r.events).toHaveLength(1);
    expect(r.weeks.at(-1)).toMatchObject({
      actorDays: 1, inboundDays: 1, totals: { initiative: 1, together: 0 },
    });
    // The first day now contains the turn's close and a new arrival, but not its ACK.
    const later = getTrajectory(d, id, pin, 4, ended + 27 * day);
    expect(later.events).toEqual([]);
    expect(later.weeks[0]).toMatchObject({ inboundDays: 1, actorDays: 0, totals: { initiative: 0, together: 0 } });
    expect(e[0].actions).toEqual([
      { name: "act", blocked: true },
      { name: "recall", blocked: false },
      { name: "other", blocked: false },
      { name: "other", blocked: false },
    ]);
    expect(decodeAttempts('[{"name":"save","blocked":true},{"name":"browse"}]')).toEqual([
      { name: "save", blocked: true },
      { name: "browse", blocked: false },
    ]);
    expect(e[0].shown).toBe(2);
    expect(r.weeks.at(-1)?.totals.explore).toBe(0);
    for (const term of [marker, "room-X", "wakeup_job", "exec_command", "/world/"]) {
      expect(JSON.stringify(r)).not.toContain(term);
      expect(readFileSync(join(d, "trajectory.sqlite")).includes(Buffer.from(term))).toBe(false);
    }
  });
  it("displays attempts, no post and interruptions distinctly, but no read-only preview", () => {
    const d = dir();
    noteTurn(d, { ...meta, preview: true });
    expect(readdirSync(d)).toEqual([]);
    const post = { toolName: "mcp__ema__post", arguments: { to: marker, messages: [marker] } };
    const shell = { toolName: "exec_command", command: "ema world post /world/qqbot/actions/message.post" };
    noteTurn(d, { ...meta, posted: 0, wakeId: "a" }, [
      post,
      { ...post, decision: "deny" },
      shell,
    ]);
    noteTurn(d, { ...meta, posted: 0, failed: true, wakeId: "b" });
    const r = getTrajectory(d, id, pin, 8, at);
    expect(r.events.map((e) => e.result).sort()).toEqual(["failed", "quiet"]);
    expect(r.events.find((e) => e.result === "quiet")?.actions).toEqual([
      { name: "post", blocked: false },
      { name: "post", blocked: true },
      { name: "other", blocked: false },
    ]);
    expect(readFileSync(join(d, "trajectory.sqlite")).includes(Buffer.from(marker))).toBe(false);
    expect(r.weeks.at(-1)?.totals.initiative).toBe(0);
    expect(r.weeks.at(-1)?.actorDays).toBe(0);
  });
  it("counts a recorded repeat across the chart boundary, not a same-day repeat or another route", () => {
    const d = dir(), item = "a".repeat(64), route = readingRoute(pin);
    const first = at - 85 * day;
    recordPageReceipt(d, route, item, first);
    recordPageReceipt(d, readingRoute({ ...pin, scope: "other" }), item, at - day);
    recordPageReceipt(d, route, item, at - 1000);
    recordPageReceipt(d, route, item, at);
    const result = getTrajectory(d, id, pin, 12, at);
    expect(result.weeks.at(-1)).toMatchObject({ page: 2, related: 0, returned: 1 });
    expect(result.events).toEqual([
      { kind: "page", at, result: "recorded", via: "revisit", fromPage: at - 1000 },
      { kind: "page", at: at - 1000, result: "recorded", via: "revisit", fromPage: first, previous: first },
    ]);
  });
  it("keeps old page links readable without counting different items as repeat visits", () => {
    const d = dir(), route = readingRoute(pin);
    db(d, "reading", `CREATE TABLE pages(route TEXT,item TEXT,at INTEGER,offered INTEGER,via TEXT,prior INTEGER);
      INSERT INTO pages VALUES
        ('${route}','${"a".repeat(64)}',${at - day},1,NULL,NULL),
        ('${route}','${"b".repeat(64)}',${at - 1},1,'section',${at - day}),
        ('${route}','${"c".repeat(64)}',${at},1,'byline',${at - day});`);
    const result = getTrajectory(d, id, pin, 4, at);
    expect(result.weeks.at(-1)).toMatchObject({ page: 3, related: 2, returned: 0 });
    expect(result.events.slice(0, 2)).toMatchObject([
      { via: "byline", fromPage: at - day }, { via: "section", fromPage: at - day },
    ]);
    expect(readdirSync(d)).toEqual(["reading.sqlite"]);
  });
  it("reports a real cross-day revisit, not two hits on one day or a manual test", () => {
    const d = dir();
    db(
      d,
      "budget",
      `CREATE TABLE budget_ledger(created_at_ms INTEGER,category TEXT,track TEXT,trigger TEXT,item_id TEXT);
  INSERT INTO budget_ledger VALUES (${at - 8 * day},'world_browse','leisure','idle_wakeup','${marker}'),(${at - 200},'world_browse','leisure','idle_wakeup','${marker}'),(${at - 100},'world_browse','leisure','idle_wakeup','${marker}'),(${at},'world_browse','leisure','manual_test','${marker}'),(${at},'world_listen_clip','essential','user_request','${marker}');`,
    );
    const r = getTrajectory(d, id, pin, 4, at);
    expect(r.weeks.map((w) => w.totals.explore)).toEqual([0, 0, 1, 2]);
    expect(r.weeks.at(-1)?.returned).toBe(1);
    expect(r.weeks.at(-1)?.days.at(-1)?.explore).toBe(2);
    expect(JSON.stringify(r)).not.toContain(marker);
  });
  it("counts calendar days and archived scenes separately and excludes future timestamps", () => {
    const d = dir();
    const now = new Date(2026, 11, 14, 0, 2).getTime();
    const times = [now - 600000, now - 1, now, now + 1];
    db(
      d,
      "cold-archive",
      `CREATE TABLE cold_archive_scenes(archived_at TEXT,items_json TEXT);INSERT INTO cold_archive_scenes VALUES ${times.map((t) => "('" + new Date(t).toISOString() + "','" + marker + "')").join(",")};`,
    );
    const r = getTrajectory(d, id, pin, 12, now);
    expect(r.weeks).toHaveLength(12);
    expect(r.weeks.at(-1)?.totals.memory).toBe(3);
    expect(
      r.weeks
        .at(-1)
        ?.days.slice(-2)
        .map((x) => x.memory),
    ).toEqual([1, 2]);
    expect(r.events).toHaveLength(2);
    expect(JSON.stringify(r)).not.toContain(marker);
  });
  it("works in Studio without a QQ binding, ignores the welcome bubble and other rooms", () => {
    const d = dir();
    const a = msg(at - 3000, { world: "studio", channel: "studio:chat" });
    const b = msg(at - 1500, { world: undefined, channel: undefined, role: "companion" });
    chat(d, [a, { ...b, id: "msg_greeting_1" }, msg(at - 1500, { role: "companion" })]);
    expect(getTrajectory(d, id, undefined, 4, at).weeks.at(-1)?.totals.together).toBe(0);
    chat(d, [a, { ...b, text: "  ", action: "tilt" }]);
    expect(getTrajectory(d, id, undefined, 4, at).weeks.at(-1)).toMatchObject({
      inboundDays: 1, actorDays: 0, totals: { together: 0 },
    });
    chat(d, [a, b]);
    expect(getTrajectory(d, id, undefined, 4, at).weeks.at(-1)?.totals.together).toBe(1);
    noteTurn(d, {
      ...meta,
      world: "studio",
      channel: "studio:chat",
      kind: "chat",
      wakeId: undefined,
      received: 1,
    });
    expect(getTrajectory(d, id, undefined, 4, at).events.some((e) => e.kind === "chat")).toBe(true);
  });
  it("uses archived messages, not turn boundaries, for ordinary conversation days", () => {
    const d = dir();
    const midnight = new Date(2026, 11, 15).getTime();
    chat(d, [
      msg(midnight - 2000, { text: "[图片]" }),
      msg(midnight - 1000, { role: "companion" }),
      msg(midnight + 1000),
    ]);
    noteTurn(d, { ...meta, kind: "chat", wakeId: undefined, received: 1, started: midnight - 1500, ended: midnight + 500 });
    const r = getTrajectory(d, id, pin, 4, midnight + 2000);
    expect(r.weeks.at(-1)).toMatchObject({ actorDays: 1, inboundDays: 2, totals: { together: 1 } });
    expect(r.events.filter(e => e.kind === "dialogue").map(e => e.at)).toEqual([midnight - day]);
  });
  it("limits unbound workbench history and turn metadata to WebUI and legacy Studio", () => {
    const d = dir();
    const sources = [
      { world: "webui", channel: "webui:chat" },
      { world: "studio", channel: "studio:chat" },
      { world: "hd0", channel: "hd0:room" },
      { world: "webui", channel: "hd0:room" },
      { world: "hd0", channel: "webui:chat" },
      { world: "web", channel: "web:chatroom:x" },
    ];
    chat(
      d,
      sources.flatMap((source, i) => [
        msg(at - i * day - 1000, source),
        msg(at - i * day, { ...source, role: "companion" }),
      ]),
    );
    const summary = getTrajectory(d, id, undefined, 4, at);
    expect(summary.weeks.at(-1)?.totals.together).toBe(2);
    expect(getTrajectory(d, id, pin, 4, at).events).toEqual([]);
    chat(d, []);
    sources.forEach((source, i) =>
      noteTurn(d, {
        ...meta,
        ...source,
        kind: "chat",
        wakeId: undefined,
        received: 1,
        started: at - i * day - 1000,
        ended: at - i * day,
      }),
    );
    const report = getTrajectory(d, id, undefined, 4, at);
    expect(report.events.filter((e) => e.kind === "chat").map((e) => e.at)).toEqual([at, at - day]);
    expect(report.weeks.at(-1)?.totals.together).toBe(2);
    expect(getTrajectory(d, id, pin, 4, at).events).toEqual([]);
    expect(JSON.stringify([summary, report])).not.toContain(marker);
  });
  it("never pairs a legacy post with a new workbench arrival", () => {
    const d = dir();
    chat(d, [msg(at, { world: "webui", channel: "webui:chat" })]);
    noteTurn(d, { ...meta, world: "studio", channel: "studio:chat", ended: at - 500 });
    const report = getTrajectory(d, id, undefined, 4, at);
    expect(report.weeks.at(-1)).toMatchObject({
      inboundDays: 1,
      actorDays: 1,
      withInbound: 0,
      totals: { together: 0 },
    });
    expect(report.events[0].later).toBeUndefined();
  });
  it("bounds retained history and degrades on missing or damaged stores without creating one on read", () => {
    const d = dir();
    expect(getTrajectory(d, id, pin, 4, at).events).toEqual([]);
    expect(readdirSync(d)).toEqual([]);
    const legacy = join(d, "chat-session.json");
    chat(d, [msg(at), msg(at, { role: "companion" })]);
    writeFileSync(legacy, readFileSync(legacy, "utf8").slice(0, -1));
    const partial = getTrajectory(d, id, pin, 4, at);
    expect(partial.warnings).toEqual(["chat"]);
    expect(partial.events).toEqual([]);
    expect(readdirSync(d)).toEqual(["chat-session.json"]);
    chat(d, []);
    noteTurn(d, { ...meta, started: at - 91 * day, ended: at - 91 * day, wakeId: "old" });
    noteTurn(d, meta);
    writeFileSync(join(d, "activities.sqlite"), "not sqlite");
    const r = getTrajectory(d, id, pin, 4, at);
    expect(r.warnings).toEqual(["activities"]);
    const s = new DatabaseSync(join(d, "trajectory.sqlite"), { readOnly: true });
    try {
      expect(s.prepare("SELECT count(*) n FROM turns").get()?.n).toBe(1);
    } finally {
      s.close();
    }
  });
  it("requires a real persona, validates periods, and sets no-store on the Studio endpoint", async () => {
    const runtime = { dataRoot: dir() };
    const h = await handleWorkbenchRequest({ method: "GET", path: "/health" }, undefined, runtime);
    const d = join((h.body as any).personasDir, id);
    mkdirSync(d, { recursive: true });
    writeFileSync(join(d, "package.json"), JSON.stringify({ name: id, fullName: "demo" }));
    const get = (query: Record<string, string>) =>
      handleWorkbenchRequest(
        { method: "GET", path: "/api/persona/trajectory", query },
        undefined,
        runtime,
      );
    expect((await get({})).status).toBe(400);
    expect((await get({ id: "other" })).status).toBe(404);
    expect((await get({ id, weeks: "25" })).status).toBe(400);
    const res = await get({ id, weeks: "8" });
    expect(res.status).toBe(200);
    expect(res.headers?.["cache-control"]).toBe("no-store");
    expect((res.body as any).weeks).toHaveLength(8);
    expect(existsSync(join(d, "trajectory.sqlite"))).toBe(false);
  });
});
