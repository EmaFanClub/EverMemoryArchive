import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { runEmaCli } from "../src/cli/index.js";
import { afterEach, describe, expect, it } from "vitest";
import {
  appendColdArchiveRecord,
  readColdArchiveSceneVerbatim,
  resolveEpochChildScenes,
} from "@prism-shadow/ema-memory/archive/store.js";
import { loadOrCreateCognitiveState, saveCognitiveState } from "@prism-shadow/ema-persona/state.js";
import { renderCompanionAgentsMd } from "@prism-shadow/ema-persona/sync.js";

const tempDirs: string[] = [];
function makeTmpDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ema-verbatim-mem-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("RFC-0009 r_k=retrieve: Verbatim Cold-Archive Dereference", () => {
  it("reads exact verbatim turns by sceneId read-only and expands L1 epochs to child L0 scenes", () => {
    const dir = makeTmpDir();
    const dbPath = path.join(dir, "cold-archive.sqlite");
    const statePath = path.join(dir, "cognitive-state.json");

    appendColdArchiveRecord(dbPath, {
      archiveId: "arc_poetry_18",
      sceneId: "live_poetry_18",
      title: "Poetry Reading",
      setting: "2023-10-06",
      items: [
        {
          turnId: "D18:2",
          sceneId: "live_poetry_18",
          turnIndexInScene: 1,
          inputText: 'Caroline: The posters at the poetry reading said "Trans Lives Matter".',
          committedOS: "",
          gtActionText: "",
        },
        {
          turnId: "D18:1",
          sceneId: "live_poetry_18",
          turnIndexInScene: 0,
          inputText: "Caroline: I went to a transgender poetry reading yesterday.",
          committedOS: "",
          gtActionText: "",
        },
      ],
    });

    const verbatim = readColdArchiveSceneVerbatim(dbPath, "live_poetry_18");
    expect(verbatim).not.toBeNull();
    expect(verbatim!.sceneId).toBe("live_poetry_18");
    // Must be sorted chronologically by turnIndexInScene (0 then 1)
    expect(verbatim!.items.map((i) => i.turnId)).toEqual(["D18:1", "D18:2"]);
    expect(verbatim!.items[1].inputText).toContain('"Trans Lives Matter"');

    // Non-existent or invalid sceneId returns null without mutating DB
    expect(readColdArchiveSceneVerbatim(dbPath, "missing_scene")).toBeNull();
    expect(readColdArchiveSceneVerbatim(dbPath, "bad\nscene")).toBeNull();
    expect(readColdArchiveSceneVerbatim(path.join(dir, "nope.sqlite"), "live_poetry_18")).toBeNull();

    // L1 epoch expansion
    const state = loadOrCreateCognitiveState({
      statePath,
      agentId: "aria",
      companionName: "Aria",
    });
    state.memoryIndex.push({
      sceneId: "live_poetry_18",
      order: 18,
      chapter: "conv-26",
      title: "Poetry Reading",
      setting: "2023-10-06",
      summary: "Caroline attended a transgender poetry reading.",
      innerOSArc: "moved",
      keyFacts: ["Poetry reading on 6 Oct 2023"],
      archiveRef: "archive://L0/live_poetry_18",
      rolledUpIntoEpochId: "epoch_fall_2023",
    });
    state.l1MemoryIndex.push({
      epochId: "epoch_fall_2023",
      order: 1,
      title: "Autumn 2023 Community Events",
      timeSpan: "2023-09..2023-10",
      sourceSceneIds: ["live_poetry_18"],
      summary: "Caroline participated in autumn LGBTQ community events.",
      emotionalEvolutionArc: "empowered",
      consolidatedKeyFacts: ["Poetry reading"],
      archiveRefs: ["archive://L0/live_poetry_18"],
    });
    saveCognitiveState(statePath, state);

    const expanded = resolveEpochChildScenes(state, "epoch_fall_2023");
    expect(expanded).not.toBeNull();
    expect(expanded!.childScenes).toHaveLength(1);
    expect(expanded!.childScenes[0].sceneId).toBe("live_poetry_18");

    // The persona carries evidence; the system prompt owns the tool contract.
    const agentsMd = renderCompanionAgentsMd(state.personality, state.memoryIndex, {
      l1MemoryIndex: state.l1MemoryIndex,
    });
    expect(agentsMd).toContain("Autumn 2023 Community Events");
    expect(agentsMd).toContain("不是逐字原话");
    expect(agentsMd).not.toMatch(/mcp__ema__|ema memory|epoch_fall_2023|live_poetry_18|sceneId|epochId/);
  });

  it("supports `ema memory read` and `ema memory epoch` via CLI against local persona dir", async () => {
    const dir = makeTmpDir();
    const dbPath = path.join(dir, "cold-archive.sqlite");
    const statePath = path.join(dir, "cognitive-state.json");

    appendColdArchiveRecord(dbPath, {
      archiveId: "arc_clause_1",
      sceneId: "clause_1",
      title: "Contract Clause",
      setting: "2026-12-08",
      items: [
        {
          turnId: "t1",
          sceneId: "clause_1",
          turnIndexInScene: 0,
          inputText: "Article 14.2: Termination requires 30 calendar days written notice.",
          committedOS: "",
          gtActionText: "",
        },
      ],
    });
    const state = loadOrCreateCognitiveState({
      statePath,
      agentId: "aria",
      companionName: "Aria",
    });
    state.memoryIndex.push({
      sceneId: "clause_1",
      order: 1,
      chapter: "legal",
      title: "Contract Clause",
      setting: "2026-12-08",
      summary: "Discussed termination clause.",
      innerOSArc: "focused",
      keyFacts: ["Termination notice clause"],
      archiveRef: "archive://L0/clause_1",
    });
    saveCognitiveState(statePath, state);

    const logs: string[] = [];
    const origLog = console.log;
    console.log = (...args: unknown[]) => logs.push(args.join(" "));
    try {
      await runEmaCli(["memory", "read", "clause_1", "--persona-dir", dir]);
    } finally {
      console.log = origLog;
    }
    const output = logs.join("\n");
    expect(output).toContain("Article 14.2: Termination requires 30 calendar days written notice.");
  });
});
