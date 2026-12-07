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
  emptyMetrics,
  findLatestAssistantForkPositionInTrace,
  loadOrCreateCognitiveState,
  measureMemoryIndexBytes,
  readColdArchiveRecords,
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

describe("Micro-Dreaming D_0 & Continuous Forgetting-Checked Compression D_1", () => {
  it("finds the exact 0-based root assistant ordinal while skipping compaction spans and subagents", () => {
    const trace = [
      JSON.stringify({ type: "event_msg", payload: { type: "session_meta" } }), // 0
      JSON.stringify({ type: "model_msg", origin: [], payload: { type: "text", role: "user", text: "hi" } }), // 1
      JSON.stringify({ type: "model_msg", origin: [], payload: { type: "text", role: "assistant", text: "hello!" } }), // 2
      JSON.stringify({ type: "event_msg", payload: { type: "compaction_begin" } }), // 3
      JSON.stringify({ type: "model_msg", origin: [], payload: { type: "text", role: "assistant", text: "[summary] inside compaction" } }), // 4 (must skip)
      JSON.stringify({ type: "event_msg", payload: { type: "compaction_end" } }), // 5
      JSON.stringify({ type: "model_msg", origin: ["sub-1"], payload: { type: "text", role: "assistant", text: "subagent reply" } }), // 6 (must skip)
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

  it("runs D_0 via fork, archives raw turns idempotently, and defers AGENTS.md sync until idle", async () => {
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

    const forkCalls: Array<{ sourceSessionId: string; prompt: string }> = [];
    const fakeClient = new PenguinServerLLMClient({ baseUrl: "http://localhost:9999" });
    fakeClient.completeInFork = async (
      sourceSessionId: string,
      prompt: string,
      _opts?: LlmCallOptions,
    ): Promise<ForkCompleteResponse> => {
      forkCalls.push({ sourceSessionId, prompt });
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

    const d0 = await engine.runMicroDreamD0(state, {
      routeSessionId: "sess-test-1",
      tracePathOverride: tracePath,
    });

    expect(d0.skipped).toBe(false);
    expect(d0.usedFork).toBe(true);
    expect(d0.archivedTurnsCount).toBe(1);
    expect(d0.d1Triggered).toBe(false);
    expect(d0.agentsMdSynced).toBe(false);
    expect(forkCalls).toHaveLength(1);
    expect(forkCalls[0].sourceSessionId).toBe("sess-test-1");
    expect(state.memoryIndex).toHaveLength(1);
    expect(state.memoryIndex[0].archiveRef).toBe("archive://L0/live_001");
    expect(state.sessionTurnCursors["sess-test-1"]).toBe(1);

    // Cold archive holds the lossless raw trajectory
    const archived = readColdArchiveRecords(archiveDbPath);
    expect(archived).toHaveLength(1);
    expect(archived[0].items[0].inputText).toContain("下周三");

    // AGENTS.md was NOT churned mid-burst (preserving foreground KV cache)
    expect(fs.readFileSync(agentsMdPath, "utf8")).toBe("ORIGINAL_AGENTS_MD");

    // Second D_0 with no new turns is idempotent no-op
    const d0Again = await engine.runMicroDreamD0(state, {
      routeSessionId: "sess-test-1",
      tracePathOverride: tracePath,
    });
    expect(d0Again.skipped).toBe(true);
    expect(forkCalls).toHaveLength(1);

    // Coordinator idle flush writes deferred AGENTS.md cleanly
    const coordinator = new EmaMicroDreamCoordinator({
      engine,
      state,
      idleFlushMs: 60_000,
      refreshSessionOnIdle: false,
    });
    // Mark pending sync through engine
    engine.syncAgentsMd(state);
    expect(fs.readFileSync(agentsMdPath, "utf8")).toContain("试讲改期下周三");
    coordinator.dispose();
  });

  it("triggers D_1 when index exceeds maxIndexBytes, retries on Teacher-detected forgetting, and enforces Blind Reader isolation", async () => {
    const tmp = mkTmpDir();
    const appDataDir = path.join(tmp, "appdata");
    fs.mkdirSync(path.join(appDataDir, "agents", "sakana_test", "agent_state"), { recursive: true });

    const statePath = path.join(tmp, "cognitive-state.json");
    const archiveDbPath = path.join(tmp, "cold-archive.sqlite");
    const telemetryPath = path.join(tmp, "dream-telemetry.jsonl");
    const tracePath = path.join(tmp, "sess-test-2_001.jsonl");
    const rawSecretToken = "RAW_TRAJECTORY_UNIQUE_MARKER_847291";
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

    // Seed verbose L0 items so D_0 pushes rendered index past our unit-test threshold (900 bytes -> 600 bytes)
    for (let i = 1; i <= 5; i++) {
      state.memoryIndex.push({
        sceneId: `seed_00${i}`,
        order: i,
        chapter: "live_runtime",
        title: `日常长聊天记录_${i}`,
        setting: `2026-12-0${i} · qqbot:c2c:owner`,
        summary: `这是一段故意写得很冗长的日常寒暄记录，用来模拟多天累积后 Memory Index 超过 32KB 上限的场景编号 ${i}。`,
        innerOSArc: `陪伴主人的日常细碎心情记录编号 ${i}。`,
        keyFacts: [`日常观察事实_${i}：主人晚上十一点后不喝咖啡`],
        archiveRef: `archive://L0/seed_00${i}`,
      });
    }

    let compressionAttempt = 0;
    let blindReaderSawRawMarker = false;
    let secondCompressionSawMissingFact = false;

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

    fakeClient.complete = async (prompt: string): Promise<LlmCallResponse> => {
      // 1. D_1 compression prompt
      if (prompt.includes("D_1 连续无损压缩")) {
        compressionAttempt += 1;
        if (compressionAttempt === 2 && prompt.includes("花生过敏")) {
          secondCompressionSawMissingFact = true;
        }
        if (compressionAttempt === 1) {
          // Attempt 1: fits within 600 bytes, but accidentally forgets "花生过敏"!
          return {
            text: JSON.stringify({
              l1MemoryIndex: [
                {
                  epochId: "L1_001",
                  title: "十二月初日常",
                  timeSpan: "2026-12-01~07",
                  sourceSceneIds: ["seed_001", "seed_002", "seed_003", "seed_004", "seed_005", "live_006"],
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
        // Attempt 2: incorporates the missing fact "花生过敏" AND stays within 600 bytes!
        return {
          text: JSON.stringify({
            l1MemoryIndex: [
              {
                epochId: "L1_001",
                title: "十二月初日常与禁忌",
                timeSpan: "2026-12-01~07",
                sourceSceneIds: ["seed_001", "seed_002", "seed_003", "seed_004", "seed_005", "live_006"],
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

      // 2. Teacher probe generation
      if (prompt.includes("记忆评测教师（Fact Teacher）")) {
        return {
          text: JSON.stringify({
            probes: [
              {
                sceneId: "live_006",
                probeQuestion: "主人有哪些饮食过敏禁忌，周三下午三点有什么安排？",
                expectedFact: "主人花生过敏；周三下午三点架构评审会",
              },
            ],
          }),
          thinking: "",
          sessionId: "teacher-probe",
          metrics: emptyMetrics(),
        };
      }

      // 3. Blind Reader (MUST NOT see raw trajectory marker!)
      if (prompt.includes("压缩后的记忆索引")) {
        if (prompt.includes(rawSecretToken)) {
          blindReaderSawRawMarker = true;
        }
        const recallsPeanut = prompt.includes("花生过敏");
        return {
          text: JSON.stringify({
            answers: [
              {
                sceneId: "live_006",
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

      // 4. Fact Teacher Judge
      if (prompt.includes("遗忘评判教师（Fact Teacher）")) {
        const recalledPeanut = prompt.includes("盲读回忆: 主人花生过敏");
        return {
          text: JSON.stringify({
            verdicts: [
              {
                sceneId: "live_006",
                forgotten: !recalledPeanut,
                score: recalledPeanut ? 96 : 45,
                missingFact: recalledPeanut ? "" : "主人对花生过敏（严重饮食禁忌）",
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

    const teacher = new BlindReaderForgettingTeacher({
      client: fakeClient,
      evaluatorAgentId: "sakana_test",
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
        maxIndexBytes: 900,
        targetIndexBytes: 600,
        d1MaxAttempts: 3,
        d1SampleCount: 3,
        d1PassMinScore: 85,
        selector: new RandomTrajectorySelector(() => 0.1),
        teacher,
      },
      { client: fakeClient },
    );

    const res = await engine.runMicroDreamD0(state, {
      routeSessionId: "sess-test-2",
      tracePathOverride: tracePath,
    });

    expect(res.d1Triggered).toBe(true);
    expect(res.d1Result).toBeDefined();
    expect(res.d1Result!.accepted).toBe(true);
    expect(res.d1Result!.attemptsRun).toBe(2);
    expect(res.d1Result!.bestForgottenCount).toBe(0);
    expect(res.d1Result!.bestAvgScore).toBe(96);
    expect(res.d1Result!.bytesAfter).toBeLessThanOrEqual(600);
    expect(measureMemoryIndexBytes(state.memoryIndex, state.l1MemoryIndex)).toBeLessThanOrEqual(600);
    expect(blindReaderSawRawMarker).toBe(false);
    expect(secondCompressionSawMissingFact).toBe(true);

    // Telemetry JSONL recorded both D1 and D0
    const telemetryLines = fs
      .readFileSync(telemetryPath, "utf8")
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l));
    expect(telemetryLines.map((r) => r.kind)).toEqual(["D1", "D0"]);

    // AGENTS.md was synced immediately after D_1 acceptance with the restored fact
    const agentsMd = fs.readFileSync(
      path.join(appDataDir, "agents", "sakana_test", "agent_state", "AGENTS.md"),
      "utf8",
    );
    expect(agentsMd).toContain("主人花生过敏");
  });
});
