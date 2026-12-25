import { expect, it, vi } from "vitest";
import { mkdtempDisposableSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { ensureEmaGlobalConfig, type EmaInput } from "@prism-shadow/EverMemoryArchive";
import { WorldProcess } from "../src/world-client.js";
import { RoomProcess } from "../src/children.js";
import type { CompanionRuntime } from "../src/services/companion-runtime.js";

const entry = (id: string) => ({
  worldId: id, displayName: id, contributionId: id,
  moduleUrl: new URL("./fixtures/" + id + ".mjs", import.meta.url).href,
});

it("hosts two adapters in one child; dispatch, stream cancellation and ACKs go to the owner", async () => {
  const root = mkdtempDisposableSync(join(tmpdir(), "ema-child-"));
  const world = new WorldProcess();
  const { configPath } = ensureEmaGlobalConfig({ dataRoot: root.path });
  const bind = vi.fn(), posted = vi.fn(), release = vi.fn(), media = vi.fn(async () => ({updatedInPlace: true}));
  const host = {
    // Re-enter the child while servicing an incoming call. No per-direction serial queue.
    async dispatchToCompanion() {
      const { pid } = await world.router.read<{pid: number}>("/world/web");
      return { personaId: "example", replyText: String(pid), handledByAgent: true };
    },
    enrichPendingMessage: media,
    perceptionFor: () => ({
      observe: () => ({ bind, supersede: vi.fn(), release }),
      available: () => true,
      prepare: async () => ({valid: () => true, posted}),
    }),
  };
  world.router.serve("/world/memory/fixture", () => ({ pid: process.pid }));
  try {
    await world.start({ dataRoot: root.path, configPath, entries: [entry("qqbot"),entry("web")] }, host as unknown as CompanionRuntime);
    const { pid, parent } = await world.router.read<{pid: number; parent: number}>("/world/qqbot/status");
    expect(parent).toBe(process.pid);
    expect(pid).not.toBe(parent);
    expect(await world.router.read("/world/memory/fixture")).toEqual({ pid: parent });
    expect(await world.router.read("/world/qqbot/incoming")).toMatchObject({
      reply: { replyText: String(pid), handledByAgent: true }, media: { updatedInPlace: true },
    });
    expect(media).toHaveBeenCalledTimes(1);
    const [message] = await world.adapters.get("qqbot")!.ensureBatchFacesEnriched!([{} as EmaInput]);
    expect(bind.mock.calls[0][0]).toBe((message.metadata!.recentGroupContext as object[])[0]);
    expect(await world.router.read("/world/qqbot/ack")).toBe(true);
    expect(posted).toHaveBeenCalledTimes(1);
    expect(release).toHaveBeenCalledTimes(1);

    const web = world.adapters.get("web")!;
    await web.setDefaultPersona!("example");
    expect(await web.setupStatus!()).toMatchObject({defaultBinding: {personaId: "example"}});
    await world.recordStudioTurn({personaId: "example", personaName: "Test", userText: "x", companionText: "y", timestamp: 1});
    const bytes = Uint8Array.of(0, 255, 196, 128, 10);
    const response = await world.router.app.request("/world/web/bytes", {method: "POST", body: bytes});
    expect(response.status).toBe(201);
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(bytes);
    const stream = await world.router.app.request("/world/web/events");
    expect(stream.headers.get("content-type")).toBe("text/event-stream");
    const reader = stream.body!.getReader();
    expect(new TextDecoder().decode((await reader.read()).value)).toBe("data: open\n\n");
    await reader.cancel();
    expect(await world.router.read("/world/web")).toMatchObject({pid, cancelled: true, turn: {userText: "x"}});
    await world.dispose();
    expect(() => process.kill(pid, 0)).toThrow();
    expect((await world.router.app.request("/world/web")).status).toBe(503);
  } finally { await world.dispose(); root.remove(); }
});

it("rejects failed boot and drops pending calls on an unexpected exit, without retrying", async () => {
  const root = mkdtempDisposableSync(join(tmpdir(), "ema-failed-"));
  const world = new WorldProcess(), other = new WorldProcess();
  const {configPath} = ensureEmaGlobalConfig({dataRoot: root.path});
  const opts = { configPath, dataRoot: root.path };
  try {
    await expect(world.start({ ...opts, entries: [{...entry("web"),worldId:"wrong"}] }, {} as never))
      .rejects.toThrow("Invalid installed World");
    await other.start({ ...opts, entries: [entry("web")] }, {} as never);
    await expect(other.router.read("/world/web/exit")).rejects.toThrow(/disconnected/);
    expect(other.adapters.size).toBe(0);
    expect((await other.ownerRequest("web", new Request("http://localhost/"))).status).toBe(503);
    expect((await other.router.app.request("/world/web")).status).toBe(503);
  } finally { await Promise.all([world.dispose(), other.dispose()]); root.remove(); }
});

it("uses the same WorldAccess for a paired Room and the owner's real adapter", async () => {
  using root = mkdtempDisposableSync(join(tmpdir(), "ema-room-world-"));
  const world = new WorldProcess(), room = new RoomProcess(world);
  const bind = vi.spyOn(world, "bindRoom");
  const { configPath } = ensureEmaGlobalConfig({ dataRoot: root.path });
  const real = { worldId: "real", displayName: "Real", contributionId: "real", installation: "test-real",
    moduleUrl: new URL("../../ema-real-world/dist/index.js", import.meta.url).href };
  try {
    await world.start({ configPath, dataRoot: root.path, entries: [entry("qqbot"), real] }, {} as never);
    expect([...world.adapters.keys()]).toEqual(["channel", "qqbot", "real"]);
    const owner = await world.ownerRequest("real", new Request("http://localhost/configure", {
      method: "POST", headers: {"x-ema-reality": "owner", "content-type": "application/json"},
      body: JSON.stringify({zone: "UTC", mode: "manual", condition: "snow", temperature: 4, humidity: 65}),
    }));
    expect(owner.status).toBe(200);
    const {pid, parent} = await world.router.read<{pid: number; parent: number}>("/world/qqbot/status");
    const args = [fileURLToPath(new URL("./fixtures/room.mjs", import.meta.url)), "0"];
    const plan = {cwd: root.path, args, env: {ELECTRON_RUN_AS_NODE: "1"}, reality: "paired"};
    await Promise.all([room.start(plan, 0), room.start(plan, 0)]);
    expect(bind).toHaveBeenCalledTimes(1);
    const [[child]] = bind.mock.calls;
    expect(new Set([pid, parent, child.pid]).size).toBe(3);
    expect(parent).toBe(process.pid);
    const probe = (op = "read") => new Promise(resolve => {
      function receive(message: {frame?: unknown; parent?: number}) {
        if (!message.frame) return;
        child.off("message", receive);
        resolve(message);
      }
      child.on("message", receive);
      child.send({probe: {op, fields: ["weather"], action: "allow", world: "other"}});
    });
    expect(await probe()).toEqual({parent, frame: {connected: true, permissions: {}, data: {}}});
    expect(await probe("request")).toMatchObject({frame: {permissions: {weather: "pending"}}});
    const rules = await world.access.list();
    expect(rules).toMatchObject([{world: "hd0", provider: "real", scope: "weather", state: "pending"}]);
    await world.access.decide(rules[0].id, "allow");
    expect(await probe()).toEqual({parent, frame: {connected: true, permissions: {weather: "granted"},
      data: {weather: {condition: "snow", source: "manual"}}}});
    await world.access.decide(rules[0].id, "revoke");
    expect(await probe()).toEqual({parent, frame: {connected: true, permissions: {weather: "revoked"}, data: {}}});
    await room.dispose();
    expect(() => process.kill(child.pid!, 0)).toThrow();
    expect(await world.access.list()).toEqual([]);
    expect(await world.router.read("/world/qqbot/status")).toMatchObject({pid, parent});
    await world.dispose();
    expect(() => process.kill(pid, 0)).toThrow();
  } finally { await Promise.all([room.dispose(), world.dispose()]); }
});
