import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  BlindReaderForgettingTeacher,
  EmaMicroDreamCoordinator,
  EmaMicroDreamEngine,
  PenguinServerLLMClient,
  RandomTrajectorySelector,
  appendColdArchiveRecord,
  emptyMetrics,
  findLatestAssistantForkPositionInTrace,
  loadOrCreateCognitiveState,
  measureMemoryIndexBytes,
  planIndexMigration,
  readColdArchiveRecords,
  type ForkCompleteOptions,
  type ForkCompleteResponse,
  type LlmCallOptions,
  type LlmCallResponse,
} from "../src/index.js";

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

describe("Micro-Dreaming D_0 & Forgetting-Checked Compression D_1", () => {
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
  });

  it("runs D_0 via fork at exact snapshot position, rejects invalid JSON without advancing cursor, and flushes AGENTS.md via coordinator idle flush", async () => {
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

    const forkCalls: Array<{ sourceSessionId: string; options?: ForkCompleteOptions }> = [];
    let returnMalformed = true;
    const fakeClient = new PenguinServerLLMClient({ baseUrl: "http://localhost:9999" });
    fakeClient.completeInFork = async (
      sourceSessionId: string,
      _prompt: string,
      opts?: ForkCompleteOptions,
    ): Promise<ForkCompleteResponse> => {
      forkCalls.push({ sourceSessionId, options: opts });
      if (returnMalformed) {
        return {
          text: "NOT VALID JSON",
          thinking: "",
          sessionId: "fork-bad",
          usedFork: true,
          forkedFromSessionId: sourceSessionId,
          metrics: emptyMetrics(),
        };
      }
      return {
        text: JSON.stringify({
          title: "试讲改期下周三",
          summary: "主人私聊告诉我试讲从周五改到了下周三，我答应下周三给他加油。",
          innerOSArc: "认真记住改期并温柔鼓励。",
          keyFacts: ["主人试讲从周五改期至下周三（来源：qqbot私聊）"],
        }),
        thinking: "",
        sessionId: "fork-session-1",
        usedFork: true,
        forkedFromSessionId: sourceSessionId,
        metrics: emptyMetrics(),
      };
    };

    const statePath = path.join(tmp, "cognitive-state.json");
    const archiveDbPath = path.join(tmp, "cold-archive.sqlite");
    const telemetryPath = path.join(tmp, "dream-telemetry.jsonl");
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
        telemetryPath,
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
    expect(state.memoryIndex).toHaveLength(0);
    expect(state.sessionTurnCursors["sess-test-1"]).toBeUndefined();
    expect(forkCalls[0].options?.forkPosition).toEqual({ fileIndex: 1, ordinal: 2 });

    // 2. Valid D_0 commits via coordinator, defers AGENTS.md sync, and flushes cleanly on flushOnIdle()
    returnMalformed = false;
    const coordinator = new EmaMicroDreamCoordinator({
      engine,
      state,
      idleFlushMs: 60_000,
      refreshSessionOnIdle: false,
    });

    const d0 = await coordinator.triggerD0("sess-test-1", { tracePathOverride: tracePath });
    expect(d0?.status).toBe("committed");
    expect(d0?.usedFork).toBe(true);
    expect(d0?.agentsMdSynced).toBe(false);
    expect(state.memoryIndex).toHaveLength(1);
    expect(state.memoryIndex[0].sceneId).toBe("live_s-test-1_1_1");
    expect(state.sessionTurnCursors["sess-test-1"]).toBe(1);

    // Cold archive holds idempotent raw trajectory (no duplicate even after failed attempt!)
    const archived = readColdArchiveRecords(archiveDbPath);
    expect(archived).toHaveLength(1);
    expect(archived[0].items[0].inputText).toContain("下周三");

    // AGENTS.md untouched during active burst, coordinator status tracks pending revision
    expect(fs.readFileSync(agentsMdPath, "utf8")).toBe("ORIGINAL_AGENTS_MD");
    expect(coordinator.getStatus().agentsSyncPending).toBe(true);

    // Coordinator flushOnIdle writes deferred AGENTS.md and clears pending revision
    await coordinator.flushOnIdle();
    expect(fs.readFileSync(agentsMdPath, "utf8")).toContain("试讲改期下周三");
    expect(coordinator.getStatus().agentsSyncPending).toBe(false);
    coordinator.dispose();
  });

  it("triggers D_1 when index exceeds maxIndexBytes, retries with Judge feedback, enforces neutral Blind Reader isolation, and uses distinct prompt headers", async () => {
    const tmp = mkTmpDir();
    const appDataDir = path.join(tmp, "appdata");
    fs.mkdirSync(path.join(appDataDir, "agents", "sakana_test", "agent_state"), { recursive: true });

    const statePath = path.join(tmp, "cognitive-state.json");
    const archiveDbPath = path.join(tmp, "cold-archive.sqlite");
    const telemetryPath = path.join(tmp, "dream-telemetry.jsonl");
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

    const expectedNewSceneId = "live_s-test-2_1_1";
    let compressionAttempt = 0;
    let blindReaderSawRawMarker = false;
    let blindReaderAgentId = "";
    let judgeCalls = 0;
    let secondCompressionSawJudgeMarker = false;

    const fakeClient = new PenguinServerLLMClient({ baseUrl: "http://localhost:9999" });
    fakeClient.completeInFork = async (): Promise<ForkCompleteResponse> => ({
      text: JSON.stringify({
        title: "花生过敏与周三评审",
        summary: "主人明确交代自己花生过敏，并且周三下午三点有架构评审会需要记住。",
        innerOSArc: "高度重视健康禁忌与重要日程。",
        keyFacts: ["主人花生过敏", "周三下午三点架构评审会"],
      }),
      thinking: "",
      sessionId: "fork-2",
      usedFork: true,
      metrics: emptyMetrics(),
    });

    fakeClient.complete = async (prompt: string, opts?: LlmCallOptions): Promise<LlmCallResponse> => {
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
            metrics: emptyMetrics(),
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
          metrics: emptyMetrics(),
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
        telemetryPath,
        appDataDir,
        syncAgentOnDisk: true,
        maxIndexBytes: 900,
        targetIndexBytes: 600,
        d1MaxAttempts: 3,
        d1SampleCount: 3,
        d1PassMinScore: 85,
        selector: new RandomTrajectorySelector(() => 0.1),
      },
      { client: fakeClient },
    );

    const res = await engine.runMicroDreamD0(state, {
      routeSessionId: "sess-test-2",
      tracePathOverride: tracePath,
    });

    expect(res.d1Triggered).toBe(true);
    expect(res.d1Result?.accepted).toBe(true);
    expect(res.d1Result?.attemptsRun).toBe(2);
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
    expect(agentsMd).toContain("主人花生过敏");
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
        maxIndexBytes: 900,
        targetIndexBytes: 700,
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

  it("coalesces D0 runs with d0MinBatchTurns=4, triggers after d0BatchDelayMs debounce, flushes pending D0 on flushOnIdle, resolves dynamic d0ModelResolver, and records provider/modelId in dream-telemetry.jsonl", async () => {
    const tmp = mkTmpDir();
    const appDataDir = path.join(tmp, "appdata");
    const agentStateDir = path.join(appDataDir, "agents", "sakana_test", "agent_state");
    fs.mkdirSync(agentStateDir, { recursive: true });
    const agentsMdPath = path.join(agentStateDir, "AGENTS.md");
    fs.writeFileSync(agentsMdPath, "INITIAL_AGENTS_MD", "utf8");

    const tracePath = path.join(tmp, "sess-batch_001.jsonl");
    let turnCounter = 0;
    const appendTurn = () => {
      turnCounter += 1;
      const lines = fs.existsSync(tracePath) ? fs.readFileSync(tracePath, "utf8") : "";
      const newLines = [
        JSON.stringify({
          type: "model_msg",
          timestamp: new Date(Date.UTC(2026, 11, 11, 1, turnCounter)).toISOString(),
          payload: {
            type: "text",
            role: "user",
            text: `<Input><World>qqbot</World><Channel>qqbot:c2c:owner</Channel><Name>主人</Name><Message id="m${turnCounter}">第${turnCounter}轮消息</Message></Input>`,
          },
        }),
        JSON.stringify({
          type: "model_msg",
          timestamp: new Date(Date.UTC(2026, 11, 11, 1, turnCounter, 2)).toISOString(),
          payload: {
            type: "text",
            role: "assistant",
            text: `<OS>记住第${turnCounter}轮</OS><Action>收到第${turnCounter}轮啦</Action>`,
          },
        }),
      ].join("\n") + "\n";
      fs.writeFileSync(tracePath, lines + newLines, "utf8");
    };

    const completeCalls: Array<{ options?: LlmCallOptions }> = [];
    let currentDynamicModel = {
      provider: "penguin-go",
      modelId: "deepseek-flash",
      thinkingLevel: "low" as const,
    };
    const fakeClient = new PenguinServerLLMClient({ baseUrl: "http://localhost:9999" });
    fakeClient.resolveRouteSession = async (_agentId, sid) => ({
      sessionId: sid,
      agentId: "sakana_test",
      projectId: "default_project",
      status: "idle",
      tracePath,
    });
    fakeClient.complete = async (_prompt, opts) => {
      completeCalls.push({ options: opts });
      return {
        text: JSON.stringify({
          title: `归档#${completeCalls.length}`,
          summary: `合并归档第${completeCalls.length}批`,
          innerOSArc: "稳定记录",
          keyFacts: [`事实${completeCalls.length}`],
        }),
        thinking: "",
        sessionId: `d0-ep-${completeCalls.length}`,
        metrics: {
          ...emptyMetrics(),
          promptTokens: 1100,
          cachedTokens: 400,
          responseTokens: 150,
        },
      };
    };

    const statePath = path.join(tmp, "cognitive-state.json");
    const archiveDbPath = path.join(tmp, "cold-archive.sqlite");
    const telemetryPath = path.join(tmp, "dream-telemetry.jsonl");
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
        evaluatorAgentId: "ema_d0_summarizer",
        archiveDbPath,
        statePath,
        telemetryPath,
        appDataDir,
        syncAgentOnDisk: true,
        syncAgentsPolicy: "on_idle_or_d1",
        d0ExecutionMode: "incremental",
        d0ModelResolver: () => currentDynamicModel,
      },
      { client: fakeClient },
    );

    const coordinator = new EmaMicroDreamCoordinator({
      engine,
      state,
      d0MinBatchTurns: 4,
      d0BatchDelayMs: 60,
      idleFlushMs: 60_000,
      refreshSessionOnIdle: false,
    });

    try {
      // 1. 3 notifications (< 4) do not trigger D0 immediately
      appendTurn();
      coordinator.notifyBatchProcessed("sess-batch");
      appendTurn();
      coordinator.notifyBatchProcessed("sess-batch");
      appendTurn();
      coordinator.notifyBatchProcessed("sess-batch");
      await new Promise((r) => setTimeout(r, 15));
      expect(completeCalls).toHaveLength(0);

      // 2. 4th notification immediately triggers 1 coalesced D0 run (not 4!)
      appendTurn();
      coordinator.notifyBatchProcessed("sess-batch");
      await new Promise((r) => setTimeout(r, 40));
      expect(completeCalls).toHaveLength(1);
      expect(completeCalls[0].options?.agentId).toBe("ema_d0_summarizer");
      expect(completeCalls[0].options?.provider).toBe("penguin-go");
      expect(completeCalls[0].options?.modelId).toBe("deepseek-flash");

      // 3. 2 notifications (< 4) trigger after d0BatchDelayMs debounce using updated d0ModelResolver
      currentDynamicModel = {
        provider: "penguin-go",
        modelId: "gemini-3.1-flash-lite",
        thinkingLevel: "low",
      };
      appendTurn();
      coordinator.notifyBatchProcessed("sess-batch");
      appendTurn();
      coordinator.notifyBatchProcessed("sess-batch");
      expect(completeCalls).toHaveLength(1);
      await new Promise((r) => setTimeout(r, 100));
      expect(completeCalls).toHaveLength(2);
      expect(completeCalls[1].options?.modelId).toBe("gemini-3.1-flash-lite");

      // 4. Pending batch notifications (< 4) are flushed immediately by flushOnIdle() before AGENTS.md sync
      appendTurn();
      coordinator.notifyBatchProcessed("sess-batch");
      expect(completeCalls).toHaveLength(2);
      await coordinator.flushOnIdle();
      expect(completeCalls).toHaveLength(3);
      expect(fs.readFileSync(agentsMdPath, "utf8")).toContain("归档#3");

      // 5. dream-telemetry.jsonl writes provider and modelId on every D0 entry
      const telemetryLines = fs
        .readFileSync(telemetryPath, "utf8")
        .trim()
        .split(/\r?\n/)
        .map((l) => JSON.parse(l));
      expect(telemetryLines).toHaveLength(3);
      expect(telemetryLines[0].provider).toBe("penguin-go");
      expect(telemetryLines[0].modelId).toBe("deepseek-flash");
      expect(telemetryLines[1].provider).toBe("penguin-go");
      expect(telemetryLines[1].modelId).toBe("gemini-3.1-flash-lite");
    } finally {
      coordinator.dispose();
    }
  });

  it("queues a second D0 run when 4 notifyBatchProcessed calls arrive while a previous D0 is still in-flight without losing turns or sticking pendingD0", async () => {
    const tmp = mkTmpDir();
    const appDataDir = path.join(tmp, "appdata");
    fs.mkdirSync(path.join(appDataDir, "agents", "sakana_test", "agent_state"), { recursive: true });
    const tracePath = path.join(tmp, "sess-overlap_001.jsonl");
    let turnCounter = 0;
    const appendTurn = () => {
      turnCounter += 1;
      const prev = fs.existsSync(tracePath) ? fs.readFileSync(tracePath, "utf8") : "";
      fs.writeFileSync(
        tracePath,
        prev +
          [
            JSON.stringify({
              type: "model_msg",
              timestamp: new Date(Date.UTC(2026, 11, 11, 2, turnCounter)).toISOString(),
              payload: {
                type: "text",
                role: "user",
                text: `<Input><World>qqbot</World><Channel>qqbot:c2c:owner</Channel><Name>主人</Name><Message id="o${turnCounter}">并发消息${turnCounter}</Message></Input>`,
              },
            }),
            JSON.stringify({
              type: "model_msg",
              timestamp: new Date(Date.UTC(2026, 11, 11, 2, turnCounter, 1)).toISOString(),
              payload: {
                type: "text",
                role: "assistant",
                text: `<OS>收到${turnCounter}</OS><Action>回复${turnCounter}</Action>`,
              },
            }),
          ].join("\n") + "\n",
        "utf8",
      );
    };

    let releaseFirstD0!: () => void;
    const firstD0Gate = new Promise<void>((resolve) => {
      releaseFirstD0 = resolve;
    });
    let firstD0EnteredResolve!: () => void;
    const firstD0Entered = new Promise<void>((resolve) => {
      firstD0EnteredResolve = resolve;
    });

    let callSeq = 0;
    const fakeClient = new PenguinServerLLMClient({ baseUrl: "http://localhost:9999" });
    fakeClient.resolveRouteSession = async (_agentId, sid) => ({
      sessionId: sid,
      agentId: "sakana_test",
      projectId: "default_project",
      status: "idle",
      tracePath,
    });
    fakeClient.complete = async (): Promise<LlmCallResponse> => {
      callSeq += 1;
      const mySeq = callSeq;
      if (mySeq === 1) {
        firstD0EnteredResolve();
        await firstD0Gate;
      }
      return {
        text: JSON.stringify({
          title: `并发归档#${mySeq}`,
          summary: `归档批次#${mySeq}`,
          innerOSArc: "稳定",
          keyFacts: [`事实${mySeq}`],
        }),
        thinking: "",
        sessionId: `d0-ov-${mySeq}`,
        metrics: emptyMetrics(),
      };
    };

    const statePath = path.join(tmp, "cognitive-state.json");
    const archiveDbPath = path.join(tmp, "cold-archive.sqlite");
    const telemetryPath = path.join(tmp, "dream-telemetry.jsonl");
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
        evaluatorAgentId: "ema_d0_summarizer",
        archiveDbPath,
        statePath,
        telemetryPath,
        appDataDir,
        syncAgentOnDisk: false,
        d0ExecutionMode: "incremental",
      },
      { client: fakeClient },
    );

    const coordinator = new EmaMicroDreamCoordinator({
      engine,
      state,
      d0MinBatchTurns: 4,
      d0BatchDelayMs: 60_000,
      idleFlushMs: 60_000,
      refreshSessionOnIdle: false,
    });

    try {
      // Seed turn 1 and start D0 #1 (blocks inside complete)
      appendTurn();
      const firstRunPromise = coordinator.triggerD0("sess-overlap");
      await firstD0Entered;
      expect(coordinator.getStatus().running).toBe(true);

      // While D0 #1 is still in-flight, 4 new batches arrive
      for (let i = 0; i < 4; i++) {
        appendTurn();
        coordinator.notifyBatchProcessed("sess-overlap");
      }
      expect(coordinator.getStatus().pendingD0).toBe(true);

      // Release D0 #1 -> queued D0 #2 MUST execute automatically and clear pendingD0
      releaseFirstD0();
      await firstRunPromise;
      await coordinator.flushOnIdle();

      expect(callSeq).toBe(2);
      expect(coordinator.getStatus().d0Runs).toBe(2);
      expect(coordinator.getStatus().pendingD0).toBe(false);
      expect(state.sessionTurnCursors["sess-overlap"]).toBe(5);
    } finally {
      coordinator.dispose();
    }
  });

  it("flushes buffered turns of previous session on routeSessionId switch and passes explicit d0ModelResolver model to D1", async () => {
    const tmp = mkTmpDir();
    const appDataDir = path.join(tmp, "appdata");
    fs.mkdirSync(path.join(appDataDir, "agents", "sakana_test", "agent_state"), { recursive: true });
    const traceA = path.join(tmp, "sess-A_001.jsonl");
    const traceB = path.join(tmp, "sess-B_001.jsonl");
    const writeTrace = (filePath: string, prefix: string) => {
      fs.writeFileSync(
        filePath,
        [
          JSON.stringify({
            type: "model_msg",
            timestamp: "2026-12-11T03:00:00Z",
            payload: {
              type: "text",
              role: "user",
              text: `<Input><World>qqbot</World><Channel>qqbot:c2c:owner</Channel><Name>主人</Name><Message id="${prefix}1">${prefix}内容</Message></Input>`,
            },
          }),
          JSON.stringify({
            type: "model_msg",
            timestamp: "2026-12-11T03:00:01Z",
            payload: {
              type: "text",
              role: "assistant",
              text: `<OS>记住${prefix}</OS><Action>好的${prefix}</Action>`,
            },
          }),
        ].join("\n") + "\n",
        "utf8",
      );
    };
    writeTrace(traceA, "A");
    writeTrace(traceB, "B");

    const seenCalls: Array<{ promptHead: string; provider?: string; modelId?: string }> = [];
    let lastProbedSceneId = "";
    const fakeClient = new PenguinServerLLMClient({ baseUrl: "http://localhost:9999" });
    fakeClient.resolveRouteSession = async (_agentId, sid) => ({
      sessionId: sid,
      agentId: "sakana_test",
      projectId: "default_project",
      status: "idle",
      tracePath: sid === "sess-A" ? traceA : traceB,
    });
    fakeClient.complete = async (prompt, opts): Promise<LlmCallResponse> => {
      seenCalls.push({
        promptHead: prompt.slice(0, 24),
        provider: opts?.provider,
        modelId: opts?.modelId,
      });
      if (prompt.startsWith("[EMA_D1_COMPRESS]")) {
        return {
          text: JSON.stringify({
            l1MemoryIndex: [
              {
                epochId: "L1_001",
                title: "合并阶段",
                timeSpan: "今天",
                sourceSceneIds: state.memoryIndex.map((m) => m.sceneId),
                summary: "浓缩记忆",
                emotionalEvolutionArc: "平稳",
                consolidatedKeyFacts: ["核心事实"],
              },
            ],
            activeL0: [],
          }),
          thinking: "",
          sessionId: "d1-comp",
          metrics: emptyMetrics(),
        };
      }
      if (prompt.startsWith("[EMA_FACT_TEACHER_PROBES]")) {
        const sceneMatch = prompt.match(/### Scene ([^\s(]+)/);
        lastProbedSceneId = sceneMatch ? sceneMatch[1] : state.memoryIndex[0].sceneId;
        return {
          text: JSON.stringify({
            probes: [{ sceneId: lastProbedSceneId, probeQuestion: "发生了什么？" }],
          }),
          thinking: "",
          sessionId: "p1",
          metrics: emptyMetrics(),
        };
      }
      if (prompt.startsWith("[EMA_BLIND_READER_RECALL]")) {
        return {
          text: JSON.stringify({
            answers: [{ sceneId: lastProbedSceneId || state.memoryIndex[0].sceneId, recall: "浓缩记忆与核心事实" }],
          }),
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
                sceneId: lastProbedSceneId || state.memoryIndex[0].sceneId,
                forgotten: false,
                score: 95,
                reason: "一致",
              },
            ],
          }),
          thinking: "",
          sessionId: "j1",
          metrics: emptyMetrics(),
        };
      }
      return {
        text: JSON.stringify({
          title: prompt.includes("A内容") ? "归档A" : "归档B",
          summary: prompt.includes("A内容") ? "来自会话A的事实" : "来自会话B的事实",
          innerOSArc: "记住",
          keyFacts: [prompt.includes("A内容") ? "A事实" : "B事实"],
        }),
        thinking: "",
        sessionId: "d0-ok",
        metrics: emptyMetrics(),
      };
    };

    const statePath = path.join(tmp, "cognitive-state.json");
    const archiveDbPath = path.join(tmp, "cold-archive.sqlite");
    const telemetryPath = path.join(tmp, "dream-telemetry.jsonl");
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
        evaluatorAgentId: "ema_d0_summarizer",
        archiveDbPath,
        statePath,
        telemetryPath,
        appDataDir,
        syncAgentOnDisk: false,
        maxIndexBytes: 500,
        targetIndexBytes: 350,
        d1SampleCount: 1,
        d0ExecutionMode: "incremental",
        d0ModelResolver: () => ({
          provider: "penguin-go",
          modelId: "deepseek-flash",
          thinkingLevel: "low",
        }),
      },
      { client: fakeClient },
    );

    const coordinator = new EmaMicroDreamCoordinator({
      engine,
      state,
      d0MinBatchTurns: 4,
      d0BatchDelayMs: 60_000,
      idleFlushMs: 60_000,
      refreshSessionOnIdle: false,
    });

    try {
      // Buffer 1 turn on sess-A (< 4), then switch directly to sess-B
      coordinator.notifyBatchProcessed("sess-A");
      coordinator.notifyBatchProcessed("sess-B");
      await coordinator.flushOnIdle();

      expect(state.sessionTurnCursors["sess-A"]).toBe(1);
      expect(state.sessionTurnCursors["sess-B"]).toBe(1);
      expect(state.memoryIndex.map((m) => m.title)).toEqual(["归档A", "归档B"]);

      // Also verify D1 passes the explicit resolved model to client.complete + telemetry
      state.memoryIndex.push(
        {
          sceneId: "extra_pad_1",
          order: 3,
          chapter: "live_runtime",
          title: "填充长度用于触发D1压缩阈值检查",
          setting: "dm",
          summary: "这是一段足够长的摘要文本用于超过900字节触发D1压缩阈值".repeat(12),
          innerOSArc: "记录",
          keyFacts: ["事实X", "事实Y"],
        },
      );
      seenCalls.length = 0;
      const d1 = await engine.runCompressionDreamD1(state, { force: true });
      expect(d1.accepted).toBe(true);
      const d1CompCall = seenCalls.find((c) => c.promptHead.startsWith("[EMA_D1_COMPRESS]"));
      expect(d1CompCall?.provider).toBe("penguin-go");
      expect(d1CompCall?.modelId).toBe("deepseek-flash");

      const telemetryLines = fs
        .readFileSync(telemetryPath, "utf8")
        .trim()
        .split(/\r?\n/)
        .map((l) => JSON.parse(l));
      const d1Record = telemetryLines.find((r) => r.kind === "D1");
      expect(d1Record?.provider).toBe("penguin-go");
      expect(d1Record?.modelId).toBe("deepseek-flash");
    } finally {
      coordinator.dispose();
    }
  });
});
