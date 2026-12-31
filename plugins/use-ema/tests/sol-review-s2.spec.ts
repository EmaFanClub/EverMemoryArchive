import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadOrCreateCognitiveState, saveCognitiveState } from "@prism-shadow/ema-persona/state.js";
import { SimpleEmaRouter } from "@prism-shadow/ema-world/router.js";
import { publicSpeech } from "@prism-shadow/ema-action/public-speech.js";
import { syncCompanionAgentState } from "@prism-shadow/ema-persona/sync.js";
import { updateEmaWorldConfig } from "@prism-shadow/ema-penguin/project-write.js";
import {
  createPersona,
  handleWorkbenchRequest,
  resolveEmaConfig,
  updatePersonaProfile,
} from "../src/module.js";
import { registerHubMemoryAndMemoRoutes } from "../src/routes/hub-memory-memo-routes.js";
import type { CompanionRuntime } from "../src/services/companion-runtime.js";
import { WorldProcess } from "../src/world-client.js";

describe("Sol-Review Wave S2 Reliability Regressions (plugins/use-ema)", () => {
  let tmpDir = "";
  let dataRoot = "";
  let personasDir = "";
  const router = new SimpleEmaRouter();
  const read = (id: string, resource: string) => router.app.request(`/world/memory/${resource}?persona=${id}`);

  beforeAll(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "use-ema-s2-"));
    dataRoot = path.join(tmpDir, "penguin-data");
    fs.mkdirSync(dataRoot, { recursive: true });
    const cfg = resolveEmaConfig({ dataRoot });
    registerHubMemoryAndMemoRoutes({ router }, { loadLatestConfig: () => cfg } as CompanionRuntime);
    personasDir = cfg.personasDir;
    fs.mkdirSync(personasDir, { recursive: true });
    createPersona({ id: "aoi-s2", name: "Aoi", owner: "Owner", summary: "Companion" }, personasDir, cfg);
  });

  afterAll(() => {
    if (tmpDir && fs.existsSync(tmpDir)) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("preserves trained cognitive-state L0/L1 memory index in AGENTS.md when updating persona profile", async () => {
    const cfg = resolveEmaConfig({ dataRoot });
    const personaDir = path.join(personasDir, "aoi-s2");
    const statePath = path.join(personaDir, "cognitive-state.json");

    const trainedState = loadOrCreateCognitiveState({ statePath, agentId: "aoi_s2", companionName: "Aoi" });
    trainedState.memoryIndex = [
      {
        sceneId: "scene-rain-1",
        order: 1,
        chapter: "ch-1",
        title: "Rainy Night Memory",
        setting: "Study",
        summary: "Shared tea while listening to rain.",
        innerOSArc: "Felt peaceful.",
        keyFacts: ["Loves oolong tea"],
        archiveRef: "archive://L0/scene-rain-1",
      },
    ];
    saveCognitiveState(statePath, trainedState);
    expect(fs.existsSync(statePath)).toBe(false);
    expect(fs.existsSync(path.join(personaDir, "cold-archive.sqlite"))).toBe(true);
    fs.writeFileSync(statePath, "{"); // A retired file cannot shadow the committed state.
    syncCompanionAgentState({
      personality: trainedState.personality,
      memoryIndex: trainedState.memoryIndex,
      l1MemoryIndex: trainedState.l1MemoryIndex,
      agentId: "aoi_s2",
      protagonistName: "Aoi",
      appDataDir: cfg.appDataDir,
      personaTomlPath: path.join(personaDir, "persona.toml"),
    });

    updatePersonaProfile({ id: "aoi-s2", displayName: "Aoi Updated" }, personasDir, cfg);

    const agentsMd = fs.readFileSync(
      path.join(cfg.appDataDir, "agents", "aoi_s2", "agent_state", "AGENTS.md"),
      "utf8",
    );
    expect(agentsMd).toContain("Rainy Night Memory");
    expect(agentsMd).toContain("Loves oolong tea");
    expect(await (await read("aoi-s2", "scenes")).json()).toMatchObject({ scenes: [{ sceneId: "scene-rain-1" }] });
  });

  it("lists a legacy index by itself without treating it as a trained identity", async () => {
    const cfg = resolveEmaConfig({ dataRoot });
    const id = "index-only";
    createPersona({ id, name: "Aoi", owner: "Owner", summary: "Companion" }, personasDir, cfg);
    const dir = path.join(personasDir, id);
    const file = path.join(dir, "cognitive-state.json");
    const legacy = JSON.stringify({ memoryIndex: [{ sceneId: "before", title: "Old scene" }] });
    fs.writeFileSync(file, legacy);
    expect(await (await read(id, "scenes")).json()).toMatchObject({ scenes: [{ sceneId: "before" }] });
    expect(() => updatePersonaProfile({ id, owner: "Someone" }, personasDir, cfg)).toThrow(/inconsistent/);
    expect(fs.readFileSync(file, "utf8")).toBe(legacy);
    expect(fs.existsSync(path.join(dir, "cold-archive.sqlite"))).toBe(false);
  });

  it("distinguishes a missing archive from corruption without changing the profile or creating storage", async () => {
    const cfg = resolveEmaConfig({ dataRoot });
    const id = "aoi-empty";
    createPersona({ id, name: "Aoi", owner: "Owner", summary: "Companion" }, personasDir, cfg);
    const dir = path.join(personasDir, id);
    expect((await read(id, "context")).status).toBe(200);
    expect((await read(id, "scenes")).status).toBe(200);
    const files = ["package.json", "persona.toml", "AGENTS.md"];
    const contents = () => files.map(file => fs.readFileSync(path.join(dir, file), "utf8"));
    const before = contents();
    const statePath = path.join(dir, "cognitive-state.json");
    const legacy = loadOrCreateCognitiveState({ statePath, agentId: "aoi_empty" });
    fs.writeFileSync(statePath, "bad private fragment");
    expect((await read(id, "context")).status).toBe(500);
    expect((await read(id, "scenes")).status).toBe(500);
    const update = () => updatePersonaProfile({ id, displayName: "Updated" }, personasDir, cfg);
    expect(update).toThrow("Cannot read the memory archive.");
    expect(contents()).toEqual(before);
    expect(fs.existsSync(path.join(dir, "cold-archive.sqlite"))).toBe(false);

    fs.writeFileSync(statePath, JSON.stringify(legacy));
    expect((await read(id, "scenes")).status).toBe(200);
    fs.writeFileSync(path.join(dir, "cold-archive.sqlite"), "not a database".repeat(12));
    expect((await read(id, "scenes")).status).toBe(500);
    expect((await router.app.request(`/world/memory/scene?persona=${id}&sceneId=s1`)).status).toBe(500);
    expect(update).toThrow("Cannot read the memory archive.");
    expect(contents()).toEqual(before);
  });

  it("allows silent companion replies when tool calls already posted outbound messages", () => {
    expect(publicSpeech("")).toBe("");
    expect(publicSpeech("<OS>只留给自己的话</OS>")).toBe("");
  });

  it("validates connector and defaultPersona on POST /world-config", async () => {
    const runtime = { dataRoot };
    const badConnector = await handleWorkbenchRequest(
      {
        method: "POST",
        path: "/world-config",
        body: { action: "install", connector: "../../bad" },
      },
      undefined,
      runtime,
    );
    expect(badConnector.status).toBe(400);

    const unknownPersonaBind = await handleWorkbenchRequest(
      {
        method: "POST",
        path: "/world-config",
        body: { action: "bind", connector: "qqbot", personaId: "nonexistent-persona" },
      },
      undefined,
      runtime,
    );
    expect(unknownPersonaBind.status).toBe(404);
  });

  it("shows the same default as QQ dispatch even when an old connector default differs", async () => {
    const { configPath } = resolveEmaConfig({ dataRoot });
    updateEmaWorldConfig(configPath, world => {
      world.bindings = { qqbot: "aoi-s2", web: "web-s2" };
      world.qqbot = { default_persona: "legacy", transport: "passive", app_secret: "private-fixture" };
    });
    const worldClient = new WorldProcess();
    const worldPlugins: import("../src/world-contract.js").EmaWorldContribution[] = [];
    const snapshot = async () => (await handleWorkbenchRequest(
      { method: "GET", path: "/world-config" }, undefined, { dataRoot, worldClient, worldPlugins },
    )).body;
    const absent = await snapshot();
    expect(absent).not.toHaveProperty("connectors.qqbot");
    expect(JSON.stringify(absent)).not.toContain("private-fixture");
    const { settings } = await import("../../ema-world-qqbot/src/settings.js");
    worldClient.local = id => id === "qqbot" ? { settings } : undefined;
    const manifest = JSON.parse(fs.readFileSync(new URL("../../ema-world-qqbot/ifaces.json", import.meta.url), "utf8"));
    worldPlugins.push(...manifest.modules.EmaWorldQQBotPlugin.contributes["UseEmaPlugin.worlds"]);
    expect(JSON.stringify(await snapshot())).not.toContain("private-fixture");
    expect(await snapshot()).toMatchObject({
      bindings: { qqbot: "aoi-s2", web: "web-s2" },
      connectors: { qqbot: { defaultPersona: "aoi-s2", hasAppSecret: true } },
    });
    updateEmaWorldConfig(configPath, world => { delete world.bindings; });
    expect(await snapshot()).toMatchObject({
      bindings: { qqbot: "legacy" }, connectors: { qqbot: { defaultPersona: "legacy" } },
    });
  });
});
