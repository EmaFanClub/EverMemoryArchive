import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { actorBinding, actorDigest, ensureEmaGlobalConfig, readArchiveCheckpoint, runActorSession } from "@prism-shadow/EverMemoryArchive";
import { resolveActorContext } from "../src/services/actor-context.js";
import { ActorHost } from "../src/services/actor-host.js";
import { pricedModel } from "../src/services/budget-ledger.js";
import { studioActorSetting } from "../src/services/companion-settings.js";
import { openStudio } from "../../ema/runtime/tests/studio-peer.mjs";
import { openScene } from "./hd0.js";

const openRoom = vi.hoisted(() => vi.fn());
vi.mock("node:os", async original => ({ ...await original<typeof import("node:os")>(), homedir: vi.fn() }));
vi.mock("../src/services/resident-room.js", () => ({ openResidentRoom: openRoom }));
vi.mock("../src/services/budget-ledger.js", () => ({ pricedModel: vi.fn() }));

const id = "aoi_rei", resident = "ema-aoi-rei-life";
const write = (path: string, value: unknown) => writeFileSync(path, JSON.stringify(value), { mode: 0o600 });
let root: string, host: ActorHost;
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "ema-resident-")));
  vi.mocked(homedir).mockReturnValue(root);
  vi.useFakeTimers();
  openRoom.mockReset().mockResolvedValue(vi.fn());
});
afterEach(async () => {
  await host.dispose();
  vi.useRealTimers();
  rmSync(root, { recursive: true, force: true });
});

async function fixture({ managed = true } = {}) {
  const cfg = ensureEmaGlobalConfig({ dataRoot: root });
  const role = join(cfg.personasDir, id), key = actorDigest(role), instance = crypto.randomUUID();
  const dir = join(dirname(cfg.configPath), "actors", id), owner = join(dir, "owner.json");
  const local = join(root, ".local", "share"), home = join(local, resident, "state");
  const spaces = join(local, "ema", "actor-spaces"), grant = join(spaces, key, "grant.json");
  const source = actorDigest(home);
  for (const path of [role, home, dirname(grant), dir]) mkdirSync(path, { recursive: true, mode: 0o700 });
  write(join(role, ".creation.json"), { registered: true, instance, syncResult: { personaId: id } });
  write(grant, { v: 1, actor: id, key, project: "default_project", space: "studio:chat", source });
  if (managed) write(owner, { instance, resident, enabled: true });
  const scene = await openScene(home, undefined, vi.fn(), vi.fn());
  writeFileSync(join(home, "writer.sqlite"), "", { mode: 0o600 });
  write(join(home, "resume.json"), { ...(scene.frame as {state: object}).state, source, next: Date.now()/1000 + 600 });
  await scene.close();
  const open = vi.fn(openScene), closeScene = vi.fn();
  host = new ActorHost(root, cfg, async (...args) => {
    const live = await open(...args);
    return { ...live, close: async () => { closeScene(); await live.close(); } };
  });
  return { dir, owner, instance, home, spaces, grant, source, open, closeScene, role };
}

it("only an explicit Studio start enrols a published profile, and retry uses the same owner", async () => {
  const cfg = ensureEmaGlobalConfig({ dataRoot: root }), role = join(cfg.personasDir, id);
  host = new ActorHost(root, cfg, openScene);
  mkdirSync(role, { recursive: true });
  const instance = crypto.randomUUID(), owner = join(dirname(cfg.configPath), "actors", id, "owner.json");
  write(join(role, ".creation.json"), { registered:true, instance, syncResult:{ personaId:id } });
  // A delivery store is not an actor archive or a claim to the clock.
  new DatabaseSync(join(role, "activities.sqlite")).close();
  const status = () => studioActorSetting(cfg, host, "/persona/activity", "GET", { id }, null);
  const change = (revision: string, enabled: boolean) => studioActorSetting(cfg, host, "/persona/activity",
    "POST", {}, { id, revision, confirm:true, enabled });
  const before = (await status()).body as { revision:string };
  expect(before).toMatchObject({ state:"unmanaged" });
  expect(existsSync(owner)).toBe(false);
  vi.mocked(pricedModel).mockRejectedValueOnce(Error("pricing_missing"));
  expect(await change(before.revision, true)).toMatchObject({ status:503, body:{ stage:"offline", reason:"pricing_missing" } });
  const original = readFileSync(owner);
  expect(JSON.parse(original.toString())).toEqual({ instance, enabled:true });
  const failed = (await status()).body as { revision:string };
  const ready = (await change(failed.revision, true)).body as { revision:string };
  expect(ready).toMatchObject({ stage:"online" });
  expect(readFileSync(owner)).toEqual(original);
  const paused = (await change(ready.revision, false)).body as { revision:string };
  const restarted = (await change(paused.revision, true)).body as { revision:string };
  expect(await change(restarted.revision, false)).toMatchObject({ body:{ stage:"paused" } });
  expect(await change(paused.revision, true)).toMatchObject({ status:409, body:{ stage:"stale" } });
  expect((await status()).body).toMatchObject({ state:"paused" });
});

it.each([false, true])("failed starts preserve the prior enabled=%s intent across reload", async enabled => {
  const { owner, instance, open, closeScene } = await fixture();
  write(owner, { instance, resident, enabled });
  openRoom.mockRejectedValueOnce(Error("listen failed"));
  expect(await host.setEnabled(id, true)).toMatchObject({ state: "offline", reason: "disconnected" });
  expect(closeScene).toHaveBeenCalledOnce();
  expect(JSON.parse(readFileSync(owner, "utf8")).enabled).toBe(enabled);
  await host.dispose();
  host = new ActorHost(root, ensureEmaGlobalConfig({ dataRoot: root }), open);
  host.restore();
  await vi.advanceTimersByTimeAsync(0);
  expect(host.status(id).state).toBe(enabled ? "online" : "paused");
  expect(open).toHaveBeenCalledTimes(enabled ? 2 : 1);
});

it.each(["pause", "newer", "replace"])("failed resume cannot undo a concurrent %s", async change => {
  const { owner, instance, role } = await fixture();
  write(owner, { instance, resident, enabled: false });
  const room = Promise.withResolvers<() => void>();
  openRoom.mockReturnValueOnce(room.promise);
  const resume = host.setEnabled(id, true);
  await vi.advanceTimersByTimeAsync(0);
  expect(openRoom).toHaveBeenCalledOnce();
  const pending = JSON.parse(readFileSync(owner, "utf8"));
  const pause = change === "pause" ? host.setEnabled(id, false) : undefined;
  if (change === "newer") write(owner, { ...pending, version: crypto.randomUUID() });
  if (change === "replace") {
    const next = crypto.randomUUID();
    write(join(role, ".creation.json"), { registered: true, instance: next, syncResult: { personaId: id } });
    write(owner, { ...pending, instance: next });
  }
  const current = readFileSync(owner);
  room.reject(Error("listen failed"));
  await Promise.all([resume, pause]);
  expect(readFileSync(owner)).toEqual(current);
  expect(host.status(id).state).toBe(change === "pause" ? "paused" : "offline");
});

it("drains Room on pause and retires the handle only when the resident loses its owner", async () => {
  const { dir, owner, instance, home, spaces, source, closeScene, role, grant } = await fixture({ managed: false });
  const close = vi.fn();
  openRoom.mockResolvedValueOnce(close);
  expect(host.status(id).state).toBe("unmanaged");
  expect(host.canEnrol(id)).toBe(false);
  write(owner, { instance, resident, enabled: false });
  expect(host.status(id).state).toBe("paused");
  expect(host.space(id)).toBe(spaces);
  expect(openRoom).not.toHaveBeenCalled();
  expect((await host.setEnabled(id, true)).state).toBe("online");
  const port = host.port(id)!;
  expect(port.source).toBe(source);
  expect(openRoom).toHaveBeenCalledWith(home, port);
  expect(existsSync(join(dir, "state"))).toBe(false);
  const binding = actorBinding(role, "default_project", "studio:chat", spaces)!;
  const snapshot = () => host.snapshot(binding, Date.now());
  const studio = await openStudio(port);
  const at = Math.trunc(Date.now()/1000);
  const receipt = {type:"record", ticket:actorDigest("studio:"+crypto.randomUUID()),
    action:"read_with", status:"completed"};
  // Even a plausible date is not the broker's to supply. A rejected frame
  // must not spend the ticket, nor may a later retry change its outcome.
  await studio.onEvent({...receipt, at});
  await studio.onEvent({...receipt, route:"other"});
  expect(snapshot()?.recorded?.events).toEqual([]);
  await studio.onEvent(receipt);
  await studio.onEvent({...receipt, action:"game_with"});
  expect(snapshot()?.body).toMatchObject({actor:id,source});
  expect(snapshot()?.recorded?.events).toMatchObject([{
    id:"room:"+receipt.ticket, at:at*1000, action:"join_reading", outcome:"completed",
  }]);
  const ctx = await resolveActorContext(id, dirname(role), { runtime: { actors: host } },
    { createSession: vi.fn(), run: vi.fn(), sessionResult: vi.fn() });
  const open = () => runActorSession(ctx.chat, {
    transport: "host", project: ctx.projectId, identity: ctx.identity, grant: ctx.installation()?.source,
  }, async active => ({ sessionId: active?.handle ?? crypto.randomUUID() }));
  const first = await open();
  first.commit(ctx.chat, () => {});
  expect((await host.setEnabled(id, false)).state).toBe("paused");
  expect(close).toHaveBeenCalledBefore(closeScene);
  expect(host.port(id)).toBeUndefined();
  await expect(openStudio(port)).rejects.toThrow("disconnected");
  await studio.onEvent({type:"record", ticket:actorDigest("studio:"+crypto.randomUUID()),
    action:"game_with", status:"completed"});
  expect(snapshot()?.recorded?.events).toMatchObject([{action:"join_reading"}]);
  expect(readArchiveCheckpoint(home)?.source).toBe(source);
  write(join(home, "resume.json"), {source:actorDigest("retired")});
  expect(snapshot()?.body).toBeUndefined();
  expect(snapshot()?.recorded?.events).toMatchObject([{action:"join_reading"}]);
  expect(JSON.parse(readFileSync(owner, "utf8"))).toEqual({ instance, resident, enabled: false, version:expect.any(String) });
  expect((await open()).result.sessionId).toBe(first.result.sessionId);
  rmSync(owner);
  expect(existsSync(grant)).toBe(true);
  expect(snapshot()).toBeUndefined();
  expect((await open()).result.sessionId).not.toBe(first.result.sessionId);
});

it("will not adopt an unbound, missing or replaced archive", async () => {
  const { owner, instance, home, grant, source } = await fixture({ managed: false });
  for (const name of [undefined, "../" + resident, resident + "/../" + resident, "ema-absent-life"]) {
    write(owner, { instance, enabled: true, resident: name });
    expect(host.status(id)).toEqual({ state: "offline", reason: "invalid_binding" });
  }
  expect(existsSync(join(root, ".local", "share", "ema-absent-life"))).toBe(false);
  write(owner, { instance, resident, enabled: true });
  const original = JSON.parse(readFileSync(grant, "utf8"));
  write(grant, { ...original, source: actorDigest("another") });
  expect(host.space(id)).toBeUndefined();
  write(grant, original);
  const resume = join(home, "resume.json");
  write(resume, { source: actorDigest("foreign") });
  expect(await host.setEnabled(id, true)).toEqual({ state: "offline", reason: "invalid_binding" });
  rmSync(resume);
  expect(await host.setEnabled(id, true)).toEqual({ state: "offline", reason: "invalid_binding" });
  write(resume, { source });
  const writer = join(home, "writer.sqlite");
  rmSync(writer);
  expect(await host.setEnabled(id, true)).toEqual({ state: "offline", reason: "invalid_binding" });
  expect(existsSync(writer)).toBe(false);
  expect(openRoom).not.toHaveBeenCalled();
});

it("releases the writer if Room fails and revokes the old port if the resident changes", async () => {
  const { owner, instance, closeScene } = await fixture();
  openRoom.mockRejectedValueOnce(Error("listen failed"));
  host.restore();
  await vi.waitFor(() => expect(closeScene).toHaveBeenCalledOnce());
  expect(host.status(id)).toEqual({ state: "offline", reason: "disconnected" });
  expect(host.port(id)).toBeUndefined();
  const close = vi.fn();
  openRoom.mockImplementationOnce(async () => {
    expect(host.status(id).state).toBe("starting");
    return close;
  });
  expect((await host.setEnabled(id, true)).state).toBe("online");
  const port = host.port(id)!;
  const peer = {client:crypto.randomUUID(), send:vi.fn(), close:vi.fn()};
  const live = await port.open(peer);
  write(owner, { instance, resident: "ema-changed-life", enabled: true });
  expect(host.port(id)).toBeUndefined();
  await expect(openStudio(port)).rejects.toThrow("disconnected");
  await live.onEvent({type:"record", ticket:actorDigest("studio:"+crypto.randomUUID()),
    action:"read_with", status:"completed"});
  expect(peer.close).toHaveBeenCalledWith("disconnected");
  expect(peer.send).not.toHaveBeenCalled();
  await host.dispose();
  expect(close).toHaveBeenCalledOnce();
  expect(closeScene).toHaveBeenCalledTimes(2);
});

it("never opens Room while the previous writer still holds the lease", async () => {
  const { home, role, spaces } = await fixture();
  const binding = actorBinding(role, "default_project", "studio:chat", spaces)!;
  const previous = new DatabaseSync(join(home, "writer.sqlite"));
  try {
    previous.exec("BEGIN IMMEDIATE");
    expect(await host.setEnabled(id, true)).toEqual({ state: "offline", reason: "busy" });
    previous.exec("ROLLBACK; BEGIN EXCLUSIVE");
    expect(host.snapshot(binding, Date.now())).toBeUndefined();
    expect(openRoom).not.toHaveBeenCalled();
  } finally { previous.close(); }
});

it.each(["online", "paused", "replaced"])("drains a failed writer before explicit resume: %s", async outcome => {
  const { owner, instance, open, closeScene, role } = await fixture();
  const drain = Promise.withResolvers<void>();
  openRoom.mockResolvedValueOnce(() => drain.promise);
  await host.setEnabled(id, true);
  const prior = host.port(id);
  const fail = open.mock.calls[0][3];
  fail();
  const during = host.status(id);
  const resume = host.setEnabled(id, true);
  try {
    await vi.advanceTimersByTimeAsync(0);
    expect(host.port(id)).toBeUndefined();
    expect(closeScene).not.toHaveBeenCalled();
    if (outcome === "paused") write(owner, { instance, resident, enabled: false });
    if (outcome === "replaced") {
      const replacement = crypto.randomUUID();
      write(join(role, ".creation.json"), { registered: true, instance: replacement, syncResult: { personaId: id } });
      write(owner, { instance: replacement, resident, enabled: true });
    }
  } finally { drain.resolve(); }
  const status = await resume;
  expect(status).toMatchObject(outcome === "replaced" ? { state: "offline", reason: "invalid_binding" } : { state: outcome });
  expect(during).toEqual({ state: "offline", reason: "disconnected" });
  fail(); // A late callback from the old scene cannot close its replacement.
  expect(!!host.port(id)).toBe(outcome === "online");
  expect(host.port(id)).not.toBe(prior);
  expect(closeScene).toHaveBeenCalledOnce();
  expect(openRoom).toHaveBeenCalledTimes(outcome === "online" ? 2 : 1);
});

it("reports a failed World connection, not corrupt storage", async () => {
  const { open } = await fixture();
  open.mockRejectedValue(Error("Child IPC disconnected"));
  expect(await host.setEnabled(id, true)).toEqual({ state: "offline", reason: "disconnected" });
  expect(openRoom).not.toHaveBeenCalled();
});
