import { describe, it, expect, vi } from "vitest";
import type { WorldCaller, EmaCtx } from "@prism-shadow/ema-world/interfaces.js";
import { SimpleEmaRouter } from "@prism-shadow/ema-world/router.js";
import { EmaWorldVrcPlugin, createWorld } from "../src/index.js";
import { VrcWorld, vrcWorldId } from "../src/vrc.js";

const caller: WorldCaller = { agentId: "companion", id: "a", name: "a", session: "s" };
const ctx = () => ({ router: new SimpleEmaRouter() }) as EmaCtx;
const key = "wrld_00000000-0000-0000-0000-000000000001";
describe("vrc world / foreground home entry", () => {
  it("only mounts for the assigned caller, who cannot launch or confirm home", async () => {
    const plugin = new EmaWorldVrcPlugin();
    const get = vi.fn().mockReturnValueOnce({ agentId: " " }).mockReturnValue({ agentId: " " + caller.agentId + " " });
    Object.assign(plugin, { pluginConfig: { get } });
    expect(plugin.world()).toBeUndefined();
    expect(() => createWorld({})).toThrow();
    const source = plugin.world()!;
    expect(get).toHaveBeenCalledWith("ema-world-vrc");
    expect(source.moduleUrl).toMatch(/^file:/);
    const c = ctx(), w = createWorld(source);
    const handle = w.start(c);
    expect(await c.router.read("/world/vrc/status")).toMatchObject({
      phase: "idle",
      homeConfirmed: false,
    });
    expect(() => w.interact(c, { ...caller, agentId: "wrong" }, "home")).toThrow();
    expect(() => w.interact(c, caller, "home", "confirm")).toThrow();
    const request = w.interact(c, caller, "home");
    expect(w.status().phase).toBe("requested");
    expect(() => w.interact(c, caller, "home")).toThrow();
    request.dispose();
    expect(w.status().phase).toBe("idle");
    handle.dispose();
    expect(c.router.listRoutes()).toHaveLength(0);
  });
  it("starting a process is not a login and a login screen is not a room", async () => {
    const w = new VrcWorld("a"),
      ticket = w.requestHome(),
      transport = vi.fn(async () => true);
    expect(w.observed(ticket, "home")).toBe(false);
    await w.openHome(ticket, transport);
    expect(w.status()).toMatchObject({ phase: "client_running", homeConfirmed: false });
    expect(await w.openHome(ticket, transport)).toBe(false);
    expect(transport).toHaveBeenCalledTimes(1);
    expect(w.observed(ticket, "login")).toBe(true);
    expect(w.status()).toMatchObject({ phase: "login_required", homeConfirmed: false });
    w.observed(ticket, "home");
    expect(w.status().homeConfirmed).toBe(true);
    w.observed(ticket, "closed");
    expect(w.status().phase).toBe("idle");
    expect(w.observed(ticket, "home")).toBe(false);
  });
  it("rejects stale callbacks, duplicate starts and failed launcher receipts", async () => {
    const w = new VrcWorld("a"),
      t = w.requestHome();
    let resolve!: (value: boolean) => void;
    const p = w.openHome(
      t,
      () =>
        new Promise((ok) => {
          resolve = ok;
        }),
    );
    expect(w.status().phase).toBe("starting");
    expect(await w.openHome(t, async () => true)).toBe(false);
    t.dispose();
    const next = w.requestHome();
    resolve(true);
    expect(await p).toBe(false);
    expect(w.observed(t, "home")).toBe(false);
    expect(w.status().phase).toBe("requested");
    expect(
      await w.openHome(next, async () => {
        throw Error("private");
      }),
    ).toBe(false);
    expect(w.status().phase).toBe("unavailable");
    expect(w.observed(next, "home")).toBe(false);
  });
  it("keeps only an explicitly shared world id; no instance credentials, favorites API or join", () => {
    const w = new VrcWorld("companion"),
      c = ctx();
    expect(() => w.interact(c, caller, key, "save-local")).toThrow();
    const home = new URL("https://vrchat.com/home/");
    const launch = new URL("launch", home);
    launch.searchParams.set("worldId", key);
    launch.searchParams.set("instanceId", "PRIVATE");
    const world = new URL("world/" + key, home);
    expect(w.share(launch.href)).toBe(key);
    expect(w.share(world.href)).toBe(key);
    expect(vrcWorldId(world.href + "/")).toBe(key);
    w.interact(c, caller, key, "save-local");
    w.interact(c, caller, key, "save-local");
    expect(w.status()).toMatchObject({ localFavorites: 1, phase: "idle" });
    expect(w.listParts()).toHaveLength(1);
    expect(JSON.stringify(w.listParts())).not.toContain("PRIVATE");
    expect(() => w.interact(c, caller, key, "join")).toThrow();
    const impostor = new URL(world);
    impostor.hostname += ".evil.invalid";
    const credentials = new URL(world);
    credentials.username = "user";
    for (const raw of [
      impostor.href,
      new URL(world.pathname, "file:///").href,
      credentials.href,
      "--profile=0",
      key + "?a",
      new URL("world/garbage", home).href,
      new URL("world/garbage" + launch.search, home).href,
      new URL("launch/extra" + launch.search, home).href,
      new URL("other" + launch.search, home).href,
    ]) {
      expect(vrcWorldId(raw)).toBeUndefined();
    }
  });
});
