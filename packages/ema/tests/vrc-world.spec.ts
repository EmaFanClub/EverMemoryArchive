import { describe, it, expect, vi } from "vitest";
import type { EmaCtx, EmaActor } from "../src/interfaces.js";
import { SimpleEmaRouter } from "../src/router.js";
import { VrcWorld, vrcWorldId } from "../src/worlds/vrc.js";

const actor: EmaActor = { agentId: "companion", id: "a", name: "a", session: "s" };
const ctx = () => ({ router: new SimpleEmaRouter() }) as EmaCtx;
const key = "wrld_00000000-0000-0000-0000-000000000001";
describe("vrc world / foreground home entry", () => {
  it("mounts a read-only status; an actor cannot launch, confirm home or bind another companion", async () => {
    const c = ctx(),
      w = new VrcWorld(actor.agentId);
    const handle = w.start(c);
    expect(await c.router.read("/world/vrc/status")).toMatchObject({
      phase: "idle",
      homeConfirmed: false,
    });
    expect(() => w.interact(c, { ...actor, agentId: "wrong" }, "home")).toThrow();
    expect(() => w.interact(c, actor, "home", "confirm")).toThrow();
    const request = w.interact(c, actor, "home");
    expect(w.status().phase).toBe("requested");
    expect(() => w.interact(c, actor, "home")).toThrow();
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
    expect(() => w.interact(c, actor, key, "save-local")).toThrow();
    expect(w.share("https://vrchat.com/home/launch?worldId=" + key + "&instanceId=PRIVATE")).toBe(
      key,
    );
    expect(w.share("https://vrchat.com/home/world/" + key)).toBe(key);
    w.interact(c, actor, key, "save-local");
    w.interact(c, actor, key, "save-local");
    expect(w.status()).toMatchObject({ localFavorites: 1, phase: "idle" });
    expect(w.listParts()).toHaveLength(1);
    expect(JSON.stringify(w.listParts())).not.toContain("PRIVATE");
    expect(() => w.interact(c, actor, key, "join")).toThrow();
    for (const raw of [
      "https://vrchat.com.evil.invalid/home/world/" + key,
      "file:///home/world/" + key,
      "https://user@vrchat.com/home/world/" + key,
      "--profile=0",
      key + "?a",
      "https://vrchat.com/home/world/garbage",
    ]) {
      expect(vrcWorldId(raw)).toBeUndefined();
    }
  });
});
