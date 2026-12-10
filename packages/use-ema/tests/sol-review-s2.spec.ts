import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  loadOrCreateCognitiveState,
  saveCognitiveState,
  syncCompanionAgentState,
} from "@prism-shadow/EverMemoryArchive";
import {
  createPersona,
  handleWorkbenchRequest,
  resolveEmaConfig,
  updatePersonaProfile,
} from "../src/module.js";
import { parseCompanionChatReply } from "../src/services/chat-session.js";

describe("Sol-Review Wave S2 Reliability Regressions (packages/use-ema)", () => {
  let tmpDir = "";
  let dataRoot = "";
  let personasDir = "";

  beforeAll(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "use-ema-s2-"));
    dataRoot = path.join(tmpDir, "penguin-data");
    fs.mkdirSync(dataRoot, { recursive: true });
    const cfg = resolveEmaConfig({ dataRoot });
    personasDir = cfg.personasDir;
    fs.mkdirSync(personasDir, { recursive: true });
    createPersona({ id: "aoi-s2", name: "Aoi", owner: "Owner", summary: "Companion" }, personasDir, cfg);
  });

  afterAll(() => {
    if (tmpDir && fs.existsSync(tmpDir)) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("preserves trained cognitive-state L0/L1 memory index in AGENTS.md when updating persona profile", () => {
    const cfg = resolveEmaConfig({ dataRoot });
    const personaDir = path.join(personasDir, "aoi-s2");
    const statePath = path.join(personaDir, "cognitive-state.json");

    const trainedState = loadOrCreateCognitiveState(statePath, "aoi_s2", "Aoi");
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
  });

  it("allows silent companion replies when tool calls already posted outbound messages", () => {
    const parsed = parseCompanionChatReply("", { allowSilent: true });
    expect(parsed.text).toBe("");
    expect(parsed.os).toBe("");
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
});
