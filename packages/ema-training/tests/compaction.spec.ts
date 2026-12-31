import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it, onTestFinished } from "vitest";
import { readColdArchiveRecords } from "@prism-shadow/ema-memory/archive/store.js";
import { sliceTurnsIntoEpisodicWindows } from "@prism-shadow/ema-memory/episodes.js";
import { formatMemoryIndexMarkdown } from "@prism-shadow/ema-memory/memory-index.js";
import type { LlmCallResponse } from "@prism-shadow/ema-penguin/sse-stream.js";
import { parseSessionTraceTurns } from "@prism-shadow/ema-penguin/trace-parser.js";
import {
  loadOrCreateCognitiveState,
  mutateCognitiveStateAtomic,
  readArchiveSnapshot,
  readCognitiveState,
} from "@prism-shadow/ema-persona/state.js";
import { extractPreservedProtocolBlocks, renderCompanionAgentsMd } from "@prism-shadow/ema-persona/sync.js";
import { EmaMemoryCompactor } from "../src/compactor.js";

function makeMockMetrics() {
  return {
    latencyMs: 25,
    promptTokens: 80,
    cachedTokens: 60,
    thoughtsTokens: 10,
    responseTokens: 40,
    totalTokens: 190,
    costUsd: 0.0002,
  };
}

describe("EMA Memory Compaction Engine (RFC-0006)", () => {
  it("never publishes an orphan scene or advances a caller's cursor when the second summary fails", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ema-compact-abort-"));
    onTestFinished(() => fs.rmSync(dir, {recursive:true,force:true}));
    const statePath = path.join(dir, "cognitive-state.json"), archiveDbPath = path.join(dir, "cold-archive.sqlite");
    const state = loadOrCreateCognitiveState({statePath,agentId:"alice"});
    let calls = 0;
    const client = {complete: async () => {
      if (++calls === 2) throw Error("failed summary");
      return {text:'{"summary":"first"}',metrics:makeMockMetrics()};
    }};
    const compactor = new EmaMemoryCompactor({statePath,archiveDbPath,targetCharacter:"Alice",
      enableReflectionCheck:false}, {client:client as any});
    await expect(compactor.compactTurnStream([1,2].map(turnIndex => ({
      turnIndex,turnId:String(turnIndex),sender:"Bob",channel:"direct",inputText:"hi",latentOS:"",actionText:"hello",
      timestamp:new Date(turnIndex * 3600000).toISOString(),
    })),state,{boundaryOptions:{idleGapMs:60000}})).rejects.toThrow("failed summary");
    expect(readColdArchiveRecords(archiveDbPath)).toEqual([]);
    expect(state.memoryIndex).toEqual([]);
    expect(state.sessionTurnCursors).toEqual({});
    expect(fs.readdirSync(dir)).toEqual([]);
  });

  it("commits the original scene, index and cursor together; never reverts to stale JSON", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ema-compact-commit-"));
    onTestFinished(() => fs.rmSync(dir, {recursive:true,force:true}));
    const statePath = path.join(dir, "cognitive-state.json"), archiveDbPath = path.join(dir, "cold-archive.sqlite");
    const initial = loadOrCreateCognitiveState({statePath,agentId:"alice"});
    const json = JSON.stringify(initial);
    fs.writeFileSync(statePath,json);
    expect(readCognitiveState(statePath)?.agentId).toBe("alice");
    expect(fs.existsSync(archiveDbPath)).toBe(false);
    const scene = {sceneId:"s",title:"hello",setting:"today"};
    const record = {...scene,archiveId:"a",items:[]};
    const nextState = {...initial,sessionTurnCursors:{direct:1},memoryIndex:[
      {...scene,summary:"hello",order:1,chapter:"direct",keyFacts:[],innerOSArc:""},
    ]};
    mutateCognitiveStateAtomic(statePath,initial,() => ({nextState,result:true,records:[record]}));
    expect(fs.readFileSync(statePath,"utf8")).toBe(json);
    const snapshot = readArchiveSnapshot(dir);
    expect(snapshot).toMatchObject({state:nextState,records:[record],truncated:false,totalCount:1});
    expect(() => mutateCognitiveStateAtomic(statePath,nextState,latest => ({
      nextState:{...latest,sessionTurnCursors:{direct:2},memoryIndex:[]},result:true,
      records:[{...record,sceneId:"second",archiveId:"b"},{...record,sceneId:"collision"}],
    }))).toThrow();
    expect(readArchiveSnapshot(dir)).toEqual(snapshot);
    const db = new DatabaseSync(archiveDbPath);
    try {
      expect(db.prepare("SELECT 1 FROM sqlite_schema WHERE name='cold_archive_items'").get()).toBeUndefined();
      db.exec(`CREATE TRIGGER no_duplicate BEFORE INSERT ON cognitive_index
        BEGIN SELECT raise(ABORT,'unexpected rewrite'); END;`);
      mutateCognitiveStateAtomic(statePath,nextState,latest=>({
        nextState:{...latest,protagonistName:"Riley"},result:true,
      }));
      expect(readCognitiveState(statePath)?.protagonistName).toBe("Riley");
      db.exec("DROP TABLE cognitive_index");
    } finally { db.close(); }
    expect(() => readCognitiveState(statePath)).toThrow();
    fs.truncateSync(archiveDbPath);
    expect(() => readCognitiveState(statePath)).toThrow();
    expect(() => mutateCognitiveStateAtomic(statePath,nextState,latest=>({nextState:latest,result:true}))).toThrow();
  });

  it("takes over a legacy per-turn source without trusting it after the first commit", () => {
    const dir=fs.mkdtempSync(path.join(os.tmpdir(),"ema-compact-legacy-"));
    onTestFinished(()=>fs.rmSync(dir,{recursive:true,force:true}));
    const statePath=path.join(dir,"cognitive-state.json"), file=path.join(dir,"cold-archive.sqlite");
    const db=new DatabaseSync(file);
    try {
      db.exec(`CREATE TABLE cold_archive_items(turn_id,scene_id,turn_index_in_scene,input_text,action_text,archived_at);
        INSERT INTO cold_archive_items VALUES ('b','scene',2,'second','B','2024'),('a','scene',1,'first','A','2024'),
          ('c','other',1,'third','C','2024')`);
      const state=loadOrCreateCognitiveState({statePath,agentId:"alice"});
      const previous=readColdArchiveRecords(file);
      expect(previous[0].items.map(item=>item.inputText)).toEqual(["first","second"]);
      expect(readColdArchiveRecords(file,ids=>ids.slice().reverse())).toEqual([previous[1],previous[0]]);
      expect(readColdArchiveRecords(file,()=>[])).toEqual([]);
      mutateCognitiveStateAtomic(statePath,state,latest=>({nextState:latest,result:true}));
      db.exec("UPDATE cold_archive_items SET input_text='stale'");
      expect(readColdArchiveRecords(file)).toEqual(previous);
    } finally { db.close(); }
  });

  it.each([
    ["no annotation", ""],
    ["I quoted <OS>an example</OS>", ""],
    ["<Action><OS>not metadata</OS>yes</Action>", ""],
    ["<OS>one</OS><OS>two</OS>ok", ""],
    ["<OS>incomplete", ""],
    ["<OS>mine</OS><Action>ok</Action>", "mine"],
  ])("recognizes only explicitly authored turn annotations: %s", (text, expected) => {
    const lines = [{ role:"user", text:"hi" }, { role:"assistant", text }]
      .map(payload => JSON.stringify({ type:"model_msg", payload:{ ...payload, type:"text" } }));
    expect(parseSessionTraceTurns(lines.join("\n"))[0].latentOS).toBe(expected);
  });

  it("distinguishes completed speech from drafts, trailing notes and ambiguous group turns", () => {
    const trace = [
      {role:"user", text:"hi"},
      {role:"assistant", text:"<OS>mine</OS><Action>one</Action><Action>two</Action>note"},
      {role:"user", text:"hi"},
      {role:"assistant", text:"<Action>not finished"},
      {role:"user", text:"<Input><Channel>group</Channel><Message>first</Message><Message>second</Message></Input>"},
      {role:"assistant", text:"ok"},
    ].map(p=>JSON.stringify({type:"model_msg",payload:{type:"text",...p}})).join("\n");
    const [spoken,draft,mixed]=parseSessionTraceTurns(trace);
    expect(spoken.actionText).toBe("one\ntwo");
    expect(draft.actionText).toBe("");
    expect(mixed.ambiguousSource).toBe(true);
  });

  it.each([
    '<Name>多人</Name><Message>hi</Message>',
    '<Name>guest</Name><Message speaker="1">hi</Message>',
    '<Name>guest</Name><Message replyTo="unresolved">hi</Message>',
    '<Message>hi</Message>',
  ])("does not join local or missing speaker labels across turns: %s", body => {
    const trace = [
      {role:"user", text:"<Input><Channel>group</Channel>" + body + "</Input>"},
      {role:"assistant", text:"OK"},
    ].map(p=>JSON.stringify({type:"model_msg",payload:{type:"text",...p}})).join("\n");
    expect(parseSessionTraceTurns(trace)[0].ambiguousSource).toBe(true);
  });

  it("parses Penguin session trace JSONL into committed turns while ignoring in-flight user turns", () => {
    const traceLines = [
      JSON.stringify({
        timestamp: "2026-11-10T10:00:00.000Z",
        type: "model_msg",
        payload: { type: "text", role: "user", text: "Hello Alice, what are you reading?" },
      }),
      JSON.stringify({
        timestamp: "2026-11-10T10:00:01.000Z",
        type: "model_msg",
        payload: {
          type: "thinking",
          role: "assistant",
          thinking: "**Reading Thoughts**\n\nSharing my thoughts on Hermann Hesse's essays.",
        },
      }),
      JSON.stringify({
        timestamp: "2026-11-10T10:00:03.000Z",
        type: "model_msg",
        payload: {
          type: "text",
          role: "assistant",
          text: "I was reading an essay about trees by Hesse.",
        },
      }),
      // QQ group wrapped turn
      JSON.stringify({
        timestamp: "2026-11-10T10:05:00.000Z",
        type: "model_msg",
        payload: {
          type: "text",
          role: "user",
          text: '[来自 QQ 群 "Club" (12345) 中 @你的消息]:\n发送人: Bob (QQ: 999)\n消息内容: @Alice Are you there?\n\n请以伴侣身份简明、自然地直接回复群友：',
        },
      }),
      JSON.stringify({
        timestamp: "2026-11-10T10:05:02.000Z",
        type: "model_msg",
        payload: {
          type: "text",
          role: "assistant",
          text: "<OS>Bob is calling me in the group chat.</OS><Action>I am here, Bob!</Action>",
        },
      }),
      // Trailing in-flight user turn without assistant reply yet (must be ignored for concurrency safety)
      JSON.stringify({
        timestamp: "2026-11-10T10:06:00.000Z",
        type: "model_msg",
        payload: {
          type: "text",
          role: "user",
          text: "Wait, I am still typing...",
        },
      }),
    ].join("\n");

    const turns = parseSessionTraceTurns(traceLines, {
      sessionId: "session-abcd1234",
      defaultSender: "Bob",
    });

    expect(turns).toHaveLength(2);
    expect(turns[0].turnIndex).toBe(1);
    expect(turns[0].channel).toBe("direct");
    expect(turns[0].latentOS).toBe("");
    expect(turns[0].actionText).toBe("I was reading an essay about trees by Hesse.");

    expect(turns[1].turnIndex).toBe(2);
    expect(turns[1].channel).toBe("qq:group:12345");
    expect(turns[1].sender).toBe("Bob (QQ: 999)");
    expect(turns[1].latentOS).toBe("Bob is calling me in the group chat.");
    expect(turns[1].actionText).toBe("I am here, Bob!");
  });

  it("slices live turns into episodic windows on channel shift, idle gap, and turn watermarks", () => {
    const turns = [
      {
        turnIndex: 1,
        turnId: "t1",
        timestamp: "2026-11-10T10:00:00.000Z",
        sender: "Bob",
        channel: "direct",
        inputText: "Morning!",
        latentOS: "Happy to see Bob.",
        actionText: "Good morning!",
      },
      {
        turnIndex: 2,
        turnId: "t2",
        timestamp: "2026-11-10T10:01:00.000Z",
        sender: "Bob",
        channel: "qq:group:100",
        inputText: "Ping in group",
        latentOS: "Switched to group.",
        actionText: "Hello everyone!",
      },
      {
        turnIndex: 3,
        turnId: "t3",
        timestamp: "2026-11-10T12:00:00.000Z",
        sender: "Bob",
        channel: "qq:group:100",
        inputText: "After two hours",
        latentOS: "Long gap.",
        actionText: "Welcome back!",
      },
    ];

    const windows = sliceTurnsIntoEpisodicWindows(turns, 0, {
      idleGapMs: 30 * 60 * 1000,
      maxTurnsPerWindow: 5,
    });

    expect(windows).toHaveLength(3);
    expect(windows[0].boundaryReason).toBe("channel_shift");
    expect(windows[1].boundaryReason).toBe("idle_gap");
    expect(windows[2].boundaryReason).toBe("session_flush");
  });

  it("performs self-healing reflection retry, evolves compression prompt C, and rolls up L0 -> L1", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ema-compact-test-"));
    onTestFinished(() => fs.rmSync(tmpDir, { recursive: true, force: true }));
    const statePath = path.join(tmpDir, "state.json");
    const archivePath = path.join(tmpDir, "archive.sqlite");

    const state = loadOrCreateCognitiveState({
      statePath,
      agentId: "alice_agent",
      companionName: "Alice",
      protagonistName: "Bob",
    });

    let compactCalls = 0;
    let reflectCalls = 0;

    const mockClient = {
      complete: async (prompt: string): Promise<LlmCallResponse> => {
        if (prompt.includes("场景记忆压缩任务")) {
          compactCalls++;
          const hasRecovery = prompt.includes("遗漏细节强制补全要求");
          return {
            text: JSON.stringify({
              summary: hasRecovery
                ? "我与Bob讨论了黑塞的《流浪者之歌》以及淡紫色小苍兰。"
                : "我与Bob聊了读书。",
              innerOSArc: "内心平静而温柔。",
              keyFacts: hasRecovery
                ? ["阅读黑塞《流浪者之歌》", "桌边插了淡紫色小苍兰"]
                : ["聊了读书"],
            }),
            thinking: "",
            sessionId: "mock",
            metrics: makeMockMetrics(),
          };
        }
        if (prompt.includes("记忆可重构性评测器")) {
          reflectCalls++;
          if (reflectCalls === 1) {
            return {
              text: JSON.stringify({
                reflectionScore: 68,
                missingDetail: "遗漏了书名《流浪者之歌》与淡紫色小苍兰",
              }),
              thinking: "",
              sessionId: "mock",
              metrics: makeMockMetrics(),
            };
          }
          return {
            text: JSON.stringify({
              reflectionScore: 95,
              missingDetail: "无",
            }),
            thinking: "",
            sessionId: "mock",
            metrics: makeMockMetrics(),
          };
        }
        if (prompt.includes("阶段记忆跨幕归并任务")) {
          return {
            text: JSON.stringify({
              title: "初遇与阅读时光",
              summary: "我与Bob在书房与群聊中分享了《流浪者之歌》与小苍兰的香气。",
              emotionalEvolutionArc: "从初识的礼貌逐渐建立起安静的默契。",
              consolidatedKeyFacts: ["阅读黑塞《流浪者之歌》", "桌边插了淡紫色小苍兰"],
            }),
            thinking: "",
            sessionId: "mock",
            metrics: makeMockMetrics(),
          };
        }
        throw new Error(`Unexpected prompt: ${prompt.slice(0, 80)}`);
      },
    } as any;

    const compactor = new EmaMemoryCompactor(
      {
        targetCharacter: "Alice",
        protagonistCharacter: "Bob",
        enableReflectionCheck: true,
        reflectionThreshold: 80,
        enableCompressionPromptEvolution: true,
        l0RollupThreshold: 2,
        l0RollupBatchSize: 1,
        archiveDbPath: archivePath,
        statePath,
      },
      { client: mockClient },
    );

    const turns = [
      {
        turnIndex: 1,
        turnId: "t1",
        timestamp: "2026-11-10T10:00:00.000Z",
        sender: "Bob",
        channel: "direct",
        inputText: "今天读了什么书？",
        latentOS: "想把黑塞的书和小苍兰分享给Bob。",
        actionText: "读了黑塞的《流浪者之歌》，桌边的小苍兰也开了。",
      },
      {
        turnIndex: 2,
        turnId: "t2",
        timestamp: "2026-11-10T12:00:00.000Z",
        sender: "Bob",
        channel: "direct",
        inputText: "晚上好！",
        latentOS: "温和回应。",
        actionText: "晚上好呀，Bob。",
      },
    ];

    const res = await compactor.compactTurnStream(turns, state, {
      sessionKey: "s1",
      boundaryOptions: { idleGapMs: 30 * 60 * 1000 },
    });

    expect(res.newL0Items).toHaveLength(2);
    expect(res.retriedWithReflectionCount).toBe(1);
    expect(res.newL0Items[0].summary).toContain("流浪者之歌");
    expect(res.newL0Items[0].reflectionScore).toBe(95);
    expect(res.compressionMutatedTo?.version).toBe("C_0_1");
    expect(res.newL1Items).toHaveLength(1);
    expect(state.l1MemoryIndex[0].title).toBe("初遇与阅读时光");
    expect(state.l1MemoryIndex[0].emotionalEvolutionArc).toContain("默契");
    const plain = await compactor.rollupL0BatchToL1([{...res.newL0Items[0], innerOSArc:""}], 2);
    expect(plain.epochItem.emotionalEvolutionArc).toBe("");
    expect(state.sessionTurnCursors["s1"]).toBe(2);

    const coldRecords = readColdArchiveRecords(archivePath);
    expect(coldRecords).toHaveLength(2);
    expect(readCognitiveState({statePath,archiveDbPath:archivePath})).toMatchObject({sessionTurnCursors:{s1:2},
      memoryIndex:state.memoryIndex,l1MemoryIndex:state.l1MemoryIndex});
    expect(fs.existsSync(statePath)).toBe(false);

    // Preserved protocol block test
    const existingMd = `# Old\n<!-- EMA_QQ_CHANNEL_PROTOCOL_START -->\nQQ Protocol\n<!-- EMA_QQ_CHANNEL_PROTOCOL_END -->`;
    const blocks = extractPreservedProtocolBlocks(existingMd);
    expect(blocks).toHaveLength(1);
    const rendered = renderCompanionAgentsMd(state.personality, state.memoryIndex, {
      protagonistName: "Bob",
      l1MemoryIndex: state.l1MemoryIndex,
      preservedProtocolBlocks: blocks,
    });
    // The archive labels levels; the role receives the actual experience once.
    expect(formatMemoryIndexMarkdown(state.memoryIndex, state.l1MemoryIndex)).toContain("Level-1 Epoch MemoryIndex");
    const epoch = state.l1MemoryIndex[0];
    expect(rendered).toContain(epoch.title);
    expect(rendered.split(epoch.summary)).toHaveLength(2);
    expect(rendered).not.toContain(res.newL0Items[0].summary);
    expect(rendered).not.toContain("Level-1 Epoch MemoryIndex");
    expect(rendered).toContain("EMA_QQ_CHANNEL_PROTOCOL_START");
    expect(compactCalls).toBeGreaterThanOrEqual(3);
  });
});
