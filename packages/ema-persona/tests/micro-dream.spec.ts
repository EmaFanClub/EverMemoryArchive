import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { actorDigest } from "@prism-shadow/ema-actor/cognition/actor-session.js";
import {
  appendColdArchiveRecord,
  readColdArchiveRecords,
  StaleCognitiveStateError,
} from "@prism-shadow/ema-memory/archive/store.js";
import { turnsToMemoryItems } from "@prism-shadow/ema-memory/episodes.js";
import {
  RandomTrajectorySelector,
  measureMemoryIndexBytes,
  planIndexMigration,
} from "@prism-shadow/ema-memory/memory-index.js";
import { PenguinServerLLMClient } from "@prism-shadow/ema-penguin/llm-client.js";
import { emptyMetrics } from "@prism-shadow/ema-penguin/pricing.js";
import type { LlmCallOptions, LlmCallResponse } from "@prism-shadow/ema-penguin/sse-stream.js";
import { findLatestAssistantForkPositionInTrace } from "@prism-shadow/ema-penguin/trace-parser.js";
import { BlindReaderForgettingTeacher } from "../src/dreaming/forgetting-teacher.js";
import { EmaMicroDreamCoordinator } from "../src/dreaming/micro-dream-coordinator.js";
import { EmaMicroDreamEngine } from "../src/dreaming/micro-dream.js";
import {
  loadOrCreateCognitiveState,
  readCognitiveState,
  saveCognitiveState,
  mutateCognitiveStateAtomic,
  saveCognitiveStateIfUnchanged,
} from "../src/state.js";

const tmpDirs: string[] = [];

function mkTmpDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ema-micro-dream-test-"));
  tmpDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function writeSampleTrace(tracePath: string, turns: Array<{ user: string; assistant: string }>): void {
  const lines: string[] = [
    JSON.stringify({
      type: "event_msg",
      timestamp: "2026-12-07T01:00:00Z",
      payload: { type: "session_meta", session_id: "sess-test-1" },
    }),
  ];
  for (let i = 0; i < turns.length; i++) {
    lines.push(
      JSON.stringify({
        type: "model_msg",
        timestamp: `2026-12-07T01:0${i}:00Z`,
        origin: [],
        payload: { type: "text", role: "user", text: turns[i].user },
      }),
    );
    lines.push(
      JSON.stringify({
        type: "model_msg",
        timestamp: `2026-12-07T01:0${i}:05Z`,
        origin: [],
        payload: { type: "text", role: "assistant", text: turns[i].assistant },
      }),
    );
  }
  fs.writeFileSync(tracePath, `${lines.join("\n")}\n`, "utf8");
}

describe("Scene indexing D_0 & Forgetting-Checked Compression D_1", () => {
  it("isolates incremental D_0 batches and never treats a summary as an instruction to open or close a loop", async () => {
    const tmp = mkTmpDir();
    const statePath = path.join(tmp, "cognitive-state.json");
    const archiveDbPath = path.join(tmp, "cold-archive.sqlite");
    const tracePath = path.join(tmp, "sess-ol_001.jsonl");

    const mixed = [
      {
        user: "<Input><Channel>qqbot:c2c:owner</Channel><Name>主人</Name><Message>私聊秘密：今晚去体检</Message></Input>",
        assistant: "<OS>记下</OS><Action>好</Action>",
      },
      {
        user: "<Input><Channel>qqbot:group:g1</Channel><Name>群友</Name><Message>群里哈喽</Message></Input>",
        assistant: "<OS>打招呼</OS><Action>哈喽</Action>",
      },
    ];
    writeSampleTrace(tracePath, mixed);
    const prompts: string[] = [];

    const fakeClient = new PenguinServerLLMClient({ baseUrl: "http://localhost:9999" });
    fakeClient.complete = async (prompt): Promise<LlmCallResponse> => {
      prompts.push(prompt);
      return {
        text: JSON.stringify({
          title: "fixture", summary: "recorded",
          openLoops: [{ title: "invented", summary: "invented follow-up", dueInMinutes: 60 }],
          resolvedLoopIds: ["invented-resolution"],
        }),
        thinking: "", sessionId: "summary", metrics: emptyMetrics(),
      };
    };

    const state = loadOrCreateCognitiveState({
      statePath,
      agentId: "sakana_test",
      companionName: "鱼鱼",
      protagonistName: "主人",
    });

    const engine = new EmaMicroDreamEngine(
      {
        targetCharacter: "鱼鱼",
        protagonistCharacter: "主人",
        companionAgentId: "sakana_test",
        archiveDbPath,
        statePath,
        syncAgentOnDisk: false,
        memoryRoute: { channelId: "qqbot:c2c:owner", scope: "private" },
      },
      { client: fakeClient },
    );

    const mixedRes = await engine.runMicroDreamD0(state, {
      routeSessionId: "sess-ol",
      tracePathOverride: tracePath,
    });
    expect(mixedRes.status).toBe("committed");
    expect(mixedRes.newSceneItem?.scope).toBeUndefined();
    expect(mixedRes.archivedTurnsCount).toBe(2);

    writeSampleTrace(tracePath, [
      ...mixed,
      {
        user: "<Input><Channel>qqbot:c2c:owner</Channel><Name>主人</Name><Message>我晚上八点要去拔智齿</Message></Input>",
        assistant: "<OS>安慰</OS><Action>别怕</Action>",
      },
    ]);
    const singleRes = await engine.runMicroDreamD0(state, {
      routeSessionId: "sess-ol",
      tracePathOverride: tracePath,
    });
    expect(singleRes.status).toBe("committed");
    expect(singleRes.newSceneItem?.scope).toBe("private");
    expect(singleRes.archivedTurnsCount).toBe(1);
    expect(prompts).toHaveLength(2);
    expect(prompts[1]).toContain("拔智齿");
    expect(prompts[1]).not.toMatch(/体检|qqbot:group:g1/);
    expect(prompts.join("")).not.toMatch(/openLoops|resolvedLoopIds/);
    for (const output of [mixedRes, singleRes, state]) {
      expect(JSON.stringify(output)).not.toMatch(/invented|extractedOpenLoops|resolvedLoopIds/);
    }
    const stored = readCognitiveState(statePath);
    expect(stored?.memoryIndex).toHaveLength(2);
    expect(JSON.stringify(stored)).not.toContain("invented");
  });

  it("finds exact 0-based root assistant ordinal while skipping compaction spans, scalars, and subagents", () => {
    const trace = [
      JSON.stringify({ type: "event_msg", payload: { type: "session_meta" } }), // 0
      "123", // scalar JSON ignored
      JSON.stringify({ type: "model_msg", origin: [], payload: { type: "text", role: "user", text: "hi" } }), // 1
      JSON.stringify({ type: "model_msg", origin: [], payload: { type: "text", role: "assistant", text: "hello!" } }), // 2
      JSON.stringify({ type: "event_msg", payload: { type: "compaction_begin" } }), // 3
      JSON.stringify({ type: "model_msg", origin: [], payload: { type: "text", role: "assistant", text: "[summary] inside compaction" } }), // 4 (skip)
      JSON.stringify({ type: "event_msg", payload: { type: "compaction_end" } }), // 5
      JSON.stringify({ type: "model_msg", origin: ["sub-1"], payload: { type: "text", role: "assistant", text: "subagent reply" } }), // 6 (skip)
    ].join("\n");

    expect(findLatestAssistantForkPositionInTrace(trace)).toBe(2);

    const trace2 = [
      trace,
      JSON.stringify({ type: "model_msg", origin: [], payload: { type: "text", role: "user", text: "next" } }), // 7
      JSON.stringify({ type: "model_msg", origin: [], payload: { type: "text", role: "assistant", text: "final root reply" } }), // 8
    ].join("\n");

    expect(findLatestAssistantForkPositionInTrace(trace2)).toBe(8);
  });

  it("locates a replay across numerically ordered shards and skips a split compaction", async () => {
    const tmp = mkTmpDir();
    const first = path.join(tmp, "fixture_2.jsonl"), next = path.join(tmp, "fixture_10.jsonl");
    writeSampleTrace(first, [{ user: "question", assistant: "answer" }]);
    const event = (type: string) => JSON.stringify({ type: "event_msg", payload: { type } });
    const reply = (text: string) => JSON.stringify({
      type: "model_msg", payload: { type: "text", role: "assistant", text },
    });
    fs.appendFileSync(first, event("compaction_begin") + "\n");
    fs.writeFileSync(next, [reply("summary"), event("compaction_end")].join("\n") + "\n");
    const client = new PenguinServerLLMClient({ baseUrl: "http://fixture.invalid" });
    client.resolveRouteSession = async () => ({
      sessionId: "canonical", agentId: "actor", projectId: "fixture", status: "idle",
      traceShardPaths: [next, first],
    });
    const batch = await client.readRouteSessionTurns("actor", "suffix");
    expect(batch.tracePaths).toEqual([first, next]);
    expect(batch.turns).toHaveLength(1);
    expect(batch).not.toHaveProperty("forkPosition");
    const locate = () => client.findLatestForkPosition("actor", "suffix");
    expect(await locate()).toEqual({ sessionId: "canonical", position: { fileIndex: 2, ordinal: 2 } });
    fs.appendFileSync(next, reply("latest"));
    expect(await locate()).toEqual({ sessionId: "canonical", position: { fileIndex: 10, ordinal: 2 } });
  });

  it("samples distinct archived trajectories without replacement via RandomTrajectorySelector", () => {
    const records = Array.from({ length: 10 }, (_, idx) => ({
      archiveId: `arc_${idx}`,
      sceneId: `live_${idx}`,
      title: `Scene ${idx}`,
      setting: "2026-12-07 · dm",
      archivedAt: "2026-12-07T01:00:00Z",
      items: [],
    }));

    let seed = 42;
    const deterministicRng = () => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed / 4294967296;
    };

    const selector = new RandomTrajectorySelector(deterministicRng);
    const picked = selector.select(records, 4);
    expect(picked).toHaveLength(4);
    expect(new Set(picked.map((r) => r.sceneId)).size).toBe(4);
    expect(selector.select(records, 99)).toHaveLength(10);
  });

  it("enforces closed structural migration in planIndexMigration (rejects missing/duplicate/unknown IDs and preserves archiveRef)", () => {
    const snapshotL0 = [
      {
        sceneId: "s1",
        order: 1,
        chapter: "live_runtime",
        title: "Scene 1",
        setting: "dm",
        summary: "First",
        innerOSArc: "os1",
        keyFacts: ["f1"],
        archiveRef: "archive://L0/s1",
      },
      {
        sceneId: "s2",
        order: 2,
        chapter: "live_runtime",
        title: "Scene 2",
        setting: "dm",
        summary: "Second",
        innerOSArc: "os2",
        keyFacts: ["f2"],
        archiveRef: "archive://L0/s2",
      },
    ];

    // Missing s2 -> rejected!
    const missing = planIndexMigration({
      snapshotMemoryIndex: snapshotL0,
      snapshotL1Index: [],
      rawCandidateL1: [
        { epochId: "L1_1", title: "E1", sourceSceneIds: ["s1"], summary: "rolled s1" },
      ],
      rawCandidateL0: [],
    });
    expect(missing.valid).toBe(false);
    expect(missing.reason).toContain("unaccounted_active_l0_scenes:s2");

    // Unknown ID -> rejected!
    const unknown = planIndexMigration({
      snapshotMemoryIndex: snapshotL0,
      snapshotL1Index: [],
      rawCandidateL1: [
        { epochId: "L1_1", title: "E1", sourceSceneIds: ["s1", "s2", "s999"], summary: "bad" },
      ],
      rawCandidateL0: [],
    });
    expect(unknown.valid).toBe(false);
    expect(unknown.reason).toContain("unknown_source_scene_id:s999");

    // Valid closed migration: s1 rolled up into L1_1, s2 kept in L0 (LLM tried to tamper archiveRef -> code preserves real archiveRef)
    const valid = planIndexMigration({
      snapshotMemoryIndex: snapshotL0,
      snapshotL1Index: [],
      rawCandidateL1: [
        { epochId: "L1_1", title: "E1", sourceSceneIds: ["s1"], summary: "rolled s1" },
      ],
      rawCandidateL0: [
        { sceneId: "s2", summary: "concise s2", archiveRef: "archive://TAMPERED" },
      ],
    });
    expect(valid.valid).toBe(true);
    expect(valid.candidateActiveL0).toHaveLength(1);
    expect(valid.candidateActiveL0[0].archiveRef).toBe("archive://L0/s2");
    expect(valid.candidateActiveL0[0].order).toBe(2);
    const rolled = valid.nextMemoryIndex.find((m) => m.sceneId === "s1");
    expect(rolled?.rolledUpIntoEpochId).toBe("L1_1");

    const withoutEvidence = planIndexMigration({
      snapshotMemoryIndex: snapshotL0.map(s => ({...s,innerOSArc:""})), snapshotL1Index: [],
      rawCandidateL1: [{epochId:"E",summary:"summary",sourceSceneIds:["s1"],emotionalEvolutionArc:"guess",
        consolidatedKeyFacts:JSON.parse('[{"guess":1},"fact"]')}],
      rawCandidateL0: [{sceneId:"s2",summary:"summary",innerOSArc:"guess",keyFacts:JSON.parse('[42,"fact"]')}],
    });
    expect(withoutEvidence.valid).toBe(true);
    expect(withoutEvidence.candidateActiveL0[0].innerOSArc).toBe("");
    expect(withoutEvidence.nextL1[0].emotionalEvolutionArc).toBe("");
    expect(withoutEvidence.nextL1[0].consolidatedKeyFacts).toEqual(["fact"]);
    expect(withoutEvidence.candidateActiveL0[0].keyFacts).toEqual(["fact"]);
  });

  it("summarizes one batch in isolation, retries invalid JSON without advancing and syncs on a current idle flush", async () => {
    const tmp = mkTmpDir();
    const appDataDir = path.join(tmp, "appdata");
    const agentStateDir = path.join(appDataDir, "agents", "sakana_test", "agent_state");
    fs.mkdirSync(agentStateDir, { recursive: true });
    const agentsMdPath = path.join(agentStateDir, "AGENTS.md");
    fs.writeFileSync(agentsMdPath, "ORIGINAL_AGENTS_MD", "utf8");

    const tracePath = path.join(tmp, "sess-test-1_001.jsonl");
    writeSampleTrace(tracePath, [
      {
        user: "<Input><Channel>qqbot:c2c:owner</Channel><Name>主人</Name><Message>我的试讲从周五改到下周三了</Message></Input>",
        assistant: "<OS>记下试讲改到下周三</OS><Action>好呀，我记着下周三给你加油！</Action>",
      },
    ]);

    const calls: Array<{ prompt: string; options?: LlmCallOptions }> = [];
    let returnMalformed = true;
    const fakeClient = new PenguinServerLLMClient({ baseUrl: "http://localhost:9999" });
    fakeClient.complete = async (prompt, options) => {
      calls.push({ prompt, options });
      if (returnMalformed) {
        return {
          text: "NOT VALID JSON",
          thinking: "",
          sessionId: "rejected",
          metrics: emptyMetrics(),
        };
      }
      return {
        text: JSON.stringify({
          title: "试讲改期下周三",
          summary: "主人私聊告诉我试讲从周五改到了下周三，我答应下周三给他加油。",
          innerOSArc: "认真记住改期并温柔鼓励。",
          keyFacts: ["主人试讲从周五改期至下周三（来源：qqbot私聊）"],
          chemistryLesson: "每次都要鼓励",
          softThreads: [{ topic:"试讲", context:"猜测" }],
          commonGroundUpdates: [{ dimension:"工作", summary:"猜测" }],
        }),
        thinking: "",
        sessionId: "summary",
        metrics: emptyMetrics(),
      };
    };

    const statePath = path.join(tmp, "cognitive-state.json");
    const archiveDbPath = path.join(tmp, "cold-archive.sqlite");
    const state = loadOrCreateCognitiveState({
      statePath,
      agentId: "sakana_test",
      companionName: "鱼鱼",
      protagonistName: "主人",
    });
    const legacy = { relationshipPlaybook:["legacy"], softThreads:[], commonGround:{explored:[], openDimensions:[]} };
    fs.writeFileSync(statePath, JSON.stringify({ ...state, ...legacy }));

    const engine = new EmaMicroDreamEngine(
      {
        targetCharacter: "鱼鱼",
        protagonistCharacter: "主人",
        companionAgentId: "sakana_test",
        archiveDbPath,
        statePath,
        appDataDir,
        syncAgentOnDisk: true,
        syncAgentsPolicy: "on_idle_or_d1",
        maxIndexBytes: 32 * 1024,
        targetIndexBytes: 24 * 1024,
      },
      { client: fakeClient },
    );

    // 1. Malformed D_0 JSON is rejected and does NOT advance cursor
    const badRes = await engine.runMicroDreamD0(state, {
      routeSessionId: "sess-test-1",
      tracePathOverride: tracePath,
    });
    expect(badRes.status).toBe("rejected_invalid_output");
    expect(badRes.archivedTurnsCount).toBe(0);
    expect(readColdArchiveRecords(archiveDbPath)).toEqual([]);
    expect(state.memoryIndex).toHaveLength(0);
    expect(state.sessionTurnCursors["sess-test-1"]).toBeUndefined();
    expect(calls[0].options).toMatchObject({ agentId: "default_agent", thinkingLevel: "low" });
    expect(calls[0].prompt).toContain("qqbot:c2c:owner");

    // 2. Valid D_0 commits via coordinator, defers AGENTS.md sync, and flushes cleanly on flushOnIdle()
    returnMalformed = false;
    const coordinator = new EmaMicroDreamCoordinator({
      engine,
      state,
      idleFlushMs: 60_000,
    });

    const d0 = await coordinator.triggerD0("sess-test-1", { tracePathOverride: tracePath });
    expect(d0?.status).toBe("committed");
    expect(calls).toHaveLength(2);
    expect(calls[1]).toEqual(calls[0]);
    expect(d0?.agentsMdSynced).toBe(false);
    expect(state.memoryIndex).toHaveLength(1);
    expect(state.memoryIndex[0].sceneId).toBe("live_" + actorDigest(JSON.stringify(["sess-test-1",1,1])));
    expect(state.sessionTurnCursors["sess-test-1"]).toBe(1);
    expect(readCognitiveState(statePath)).toMatchObject({...legacy, sessionTurnCursors: {"sess-test-1":1}});
    expect(JSON.parse(fs.readFileSync(statePath, "utf8")).sessionTurnCursors).toEqual({});

    // Cold archive holds idempotent raw trajectory (no duplicate even after failed attempt!)
    const archived = readColdArchiveRecords(archiveDbPath);
    expect(archived).toHaveLength(1);
    expect(archived[0].items[0].inputText).toContain("下周三");

    // AGENTS.md untouched during active burst, coordinator status tracks pending revision
    expect(fs.readFileSync(agentsMdPath, "utf8")).toBe("ORIGINAL_AGENTS_MD");
    expect(coordinator.getStatus().agentsSyncPending).toBe(true);

    // Stale timer generations must not flush on top of a foreground burst.
    await coordinator.flushOnIdle(-1);
    expect(fs.readFileSync(agentsMdPath, "utf8")).toBe("ORIGINAL_AGENTS_MD");
    await coordinator.flushOnIdle();
    expect(JSON.stringify(state.memoryIndex)).toContain("试讲改期下周三");
    expect(fs.readFileSync(agentsMdPath, "utf8")).not.toContain("试讲改期下周三");
    expect(coordinator.getStatus().agentsSyncPending).toBe(false);
    expect(coordinator.getStatus().routeSessionId).toBe("sess-test-1");
    coordinator.dispose();
  });

  function archive() {
    const dir = mkTmpDir(), statePath = path.join(dir, "state.json"), archiveDbPath = path.join(dir, "memory.sqlite");
    const config = { statePath, archiveDbPath, companionAgentId: "river", targetCharacter: "River", syncAgentOnDisk: false };
    const state = loadOrCreateCognitiveState({ statePath, archiveDbPath, agentId: "river" });
    const turns = (id:string) => [1,2].map(turnIndex => ({
      turnIndex, turnId: id + "#" + turnIndex, timestamp: "2026-12-20T10:00:00Z",
      channel: "web:one", world: "web", sender: "visitor", inputText: "line " + turnIndex, latentOS: "", actionText: "",
    }));
    const run = (id:string, copy = state, count = 1, summary: string | Promise<string> = id) => {
      const client = new PenguinServerLLMClient({ baseUrl: "http://fixture.invalid" });
      client.complete = async () => ({
        text: JSON.stringify({ summary: await summary }), sessionId: "worker", thinking: "", metrics: emptyMetrics(),
      });
      return new EmaMicroDreamEngine(config, {
        client, readActorTurns: c => ({ sessionId:id, turns: turns(id).slice(c[id] ?? 0, count) }),
      }).runMicroDreamD0(copy, { routeSessionId:id });
    };
    return {statePath,archiveDbPath,state,turns,run};
  }

  it.each([false,true])("keeps equal-tailed sessions distinct, with an interrupted legacy write: %s", async legacy => {
    const {state,archiveDbPath,turns,run} = archive();
    const a = "a-same0000", b = "b-same0000", sceneId = "live_same0000_1_1";
    if (legacy) appendColdArchiveRecord(archiveDbPath, {
      archiveId:"arc_" + sceneId, sceneId, title:"old", setting:"", items:turnsToMemoryItems(sceneId,turns(a).slice(0,1)),
    });
    expect((await run(b)).status).toBe("committed");
    expect((await run(a)).status).toBe("committed");
    expect((await run(a)).status).toBe("no_work");
    expect(state.sessionTurnCursors).toEqual({[a]:1,[b]:1});
    expect(state.memoryIndex.map(row => row.summary)).toEqual([b,a]);
    const saved = readColdArchiveRecords(archiveDbPath);
    expect(saved).toHaveLength(2);
    for (const row of state.memoryIndex) {
      expect(row.archiveRef).toBe("archive://L0/" + row.sceneId);
      expect(saved.find(r => r.sceneId === row.sceneId)?.items[0].turnId).toBe(row.summary + "#1");
    }
    if (legacy) expect(saved.find(r => r.sceneId === sceneId)?.title).toBe("old");
  });

  it("rejects an archive reassigned while D0 was waiting", async () => {
    const {state,statePath,archiveDbPath,run} = archive();
    const pending = run("room");
    saveCognitiveState({statePath,archiveDbPath}, {...state,agentId:"other"});
    await expect(pending).rejects.toThrow(/another actor/);
    expect(readColdArchiveRecords(archiveDbPath)).toEqual([]);
    expect(readCognitiveState({statePath,archiveDbPath})).toMatchObject({agentId:"other",sessionTurnCursors:{}});
  });

  it("discards an overlapping summary and resumes at the last committed turn", async () => {
    const {state,statePath,archiveDbPath,run} = archive();
    const gate = Promise.withResolvers<string>();
    const pending = run("room", state, 2, gate.promise);
    const first = await run("room", structuredClone(state), 1, "start");
    expect(first.status).toBe("committed");
    expect(readColdArchiveRecords(archiveDbPath).map(r => r.items.length)).toEqual([1]);
    gate.resolve("stale");
    expect(await pending).toMatchObject({status:"rejected_stale_cursor", archivedTurnsCount:0});
    expect(state.sessionTurnCursors.room).toBe(1);
    expect((await run("room", state, 2, "end")).archivedTurnsCount).toBe(1);
    const disk = readCognitiveState({statePath,archiveDbPath});
    expect(disk?.sessionTurnCursors.room).toBe(2);
    expect(disk?.memoryIndex.map(s => s.summary)).toEqual(["start", "end"]);
    expect(readColdArchiveRecords(archiveDbPath).flatMap(r => r.items.map(t => t.turnId))).toEqual(["room#1","room#2"]);
    expect(fs.existsSync(statePath)).toBe(false);
  });

  it("triggers D_1 when index exceeds maxIndexBytes, retries with Judge feedback, enforces neutral Blind Reader isolation, and uses distinct prompt headers", async () => {
    const tmp = mkTmpDir();
    const appDataDir = path.join(tmp, "appdata");
    fs.mkdirSync(path.join(appDataDir, "agents", "sakana_test", "agent_state"), { recursive: true });

    const statePath = path.join(tmp, "cognitive-state.json");
    const archiveDbPath = path.join(tmp, "cold-archive.sqlite");
    const usage: [string, number, number][] = [];
    const tracePath = path.join(tmp, "sess-test-2_001.jsonl");
    const rawSecretToken = "RAW_TRAJECTORY_UNIQUE_MARKER_847291";
    const judgeUniqueMarker = "JUDGE_MISSING_FACT_TOKEN_9911";
    writeSampleTrace(tracePath, [
      {
        user: `请一定记住：我过敏不能吃花生，而且周三下午三点要开架构评审会。(${rawSecretToken})`,
        assistant: "<OS>认真记下花生过敏与周三三点评审会</OS><Action>记牢啦，绝不提花生，周三三点前我提醒你！</Action>",
      },
    ]);

    const state = loadOrCreateCognitiveState({
      statePath,
      agentId: "sakana_test",
      companionName: "鱼鱼",
      protagonistName: "主人",
    });

    for (let i = 1; i <= 5; i++) {
      state.memoryIndex.push({
        sceneId: `seed_00${i}`,
        order: i,
        chapter: "live_runtime",
        title: `日常长聊天记录_${i}`,
        setting: `2026-12-0${i} · qqbot:c2c:owner`,
        summary: `这是一段故意写得很冗长的日常寒暄记录，用来模拟多天累积后 Memory Index 超过上限的场景编号 ${i}。`,
        innerOSArc: `陪伴主人的日常细碎心情记录编号 ${i}。`,
        keyFacts: [`日常观察事实_${i}：主人晚上十一点后不喝咖啡`],
        archiveRef: `archive://L0/seed_00${i}`,
      });
    }

    const expectedNewSceneId = "live_" + actorDigest(JSON.stringify(["sess-test-2",1,1]));
    let compressionAttempt = 0;
    let blindReaderSawRawMarker = false;
    let blindReaderAgentId = "";
    let judgeCalls = 0;
    let secondCompressionSawJudgeMarker = false;

    const fakeClient = new PenguinServerLLMClient({ baseUrl: "http://localhost:9999" });
    fakeClient.complete = async (prompt: string, opts?: LlmCallOptions): Promise<LlmCallResponse> => {
      if (prompt.startsWith("[EMA 后台场景整理 D_0")) {
        // A profile edit that lands while D0 is waiting must also survive D1.
        saveCognitiveState(statePath, { ...state, protagonistName: "新称呼",
          personality: { ...state.personality, coreIdentity: "作者刚改过的身份" } });
        return {
          text: JSON.stringify({
            title: "花生过敏与周三评审",
            summary: "主人明确交代自己花生过敏，并且周三下午三点有架构评审会需要记住。",
            innerOSArc: "高度重视健康禁忌与重要日程。",
            keyFacts: ["主人花生过敏", "周三下午三点架构评审会"],
          }),
          thinking: "",
          sessionId: "summary",
          metrics: { ...emptyMetrics(), promptTokens: 10, costUsd: 0.01 },
        };
      }
      if (prompt.startsWith("[EMA_D1_COMPRESS]")) {
        compressionAttempt += 1;
        if (compressionAttempt === 2 && prompt.includes(judgeUniqueMarker)) {
          secondCompressionSawJudgeMarker = true;
        }
        const allSceneIds = ["seed_001", "seed_002", "seed_003", "seed_004", "seed_005", expectedNewSceneId];
        if (compressionAttempt === 1) {
          return {
            text: JSON.stringify({
              l1MemoryIndex: [
                {
                  epochId: "L1_001",
                  title: "十二月初日常",
                  timeSpan: "2026-12-01~07",
                  sourceSceneIds: allSceneIds,
                  summary: "近期日常陪伴与周三三点架构评审会安排。",
                  emotionalEvolutionArc: "稳定温暖陪伴。",
                  consolidatedKeyFacts: ["晚11点后不喝咖啡", "周三15:00架构评审会"],
                },
              ],
              activeL0: [],
            }),
            thinking: "",
            sessionId: `d1-comp-${compressionAttempt}`,
            metrics: { ...emptyMetrics(), promptTokens: 20, costUsd: 0.02 },
          };
        }
        return {
          text: JSON.stringify({
            l1MemoryIndex: [
              {
                epochId: "L1_001",
                title: "十二月初日常与禁忌",
                timeSpan: "2026-12-01~07",
                sourceSceneIds: allSceneIds,
                summary: "近期日常陪伴、健康禁忌与周三三点评审会。",
                emotionalEvolutionArc: "细心护持。",
                consolidatedKeyFacts: ["主人花生过敏", "晚11点后不喝咖啡", "周三15:00架构评审会"],
              },
            ],
            activeL0: [],
          }),
          thinking: "",
          sessionId: `d1-comp-${compressionAttempt}`,
          metrics: emptyMetrics(),
        };
      }

      if (prompt.startsWith("[EMA_FACT_TEACHER_PROBES]")) {
        return {
          text: JSON.stringify({
            probes: [
              {
                sceneId: expectedNewSceneId,
                probeQuestion: "主人有哪些饮食过敏禁忌，周三下午三点有什么安排？",
              },
            ],
          }),
          thinking: "",
          sessionId: "teacher-probe",
          metrics: emptyMetrics(),
        };
      }

      if (prompt.startsWith("[EMA_BLIND_READER_RECALL]")) {
        blindReaderAgentId = opts?.agentId || "";
        if (prompt.includes(rawSecretToken)) {
          blindReaderSawRawMarker = true;
        }
        const recallsPeanut = prompt.includes("花生过敏");
        return {
          text: JSON.stringify({
            answers: [
              {
                sceneId: expectedNewSceneId,
                recall: recallsPeanut
                  ? "主人花生过敏，周三下午三点有架构评审会。"
                  : "只记得周三下午三点有架构评审会，饮食过敏禁忌未提及。",
              },
            ],
          }),
          thinking: "",
          sessionId: "blind-reader",
          metrics: emptyMetrics(),
        };
      }

      if (prompt.startsWith("[EMA_FACT_TEACHER_JUDGE]")) {
        judgeCalls += 1;
        const recalledPeanut = prompt.includes("盲读回忆: 主人花生过敏");
        return {
          text: JSON.stringify({
            verdicts: [
              {
                sceneId: expectedNewSceneId,
                forgotten: !recalledPeanut,
                score: recalledPeanut ? 96 : 45,
                missingFact: recalledPeanut ? "" : `主人花生过敏 (${judgeUniqueMarker})`,
                reason: recalledPeanut ? "关键禁忌与日程均无损保留" : "遗漏了主人花生过敏这一关键事实",
              },
            ],
          }),
          thinking: "",
          sessionId: "teacher-judge",
          metrics: { ...emptyMetrics(), promptTokens: 3, costUsd: 0.003 },
        };
      }

      throw new Error(`Unexpected prompt: ${prompt.slice(0, 120)}`);
    };

    const engine = new EmaMicroDreamEngine(
      {
        targetCharacter: "鱼鱼",
        protagonistCharacter: "主人",
        companionAgentId: "sakana_test",
        // Default evaluatorAgentId MUST be neutral "default_agent", not "sakana_test"
        archiveDbPath,
        statePath,
        appDataDir,
        syncAgentOnDisk: true,
        maxIndexBytes: 900,
        targetIndexBytes: 600,
        d1MaxAttempts: 3,
        d1SampleCount: 3,
        d1PassMinScore: 85,
        selector: new RandomTrajectorySelector(() => 0.1),
      },
      { client: fakeClient, onUsage(stage, m) { usage.push([stage, m.promptTokens, m.costUsd]); } },
    );

    const res = await engine.runMicroDreamD0(state, {
      routeSessionId: "sess-test-2",
      tracePathOverride: tracePath,
    });

    expect(res.d1Triggered).toBe(true);
    expect(res.d1Result?.accepted).toBe(true);
    expect(res.d1Result?.attemptsRun).toBe(2);
    expect(res.metrics).toMatchObject({ promptTokens: 36, costUsd: 0.036 });
    expect(usage).toEqual([["D0",10,0.01], ["D1",20,0.02], ["D1",3,0.003], ["D1",3,0.003]]);
    expect(fs.existsSync(path.join(tmp, "dream-telemetry.jsonl"))).toBe(false);
    expect(readCognitiveState(statePath)).toMatchObject({
      protagonistName: "新称呼", personality: { coreIdentity: "作者刚改过的身份" },
    });
    expect(res.d1Result?.bestForgottenCount).toBe(0);
    expect(res.d1Result?.bestAvgScore).toBe(96);
    expect(judgeCalls).toBe(2);
    expect(blindReaderAgentId).toBe("default_agent");
    expect(blindReaderSawRawMarker).toBe(false);
    expect(secondCompressionSawJudgeMarker).toBe(true);
    expect(measureMemoryIndexBytes(state.memoryIndex, state.l1MemoryIndex)).toBeLessThanOrEqual(600);

    const agentsMd = fs.readFileSync(
      path.join(appDataDir, "agents", "sakana_test", "agent_state", "AGENTS.md"),
      "utf8",
    );
    expect(JSON.stringify(state.l1MemoryIndex)).toContain("主人花生过敏");
    expect(agentsMd).not.toContain("主人花生过敏");
  });

  it("NEVER commits D_1 when all attempts fail forgetting check (leaves state and AGENTS.md untouched)", async () => {
    const tmp = mkTmpDir();
    const appDataDir = path.join(tmp, "appdata");
    const agentStateDir = path.join(appDataDir, "agents", "sakana_test", "agent_state");
    fs.mkdirSync(agentStateDir, { recursive: true });
    const agentsMdPath = path.join(agentStateDir, "AGENTS.md");
    fs.writeFileSync(agentsMdPath, "UNTOUCHED_AGENTS_MD", "utf8");

    const statePath = path.join(tmp, "cognitive-state.json");
    const archiveDbPath = path.join(tmp, "cold-archive.sqlite");
    const state = loadOrCreateCognitiveState({
      statePath,
      agentId: "sakana_test",
      companionName: "鱼鱼",
      protagonistName: "主人",
    });

    for (let i = 1; i <= 4; i++) {
      state.memoryIndex.push({
        sceneId: `s${i}`,
        order: i,
        chapter: "live_runtime",
        title: `Scene ${i}`,
        setting: "dm",
        summary: `很长的原始场景描述，用于触发超过 500 字节上限的测试条目 ${i}，需要严格验证失败时不写入。`,
        innerOSArc: `os ${i}`,
        keyFacts: [`fact ${i}`],
        archiveRef: `archive://L0/s${i}`,
      });
    }
    appendColdArchiveRecord(archiveDbPath, {
      archiveId: "arc_s1",
      sceneId: "s1",
      title: "Scene 1",
      setting: "dm",
      items: [
        {
          turnId: "t1",
          sceneId: "s1",
          turnIndexInScene: 1,
          inputText: "我周五去体检",
          predictedOS: "记下",
          committedOS: "记下",
          predictedAction: "好",
          gtActionText: "好",
          osConsistent: true,
          osScore: 100,
          actionScore: 100,
          combinedScore: 100,
          diagnostic: "",
        },
      ],
    });

    const fakeClient = new PenguinServerLLMClient({ baseUrl: "http://localhost:9999" });
    fakeClient.complete = async (prompt: string): Promise<LlmCallResponse> => {
      if (prompt.startsWith("[EMA_D1_COMPRESS]")) {
        return {
          text: JSON.stringify({
            l1MemoryIndex: [
              {
                epochId: "L1_001",
                title: "压缩版",
                timeSpan: "recent",
                sourceSceneIds: ["s1", "s2", "s3", "s4"],
                summary: "非常短但丢了体检事实。",
                emotionalEvolutionArc: "平静",
                consolidatedKeyFacts: [],
              },
            ],
            activeL0: [],
          }),
          thinking: "",
          sessionId: "c1",
          metrics: emptyMetrics(),
        };
      }
      if (prompt.startsWith("[EMA_FACT_TEACHER_PROBES]")) {
        return {
          text: JSON.stringify({ probes: [{ sceneId: "s1", probeQuestion: "周五去干嘛？" }] }),
          thinking: "",
          sessionId: "p1",
          metrics: emptyMetrics(),
        };
      }
      if (prompt.startsWith("[EMA_BLIND_READER_RECALL]")) {
        return {
          text: JSON.stringify({ answers: [{ sceneId: "s1", recall: "不记得" }] }),
          thinking: "",
          sessionId: "b1",
          metrics: emptyMetrics(),
        };
      }
      if (prompt.startsWith("[EMA_FACT_TEACHER_JUDGE]")) {
        return {
          text: JSON.stringify({
            verdicts: [
              {
                sceneId: "s1",
                forgotten: true,
                score: 20,
                missingFact: "周五去体检",
                reason: "完全遗忘",
              },
            ],
          }),
          thinking: "",
          sessionId: "j1",
          metrics: emptyMetrics(),
        };
      }
      throw new Error("unexpected");
    };

    const bytesBefore = measureMemoryIndexBytes(state.memoryIndex, state.l1MemoryIndex);
    const engine = new EmaMicroDreamEngine(
      {
        targetCharacter: "鱼鱼",
        companionAgentId: "sakana_test",
        archiveDbPath,
        statePath,
        appDataDir,
        maxIndexBytes: 500,
        targetIndexBytes: 350,
        d1MaxAttempts: 2,
        d1SampleCount: 1,
      },
      { client: fakeClient },
    );

    const d1 = await engine.runCompressionDreamD1(state, { force: true });
    expect(d1.accepted).toBe(false);
    expect(d1.attemptsRun).toBe(2);
    expect(d1.rejectReason).toContain("forgetting_gate_failed");
    expect(d1.bytesAfter).toBe(bytesBefore);
    expect(state.memoryIndex).toHaveLength(4);
    expect(state.l1MemoryIndex).toHaveLength(0);
    expect(fs.readFileSync(agentsMdPath, "utf8")).toBe("UNTOUCHED_AGENTS_MD");
  });

  it("decodes only the default draw in draw order, but supplies all turns to a same-named custom policy", async () => {
    const {statePath,archiveDbPath,state,turns} = archive();
    for (const sceneId of ["z","m","a"]) appendColdArchiveRecord(archiveDbPath, {
      sceneId, archiveId:"arc_" + sceneId, title:"", setting:"", items:turnsToMemoryItems(sceneId,turns(sceneId)),
    });
    const client = new PenguinServerLLMClient({baseUrl:"http://fixture.invalid"});
    client.complete = async () => ({text:"{}", sessionId:"test", thinking:"", metrics:emptyMetrics()});
    const config = {statePath,archiveDbPath,targetCharacter:"River",companionAgentId:"river",d1SampleCount:2,d1MaxAttempts:1,syncAgentOnDisk:false};
    const random = vi.spyOn(Math,"random").mockReturnValue(0.9);
    const parse = vi.spyOn(JSON,"parse");
    try {
      const engine = new EmaMicroDreamEngine(config, {client});
      await engine.runCompressionDreamD1(state, {force:true});
      const rows = parse.mock.results.flatMap(({value}) =>
        Array.isArray(value) && value[0]?.origin === "live" ? [value[0].sceneId] : []);
      expect(rows).toEqual(["a","z"]);
    } finally {
      parse.mockRestore();
      random.mockRestore();
    }
    const provided: string[] = [];
    const engine = new EmaMicroDreamEngine({...config, selector:{
      id:"random-trajectory-selector",
      select(rows,n) {
        provided.push(...rows.map(r => r.items[1].turnId));
        return rows.slice(-n);
      },
    }}, {client});
    await engine.runCompressionDreamD1(state, {force:true});
    expect(provided).toEqual(["z#2","m#2","a#2"]);
  });

  it("checks the same sample with replacement policies and stops maintenance on disposal", async () => {
    const tmp = mkTmpDir(), statePath = path.join(tmp, "state.json"), archiveDbPath = path.join(tmp, "archive.sqlite");
    const state = loadOrCreateCognitiveState({statePath, agentId:"a", companionName:"A", protagonistName:"B"});
    const scene = {sceneId:"s", title:"title", setting:"here"};
    const archiveRef = appendColdArchiveRecord(archiveDbPath, {...scene, archiveId:"a", items:[]});
    state.memoryIndex.push({...scene, archiveRef, chapter:"test", order:1, innerOSArc:"", keyFacts:[], summary:"old".repeat(300)});
    const client = new PenguinServerLLMClient({baseUrl:"http://fixture.invalid"});
    let selects = 0, checks = 0, requests = 0;
    client.complete = async () => ({
      text: JSON.stringify({activeL0:[{sceneId:"s",summary:"short"}]}),
      sessionId:String(++requests), thinking:"", metrics:emptyMetrics(),
    });
    const engine = new EmaMicroDreamEngine({
      statePath, archiveDbPath, targetCharacter:"A", companionAgentId:"a", syncAgentOnDisk:false,
      selector:{id:"first", select(rows) { selects++; return rows.slice(0, 1); }},
      teacher:{id:"local", async evaluateForgetting({sampledTrajectories:[row]}) {
        // An accidental pass for the wrong sample must never publish a revision.
        const sceneId = ++checks === 1 ? "other" : row.sceneId;
        return {
          sampledCount:1, forgottenCount:0, avgScore:100, passed:true, inconclusive:false,
          verdicts:[{sceneId, archiveRef, probeQuestion:"?", blindRecall:"old", forgotten:false, score:100, reason:"ok"}],
          missingFacts:[], metrics:emptyMetrics(),
        };
      }},
    }, {client});
    const coordinator = new EmaMicroDreamCoordinator({engine, state});
    expect(await coordinator.triggerD1()).toMatchObject({accepted:true, attemptsRun:2});
    expect(state.memoryIndex[0].summary).toBe("short");
    expect(coordinator.getStatus()).toMatchObject({selectorId:"first", teacherId:"local", d1Runs:1});
    coordinator.dispose();
    expect(await coordinator.triggerD1()).toBeNull();
    expect({selects, checks, requests}).toEqual({selects:1, checks:2, requests:2});
  });

  it("marks BlindReaderForgettingTeacher inconclusive (passed=false) on empty trajectories or malformed JSON", async () => {
    const fakeClient = new PenguinServerLLMClient({ baseUrl: "http://localhost:9999" });
    fakeClient.complete = async (): Promise<LlmCallResponse> => ({
      text: "BROKEN JSON",
      thinking: "",
      sessionId: "bad",
      metrics: emptyMetrics(),
    });
    const teacher = new BlindReaderForgettingTeacher({ client: fakeClient });

    const emptyRes = await teacher.evaluateForgetting({
      candidateIndexMarkdown: "idx",
      sampledTrajectories: [],
      targetCharacter: "鱼鱼",
    });
    expect(emptyRes.inconclusive).toBe(true);
    expect(emptyRes.passed).toBe(false);

    const badJsonRes = await teacher.evaluateForgetting({
      candidateIndexMarkdown: "idx",
      sampledTrajectories: [
        {
          archiveId: "a1",
          sceneId: "s1",
          title: "S1",
          setting: "dm",
          archivedAt: "2026-12-07T00:00:00Z",
          items: [],
        },
      ],
      targetCharacter: "鱼鱼",
    });
    expect(badJsonRes.inconclusive).toBe(true);
    expect(badJsonRes.passed).toBe(false);
    expect(badJsonRes.inconclusiveReason).toBe("probes_json_parse_failed");
  });

  it("blocks stale background D_1 commit after concurrent human ArchiveView edit via cross-process CAS", () => {
    const dir = mkTmpDir();
    const statePath = path.join(dir, "cognitive-state.json");
    const initial = loadOrCreateCognitiveState({
      statePath,
      agentId: "sakana_cas",
      companionName: "鱼鱼",
    });
    initial.memoryIndex.push({
      sceneId: "s1",
      order: 1,
      chapter: "live",
      title: "旧标题",
      setting: "dm",
      summary: "旧摘要",
      innerOSArc: "",
      keyFacts: ["旧事实"],
      archiveRef: "cold://1",
    });
    saveCognitiveState(statePath, initial);
    const snapshotRev = initial.updatedAt;

    // Simulate human ArchiveView edit while D_1 was computing off snapshotRev
    const { state: edited } = mutateCognitiveStateAtomic(statePath, initial, (latest) => ({
      nextState: {
        ...latest,
        memoryIndex: latest.memoryIndex.map((m) =>
          m.sceneId === "s1" ? { ...m, title: "人工纠偏标题" } : m,
        ),
      },
      result: true,
    }));
    expect(edited.updatedAt).not.toBe(snapshotRev);

    // Stale D_1 attempting to commit off snapshotRev MUST throw StaleCognitiveStateError!
    expect(() =>
      saveCognitiveStateIfUnchanged(statePath, { ...initial, memoryIndex: [] }, snapshotRev),
    ).toThrow(StaleCognitiveStateError);

    // Human edit remains intact on disk!
    expect(readCognitiveState(statePath)?.memoryIndex[0].title).toBe("人工纠偏标题");
    expect(fs.existsSync(statePath)).toBe(false);
  });

  it.each(["direct", "qqbot:c2c:other"])("does not assign a pinned group to a %s summary", async (channel) => {
    const dir = mkTmpDir();
    const statePath = path.join(dir, "cognitive-state.json");
    const archiveDbPath = path.join(dir, "cold-archive.sqlite");
    const state = loadOrCreateCognitiveState({
      statePath,
      agentId: "sakana_d0",
      companionName: "Sakana",
      protagonistName: "测试用户",
    });

    const client = new PenguinServerLLMClient({ baseUrl: "http://fixture.invalid" });
    client.readRouteSessionTurns = async () => ({
      sessionId: "session", tracePaths: [],
      turns: [{
        turnId: "t1", turnIndex: 1, timestamp: "2026-12-07T10:00:00.000Z",
        channel, sender: "user", inputText: "first message", latentOS: "", actionText: "ok",
      }],
    });
    const group = "qqbot:group:GROUP1";
    client.complete = async () => ({
      text: JSON.stringify({ title: "one", summary: "recorded", scope: group, channelId: group }),
      sessionId: "worker", thinking: "", metrics: emptyMetrics(),
    });
    const engine = new EmaMicroDreamEngine({
      companionAgentId: "sakana_d0", targetCharacter: "Sakana", statePath,
      archiveDbPath, syncAgentOnDisk: false,
      memoryRoute: { channelId: group, scope: group },
    }, { client });
    const result = await engine.runMicroDreamD0(state, { routeSessionId: "session" });
    expect(result.status).toBe("committed");
    expect(result.newSceneItem?.scope).toBeUndefined();
    expect(state.memoryIndex[0].setting).toContain(channel);
    const stored = readCognitiveState(statePath);
    expect(stored?.memoryIndex[0].setting).toContain(channel);
    expect(JSON.stringify(stored)).not.toContain(group);
  });
});
