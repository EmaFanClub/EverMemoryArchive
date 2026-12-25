import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import {
  EmaMediaScratchpad,
  ensureEmaGlobalConfig,
  updateEmaWorldConfig,
} from "@prism-shadow/EverMemoryArchive";
import { createCompanionRuntime } from "../src/services/companion-runtime.js";

it("a stale explicit QQ binding cannot put a group message in the default actor's inbox", async () => {
  const dataRoot = mkdtempSync(join(tmpdir(), "ema-qq-binding-"));
  const emaConfig = ensureEmaGlobalConfig({ dataRoot });
  for (const actor of ["default-actor", "group-actor"]) {
    mkdirSync(join(emaConfig.personasDir, actor));
  }
  // Inspect the real queue without releasing its debounce timer to a live agent.
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const runtime = createCompanionRuntime({
    dataRoot,
    emaConfig,
    getWorldHub: () => undefined,
    mountedWorlds: new Map(),
    mediaScratchpad: new EmaMediaScratchpad({ dir: join(dataRoot, "scratchpad") }),
  });
  try {
    const send = (messageId: string, preferredPersonaId?: string) =>
      runtime.dispatchToCompanion({
        worldId: "qqbot",
        channelId: "qqbot:group:room-b",
        senderName: "fixture",
        content: "fixture input",
        messageId,
        preferredPersonaId,
      });
    expect(await send("unbound")).toBeNull();
    updateEmaWorldConfig(emaConfig.configPath, (world) => {
      world.bindings = { qqbot: "default-actor" };
      world.qqbot = { default_persona: "default-actor" };
    });
    expect(await send("stale-override", "deleted-actor")).toBeNull();
    expect(runtime.inputBatcher.peekPending()).toEqual([]);
    expect(runtime.channelLastPersona.size).toBe(0);
    expect(await send("empty", " ")).toMatchObject({ personaId: "default-actor" });
    expect(await send("absent")).toMatchObject({ personaId: "default-actor" });
    expect(await send("override", "group-actor")).toMatchObject({ personaId: "group-actor" });

    updateEmaWorldConfig(emaConfig.configPath, (world) => {
      world.bindings = { qqbot: "deleted-actor" };
    });
    expect(await send("stale-binding")).toBeNull();
    const pending = runtime.inputBatcher.peekPending();
    expect(pending.map(item => item.id).sort()).toEqual(["absent", "empty", "override"]);
    expect(pending.every(item => item.senderName === "fixture" && !item.senderId)).toBe(true);
  } finally {
    runtime.dispose();
    vi.useRealTimers();
    rmSync(dataRoot, { recursive: true, force: true });
  }
});
