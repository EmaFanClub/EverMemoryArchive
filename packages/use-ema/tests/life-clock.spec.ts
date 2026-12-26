import { mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { actorDigest, actorFrame, type ActorBinding } from "@prism-shadow/EverMemoryArchive";
import { openScene } from "./hd0.js";
import { startActor } from "../dist/life-runtime/life/managed.mjs";

const now = 1800000000;
let home: string, binding: ActorBinding;
let stop: (() => Promise<void>) | undefined;
const file = () => join(home, "resume.json");
const read = () => JSON.parse(readFileSync(file(), "utf8"));
const decision = vi.fn(async () => ({ plan: { action: "brew", seconds: 3600, revision: 0 } }));
async function boot(decide = decision as () => ReturnType<typeof decision>) {
  stop = await startActor(home, binding, decide, () => true, () => {}, (reason: string) => { throw Error(reason); }, openScene);
}
beforeEach(() => {
  vi.useFakeTimers({ now: now * 1000 });
  decision.mockClear();
  home = mkdtempSync(join(tmpdir(), "life-clock-"));
  binding = { privateDir: home, directory: home, source: actorDigest(home), persona: "iris",
    key: actorDigest(home), space: "studio:chat", project: "default_project" };
});
afterEach(async () => {
  await stop?.();
  stop = undefined;
  vi.useRealTimers();
  rmSync(home, { recursive: true, force: true });
});

it("ends the lease once after restart; a heartbeat is neither a decision nor a receipt", async () => {
  await boot();
  await vi.advanceTimersByTimeAsync(6000);
  expect(read().dwelling.current.id).toBe("brew");
  expect(actorFrame(binding).recorded).toBeUndefined();
  await stop!();
  await boot();
  await vi.advanceTimersByTimeAsync(47000);
  expect(read().dwelling.cups).toEqual([0, 150]);
  await stop!();
  await boot();
  await vi.advanceTimersByTimeAsync(180000);
  expect(actorFrame(binding).recorded?.events.map(e => e.action)).toEqual(["brew"]);
  expect(actorFrame(binding).current?.place).toBe("table");
  expect(decision).toHaveBeenCalledTimes(1);
  expect(read().next).toBe(now + 3605);
});

it("does not reuse a receipt id from a previously managed writer or reset a missing checkpoint", async () => {
  await boot();
  await stop!();
  const {habitat, dwelling} = read();
  const world = {habitat, dwelling};
  world.habitat.revision = 2;
  const job = { id: "brew", start: now - 60, end: now - 12, key: 3 };
  world.dwelling.current = job;
  writeFileSync(file(), JSON.stringify({ ...world, next: now + 900, pending: false, activity: "resting",
    history: [], errors: 0 }));
  writeFileSync(join(home, "continuous-life.json"), JSON.stringify({ v: 1, actor: "iris", space: binding.space,
    source: binding.source, asOf: now * 1000, truncated: false, events: [
      { id: "life:2", world: "life", startedAt: (now - 100) * 1000, at: (now - 90) * 1000,
        action: "move", outcome: "completed", participant: "self" },
    ] }), { mode: 0o600 });
  await boot();
  await stop!();
  stop = undefined;
  unlinkSync(file());
  await expect(boot()).rejects.toThrow("storage");
  expect(actorFrame(binding).recorded?.events.map(e => e.id)).toEqual(["life:2", "life:3"]);
  expect(decision).not.toHaveBeenCalled();
});

it("rejects a late answer even after a new owner takes over; an interrupted turn is not replayed", async () => {
  const pending = Promise.withResolvers<Awaited<ReturnType<typeof decision>>>();
  await boot(() => pending.promise);
  await vi.advanceTimersByTimeAsync(5000);
  expect(read().pending).toBe(true);
  const closing = stop!();
  await expect(boot()).rejects.toThrow("busy");
  pending.resolve({ plan: { action: "brew", seconds: 60, revision: 0 } });
  await closing;
  await boot();
  await vi.advanceTimersByTimeAsync(299000);
  expect(decision).not.toHaveBeenCalled();
  expect(read().dwelling.current).toBeNull();
  expect(actorFrame(binding).recorded).toBeUndefined();
  expect(read().next).toBe(now + 305);
});
