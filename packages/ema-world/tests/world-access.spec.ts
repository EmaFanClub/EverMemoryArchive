import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { SqliteWorldStore } from "../src/worlds/sqlite-store.js";
import { WorldAccess, type AccessOperation, type WorldAccessPort } from "../src/world-access.js";
import { AccessStore } from "../src/access-store.js";
import { createWorldHub } from "../src/world-hub.js";
import type { EmaWorld } from "../src/interfaces.js";

const releases: Array<() => void> = [];
afterEach(() => {
  while (releases.length) releases.pop()!();
});
const temp = () => {
  const dir = mkdtempSync(join(tmpdir(), "world-access-"));
  releases.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};
const ops: AccessOperation[] = [
  { scope: "track", label: "曲名", kind: "read", persistent: true },
  { scope: "queue", label: "播放队列", kind: "read" },
  { scope: "skip", label: "下一首", kind: "control", persistent: true },
];
function rig(
  dir: string,
  options: { owner?: string; project?: string; source?: string; installation?: string } = {},
) {
  const file = join(dir, "access.sqlite");
  let now = 10,
    source = options.source ?? "device a";
  const service = new WorldAccess({
    partition: { file, owner: options.owner ?? "user", project: options.project ?? "one" },
    now: () => now,
  });
  releases.push(() => service.dispose());
  const mount = service.mount("room", { installation: options.installation ?? "room-v1" });
  const player = service.mount("turntable", { installation: "player-v1" });
  const device = player.port.provide(ops, {
    source: () => source,
    read: () => ({ track: "fictitious title", queue: 5, owner: "private", skip: 4 }),
    perform: (scope, input, check) => {
      check();
      return { scope, input };
    },
  });
  const row = (s = "track") => service.list().find((r) => r.scope === s)!;
  const request = (scopes = ["track"]) => mount.port.request("turntable", scopes, "for the player");
  return {
    file,
    service,
    row,
    request,
    device,
    port: mount.port,
    mount,
    advance: () => {
      now += 900000;
    },
    replace: () => {
      source = "device b";
      device.changed();
    },
  };
}
describe("Shared World permissions", () => {
  it("defaults to no data, deduplicates and scopes data by requester, operation and kind", async () => {
    const { service, request, port, row } = rig(temp());
    expect(Object.isFrozen(port)).toBe(true);
    expect(port).not.toHaveProperty("decide");
    expect((await port.read("turntable")).data).toEqual({});
    expect(() => request(["track", "bad"])).toThrow();
    expect(service.list()).toHaveLength(0);
    request(["track", "queue", "skip"]);
    request();
    expect(service.list()).toHaveLength(3);
    service.decide(row().id, "allow", "always");
    expect((await port.read("turntable")).data).toEqual({ track: "fictitious title" });
    expect((await port.read("turntable", ["queue"])).data).toEqual({});
    const stranger = service.mount("hall", { installation: "hall-v1" }).port;
    expect((await stranger.read("turntable")).data).toEqual({});
    await expect(port.perform("turntable", "skip")).rejects.toThrow();
    for (const op of ["queue", "skip"])
      expect(() => service.decide(row(op).id, "allow", "always")).toThrow();
    service.decide(row("skip").id, "allow", 0);
    expect(await port.perform("turntable", "skip", 2)).toEqual({ scope: "skip", input: 2 });
    expect((await port.read("turntable")).data).not.toHaveProperty("skip");
  });
  it("only durable consent survives restart, source changes invalidate it; data not saved", async () => {
    const dir = temp(),
      a = rig(dir);
    a.request(["track", "queue"]);
    a.service.decide(a.row().id, "allow", 0);
    a.service.decide(a.row().id, "allow", "always");
    a.service.decide(a.row("queue").id, "allow", 0);
    a.service.dispose();
    const b = rig(dir);
    expect((await b.port.read("turntable")).data).toEqual({ track: "fictitious title" });
    expect(b.row("queue")).toBeUndefined();
    const bytes = readFileSync(b.file).toString("utf8");
    for (const secret of ["for the player", "device a", "fictitious title"])
      expect(bytes).not.toContain(secret);
    b.replace();
    expect((await b.port.read("turntable")).data).toEqual({});
    expect(b.row().state).toBe("revoked");
    b.service.dispose();
    const c = rig(dir);
    c.request();
    expect(c.row().state).toBe("revoked");
    c.service.decide(c.row().id, "reset");
    c.request();
    expect(c.row().state).toBe("pending");
  });
  it("does not grant to a new project, owner or replacement installation", async () => {
    const dir = temp(),
      a = rig(dir);
    a.request();
    a.service.decide(a.row().id, "allow", "always");
    a.service.dispose();
    for (const options of [{ project: "new" }, { owner: "new" }, { installation: "room-v2" }]) {
      const b = rig(dir, options);
      expect((await b.port.read("turntable")).data).toEqual({});
      b.service.dispose();
    }
  });
  it("sees revocation from another instance, even when provider disconnected", async () => {
    const dir = temp();
    const a = rig(dir),
      b = rig(dir);
    a.request();
    b.request();
    const stale = b.row().id;
    a.service.decide(a.row().id, "allow", "always");
    expect(() => b.service.decide(stale, "allow", "always")).toThrow();
    expect((await b.port.read("turntable")).data).toHaveProperty("track");
    a.device.dispose();
    expect(a.row().available).toBe(false);
    a.service.decide(a.row().id, "revoke");
    expect((await b.port.read("turntable")).data).toEqual({});
    expect(b.row().state).toBe("revoked");
  });
  it("rejects obsolete dialogs, expiry, repeated requests after a refusal, and stale ports", async () => {
    const a = rig(temp());
    a.request();
    const stale = a.row().id;
    a.replace();
    expect(() => a.service.decide(stale, "allow", 900)).toThrow();
    a.service.decide(a.row().id, "allow", 900);
    a.advance();
    expect((await a.port.read("turntable")).permissions.track).toBe("expired");
    a.request();
    a.service.decide(a.row().id, "deny");
    a.request();
    expect(a.row().state).toBe("denied");
    a.mount.dispose();
    expect(a.port.status("turntable").connected).toBe(false);
    const unbound = a.service.mount("room").port;
    unbound.request("turntable", ["track"], "view");
    expect(() => a.service.decide(a.row().id, "allow", "always")).toThrow();
  });
  it("drops in-flight reads and rechecks before committing a control operation", async () => {
    const s = new WorldAccess(),
      port = s.mount("room").port;
    let finish!: () => void;
    const wait = new Promise<void>((r) => {
      finish = r;
    });
    let calls = 0;
    s.mount("music").port.provide(ops, {
      source: () => "speaker",
      read: async () => {
        await wait;
        return { track: 1 };
      },
      perform: async (_scope, _input, check) => {
        await wait;
        check();
        calls++;
      },
    });
    port.request("music", ["track", "skip"], "preview");
    for (const r of s.list()) s.decide(r.id, "allow", 0);
    const read = port.read("music"),
      write = port.perform("music", "skip");
    for (const r of s.list()) s.decide(r.id, "revoke");
    finish();
    await expect(write).rejects.toThrow("grant lost");
    expect((await read).data).toEqual({});
    expect(calls).toBe(0);
    s.dispose();
  });
  it("binds separate ports before World.start and shares neither decisions nor ports across projects", async () => {
    const dataDir = temp();
    const prepare = () => ({ dataDir });
    let port!: WorldAccessPort;
    const room: EmaWorld = {
      start(ctx) {
        port = ctx.access!;
        port.request("music", ["track"], "speaker");
        return { dispose() {} };
      },
      interact() {
        throw Error();
      },
    };
    const music: EmaWorld = {
      start(ctx) {
        expect(ctx.access).not.toBe(port);
        return ctx.access!.provide(ops, { source: () => "speaker", read: () => ({ track: 1 }) });
      },
      interact() {
        throw Error();
      },
    };
    const opts = {
      accessOwner: { owner: "myself", project: "one" },
      extraWorlds: [
        { worldId: "room", world: room, installation: "room-v1" },
        { worldId: "music", world: music, installation: "music-v1", operations: ops },
      ],
    };
    const hub = createWorldHub(opts, prepare);
    releases.push(() => hub.dispose());
    expect(hub.access.list()).toHaveLength(1);
    hub.access.decide(hub.access.list()[0].id, "allow", "always");
    expect((await port.read("music")).data).toEqual({ track: 1 });
    const old = port;
    hub.dispose();
    const other = createWorldHub({ ...opts, accessOwner: { owner: "another", project: "one" } }, prepare);
    releases.push(() => other.dispose());
    expect(await port.read("music")).toMatchObject({ permissions: { track: "pending" }, data: {} });
    other.dispose();
    const next = createWorldHub(opts, prepare);
    releases.push(() => next.dispose());
    expect((await old.read("music")).connected).toBe(false);
    expect((await port.read("music")).data).toEqual({ track: 1 });
    expect(next.listFormattedRoutes().some((r) => r.prefix.includes("access"))).toBe(false);
  });
  it("never replaces or removes another scope when grant IDs collide", () => {
    const store = new AccessStore({ file: join(temp(), "access.sqlite"), owner: "user", project: "one" });
    releases.push(() => store.close());
    const old = {
      id: "a",
      world: "room",
      provider: "turntable",
      scope: "track",
      binding: "player",
      state: "granted",
    } as const;
    const track = { ...old, id: "b" },
      queue = { ...old, id: "c", scope: "queue" };
    store.set(old, undefined);
    store.set(track, old.id);
    store.set(queue, undefined);
    expect(() => store.set(old, old.id)).toThrow("stale decision");
    const collision = { ...track, id: queue.id };
    expect(() => store.set({ ...collision, scope: "skip" }, undefined)).toThrow("stale decision");
    expect(() => store.set(collision, track.id)).toThrow("stale decision");
    expect(() => store.set(collision, track.id, true)).toThrow("stale decision");
    expect(() => store.set(collision, queue.id, true)).toThrow("stale decision");
    expect(new Set(store.list())).toEqual(new Set([track, queue]));
    const revoked = { ...track, state: "revoked" } as const;
    store.set(revoked, track.id);
    expect(() => store.set(track, revoked.id)).toThrow("stale decision");
  });
});

it("supports refunding passive reply window and daily quota on pre-send failure", () => {
  const store = new SqliteWorldStore(":memory:", "qqbot");
  try {
    const now = Date.now();
    store.recordReplyWindow("qqbot:c2c:u1", "msg-1", 60_000, now, { maxReplies: 1 });
    const claimed = store.consumeReplyWindow("qqbot:c2c:u1", now, "msg-1");
    expect(claimed?.msgSeq).toBe(1);
    expect(store.consumeReplyWindow("qqbot:c2c:u1", now, "msg-1")).toBeNull();
    store.refundReplyWindow("qqbot:c2c:u1", "msg-1", 1);
    expect(store.consumeReplyWindow("qqbot:c2c:u1", now, "msg-1")?.msgSeq).toBe(1);

    expect(store.reserveDailyQuota("qqbot:app1", "2026-12-10", 1)).toBe(true);
    expect(store.reserveDailyQuota("qqbot:app1", "2026-12-10", 1)).toBe(false);
    store.refundDailyQuota("qqbot:app1", "2026-12-10");
    expect(store.reserveDailyQuota("qqbot:app1", "2026-12-10", 1)).toBe(true);
  } finally {
    store.close();
  }
});
