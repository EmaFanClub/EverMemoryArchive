import { expect, it, vi } from "vitest";
import { mkdtempDisposableSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ensureEmaGlobalConfig, type EmaInput } from "@prism-shadow/EverMemoryArchive";
import { WorldProcess } from "../src/world-client.js";
import type { CompanionRuntime } from "../src/services/companion-runtime.js";

const entry = (id: string) => ({
  worldId: id, displayName: id, contributionId: id,
  moduleUrl: new URL("./fixtures/" + id + ".mjs", import.meta.url).href,
});

it("hosts two adapters in one child; dispatch, stream cancellation and ACKs go to the owner", async () => {
  const root = mkdtempDisposableSync(join(tmpdir(), "ema-child-"));
  const world = new WorldProcess();
  const { configPath } = ensureEmaGlobalConfig({ dataRoot: root.path });
  const bind = vi.fn(), posted = vi.fn(), media = vi.fn(async () => ({updatedInPlace: true}));
  const host = {
    // Re-enter the child while servicing an incoming call. No per-direction serial queue.
    async dispatchToCompanion() {
      const { pid } = await world.router.read<{pid: number}>("/world/web");
      return { personaId: "example", replyText: String(pid), handledByAgent: true };
    },
    enrichPendingMessage: media,
    perceptionFor: () => ({
      observe: () => ({ bind, supersede: vi.fn() }),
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
    expect(other.routes).toBeUndefined();
    expect((await other.router.app.request("/world/web")).status).toBe(503);
  } finally { await Promise.all([world.dispose(), other.dispose()]); root.remove(); }
});
