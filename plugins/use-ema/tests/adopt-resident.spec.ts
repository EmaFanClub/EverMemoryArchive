import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { stringify } from "smol-toml";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ActorStore } from "@prism-shadow/ema-transcript/store.js";
import { acquireRuntimeLease, readRuntimeCheckpoint } from "@prism-shadow/ema-penguin/runtime-lease.js";
import { routePin } from "../../ema-world-qqbot/src/pin.ts";

vi.mock("node:os", async original => ({ ...await original<typeof import("node:os")>(), homedir: vi.fn() }));
vi.mock("../../ema-world-room-hd0/resident/io.ts", async original => {
  const io = await original<typeof import("../../ema-world-room-hd0/resident/io.js")>();
  if (process.getuid) return io;
  // Windows lacks a POSIX owner/mode. Keep the real type, link and size checks.
  return { ...io, owned(path: string, dir = false, max: number | null = 32768) {
    const s = lstatSync(path);
    return dir ? s.isDirectory() : s.isFile() && s.nlink === 1 && (max === null || s.size <= max);
  } };
});
const shelf = vi.hoisted(() => vi.fn());
vi.mock("../../ema-world-room-hd0/runtime/reading-habitat.mjs", async original => ({
  ...await original<object>(), installedLibrary: shelf,
}));

const id = "ink-paper", agentId = "ink_paper", resident = "ema-ink-paper-life";
const write = (path: string, value: unknown) => writeFileSync(path,
  typeof value === "string" ? value : JSON.stringify(value), { mode: 0o600 });
const json = (path: string) => JSON.parse(readFileSync(path, "utf8"));
function sql(file: string, command: string) {
  const db = new DatabaseSync(file);
  try { db.exec(command); } finally { db.close(); }
}
let root: string;
beforeEach(() => {
  vi.resetModules();
  root = realpathSync(mkdtempSync(join(tmpdir(), "ema-adopt-")));
  vi.mocked(homedir).mockReturnValue(root);
  vi.stubEnv("EMA_EXPECTED_SERVICE", resident);
  vi.stubGlobal("fetch", vi.fn(() => { throw Error("offline"); }));
});
afterEach(() => {
  const network = globalThis.fetch;
  rmSync(root, { recursive: true, force: true });
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  expect(network).not.toHaveBeenCalled();
});

async function fixture(contact = true) {
  const { adopt } = await import("../scripts/adopt-resident.mjs");
  const { digest } = await import("../../ema-world-room-hd0/resident/io.js");
  const { Scene } = await import("../../ema-world-room-hd0/runtime/scene.mjs");
  const { fixtureBook } = await import("../../ema-world-room-hd0/runtime/reading-library.mjs");
  const project = join(root, ".penguin/data/projects/default_project");
  const app = join(project, "agents/system_agent/app/data/ema"), role = join(app, "personas", id);
  const agent = join(project, "agents", agentId, "agent_state");
  const local = join(root, ".local/share"), code = join(local, resident, "current/life");
  const home = join(local, resident, "state"), resume = join(home, "resume.json");
  const key = digest(role), source = digest(home);
  const grant = join(local, "ema/actor-spaces", key, "grant.json");
  const owner = join(app, "actors", id), marker = join(role, ".creation.json");
  for (const folder of [join(role, ".turns"), join(agent, "skills/ema-world"), home, code, dirname(grant)])
    mkdirSync(folder, { recursive: true, mode: 0o700 });
  write(join(code, "installed-resident"), id);
  write(join(code, "identities.json"), { [id]: { service: resident, root: "personas/" + id } });
  write(join(role, "persona.toml"), stringify({ persona: { id } }));
  write(join(agent, "system_config.yaml"), "tools: {}");
  write(join(agent, "skills/ema-world/SKILL.md"), "fixture");
  write(grant, { v: 1, key, source, actor: id, project: "default_project", space: "studio:chat" });
  const channel = "qqbot:group:paper", group = "fixture", appId = "sample";
  const qq = { actor: id, pin: routePin(id, appId, channel, group), anytime: false };
  if (contact) write(join(code, "outside-grant.json"), qq);
  write(join(app, "config.toml"), stringify({
    app_data_dir: project, personas_dir: dirname(role),
    world: { data_dir: app, bindings: { qqbot: id }, qqbot: { default_persona: id, app_id: appId,
      observer_groups: [group], observer_group_map: { [channel]: group } } },
    activities: { personas: { [id]: { world: "qqbot", channel_id: channel, allow_route_drift: false } } },
  }));
  const writer = join(home, "writer.sqlite"), queue = join(app, "input-batcher.sqlite");
  // Before checkpoints, the resident only used this file for a write lock.
  sql(writer, "BEGIN IMMEDIATE; ROLLBACK");
  chmodSync(writer, 0o600);
  sql(queue, "CREATE TABLE input_queue(status); INSERT INTO input_queue VALUES ('done')");
  sql(join(role, "budget.sqlite"), "CREATE TABLE budget_ledger(cost_usd); INSERT INTO budget_ledger VALUES (0.25)");
  const proof = digest("proof"), receipt = { fp: digest("turn"), phase: "done", at: 1 };
  write(join(role, ".turns", proof), receipt);
  const turn = { world: "studio", channel: "studio:chat", actorTurn: 1, at: "2026-06-01T10:00:00Z" };
  const chat = { personaId: id, agentId, resetId: "generation", title: "fixture", updatedAt: turn.at,
    actorSession: { id: "old", start: 0, seen: 2, transport: "penguin", binding: digest("old") },
    messages: [
      { ...turn, id: "msg_u_" + proof, role: "user", speaker: "player", text: "A" },
      { ...turn, id: "msg_c_" + proof, role: "companion", speaker: id, text: "B" },
    ] };
  write(join(role, "chat-session.json"), chat);
  const book = fixtureBook(), library = { book, key: 1, catalog: [] };
  shelf.mockReturnValue(library);
  const scene = await Scene.open(home, Date.now() / 1000, null, { book, library, fetch: null });
  scene.habitat.catalog = library.key;
  expect(scene.r.turn(1)).toBe(true);
  const saved = { ...scene.checkpoint(), next: Math.ceil(Date.now() / 1000), pending: false, memo: "keep" };
  delete saved.bookmarks;
  write(resume, saved);
  const snapshot = () => Object.fromEntries(readdirSync(root, { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile()).map(entry => {
      const path = join(entry.parentPath, entry.name);
      return [path, digest(readFileSync(path))];
    }));
  return { run: (mode: string) => adopt(mode, resident, id), source, owner, marker, role, grant,
    snapshot, resume, saved, qq, writer, queue, proof, receipt, chat, scene, library,
    checkpoint: () => readRuntimeCheckpoint(home) };
}

it.each([true, false])("adopts the existing paused archive without changing contact authority (%s)", async contact => {
  const f = await fixture(contact);
  const before = f.snapshot();
  const status = { idle: true, authorizedContact: contact, checkpoint: true, messages: 2 };
  expect(await f.run("check")).toMatchObject({ ...status, bound: false, sameEdition: true });
  expect(f.snapshot()).toEqual(before);
  expect(await f.run("adopt")).toMatchObject({ ...status, bound: true, sameEdition: true });
  const store = new ActorStore(f.role), { instance } = store;
  expect(instance).toBeTruthy();
  expect(json(f.marker)).toEqual({ registered: true, instance, syncResult: { personaId: id, agentId } });
  const owner = join(f.owner, "owner.json"), outside = join(f.owner, "outside-grant.json");
  expect(json(owner)).toEqual({ instance, resident, enabled: false });
  if (contact) expect(json(outside)).toEqual({ ...f.qq, instance });
  else expect(existsSync(outside)).toBe(false);
  expect(f.checkpoint()).toMatchObject({ ...f.saved, source: f.source });
  expect(store.read()).toEqual(f.chat);
  expect(store.receipt(f.proof)).toEqual(f.receipt);
  expect(store.turn(f.proof,"pair").pair).toEqual(f.chat.messages);
  const after = f.snapshot();
  expect(after).toEqual({ ...before, [f.writer]: expect.any(String), [f.marker]: expect.any(String),
    [owner]: expect.any(String), ...(contact && { [outside]: expect.any(String) }) });
  expect(await f.run("verify")).toEqual({ ...status, mode: "verify", bound: true });
  await expect(f.run("adopt")).rejects.toThrow("already_bound");
  expect(f.snapshot()).toEqual(after);
  write(f.resume, "old file no longer readable");
  expect(await f.run("verify")).toEqual({ ...status, mode:"verify", bound:true });
  write(outside, { ...f.qq, instance, anytime: true });
  await expect(f.run("verify")).rejects.toThrow("contact_changed");
});

it("keeps one actor clock and the original notebook across a change of residence",()=>{
  const dir=root, file=join(dir,"writer.sqlite");
  const home={habitat:{at:"desk"},bookmarks:{novel:{at:32}}};
  const visit=(name:string|null,run:(writer:ReturnType<typeof acquireRuntimeLease>)=>void)=>{
    const writer=acquireRuntimeLease(dir,undefined,name);
    try { run(writer); } finally { writer.close(); }
  };
  visit("hd0",w=>w.commit(home,{next:1,memo:"old note"}));
  sql(file,"CREATE TRIGGER no_world BEFORE UPDATE OF world ON checkpoint BEGIN SELECT RAISE(ABORT,'world touched'); END;");
  visit(null,w=>{
    expect(w.read()).toEqual({next:1,pending:false,errors:0});
    w.commit(undefined,{next:2,pending:true,memory:"rain"});
  });
  sql(file,"DROP TRIGGER no_world");
  visit("garden",w=>{
    expect(w.world).toBeUndefined();
    expect(w.read()).toEqual({next:2,pending:true,errors:0,memory:"rain"});
    w.commit({pot:{water:4}},{next:3,memory:"sun"},{memo:"garden note"});
  });
  visit("hd0",w=>{
    expect(w.world).toEqual(home);
    expect(w.read()).toMatchObject({next:3,memory:"sun",memo:"old note"});
    w.commit({...home,habitat:{at:"shelf"}},{next:4},{});
  });
  expect(readRuntimeCheckpoint(dir,undefined,"garden")).toMatchObject({next:4,pot:{water:4},memo:"garden note"});
});

it("never replaces a missing or foreign database checkpoint with the old JSON", async () => {
  const f = await fixture();
  await f.run("adopt");
  write(f.resume, { ...f.saved, source:f.source });
  for (const [command, reason] of [
    ["UPDATE checkpoint SET source='another'", "invalid_binding"],
    ["DELETE FROM checkpoint", "storage"],
  ] as const) {
    sql(f.writer, command);
    const before = f.snapshot();
    for (const mode of ["check", "adopt", "verify"]) await expect(f.run(mode)).rejects.toThrow(reason);
    expect(f.snapshot()).toEqual(before);
  }
});

it("accepts a valid later line from the previous reader without rewriting the old marks", async () => {
  const f = await fixture();
  const reader = join(dirname(f.resume), "reader"), marks = join(reader, "marks.json");
  mkdirSync(reader, { recursive:true, mode:0o700 });
  f.scene.r.clock = f.scene.r.duration;
  f.scene.r.follow(0.1);
  const {a,number,row} = f.scene.r.cursor;
  write(marks, { [f.saved.edition]:{ at:a, n:number, row, ts:Date.now()*1e6 } });
  write(f.resume, { ...f.saved, at:-1 });
  await expect(f.run("adopt")).rejects.toThrow("cursor");
  write(f.resume, f.saved);
  const before = f.snapshot(), at = f.scene.r.cursor.a;
  expect(at).not.toBe(f.saved.at);
  await f.run("check");
  expect(f.snapshot()).toEqual(before);
  await f.run("adopt");
  expect(f.checkpoint()).toMatchObject({ source:f.source, edition:f.saved.edition, at, bookmarks:{[f.saved.edition]:{at}} });
  expect(f.snapshot()[marks]).toBe(before[marks]);
  write(marks, "stale");
  expect(await f.run("verify")).toMatchObject({ bound:true });
  expect(f.checkpoint()?.at).toBe(at);
});

it.each(["grant", "chat"])("rejects a changed %s during preflight and leaves the previous archive unbound", async change => {
  const f = await fixture();
  shelf.mockImplementationOnce(() => {
    if (change === "grant") write(f.grant, { ...json(f.grant), source: "b".repeat(64) });
    else write(join(f.role, "chat-session.json"), { ...f.chat, title:"changed" });
    return f.library;
  });
  await expect(f.run("adopt")).rejects.toThrow(change === "grant" ? "grant" : "changed");
  expect(existsSync(f.marker) || existsSync(f.owner)).toBe(false);
  expect(f.checkpoint()).toEqual(f.saved);
});

it("rejects a scene without a restorable actor clock before registration", async () => {
  const f = await fixture();
  for (const change of [{ next: undefined }, { next: -1 }, { errors: -1 }]) {
    write(f.resume, { ...f.saved, ...change });
    const before = f.snapshot();
    await expect(f.run("check")).rejects.toThrow("checkpoint");
    await expect(f.run("adopt")).rejects.toThrow("checkpoint");
    expect(f.snapshot()).toEqual(before);
  }
});

it("does not fetch a linked chapter without explicit preflight", async () => {
  const f = await fixture();
  write(f.resume, { ...f.saved, link: { op: "chapter", url: "https://example.invalid/chapter" } });
  const before = f.snapshot();
  await expect(f.run("check")).rejects.toThrow("chapter_check_required");
  await expect(f.run("adopt")).rejects.toThrow("chapter_check_required");
  expect(f.snapshot()).toEqual(before);
});

it("refuses a mismatched grant and a live writer before publication", async () => {
  const f = await fixture();
  const db = new DatabaseSync(f.writer);
  try {
    db.exec("BEGIN IMMEDIATE");
    await expect(f.run("adopt")).rejects.toThrow("busy");
  } finally { db.close(); }
  write(f.grant, { ...json(f.grant), source: "a".repeat(64) });
  await expect(f.run("adopt")).rejects.toThrow("grant");
  expect(existsSync(f.marker) || existsSync(f.owner)).toBe(false);
});

it("will not hand off an unconfirmed send or queued input", async () => {
  const f = await fixture();
  for (const pending of [{ outbound: { phase: "submitting" } }, { course: { last: { result: "attempt" } } }, { pending: true }]) {
    write(f.resume, { ...f.saved, ...pending });
    await expect(f.run("adopt")).rejects.toThrow("writer_or_input_active");
  }
  write(f.resume, f.saved);
  for (const status of ["pending", "batched"]) {
    sql(f.queue, `UPDATE input_queue SET status='${status}'`);
    await expect(f.run("adopt")).rejects.toThrow("writer_or_input_active");
  }
  expect(existsSync(f.marker) || existsSync(f.owner)).toBe(false);
  expect(json(f.resume)).toEqual(f.saved);
});
