import { describe, expect, it, afterEach } from "vitest";
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { evaluateBehavioralTurnQuality, type EmaTestTurnResult } from "../src/testing/assertions.js";
import {
  buildWorldAgentTurnPrompt,
  buildWorldDeferElapsedPrompt,
  buildWorldIdleWakeupPrompt,
  cognitionFor,
  dialogueForRoute,
  ensureEmaGlobalConfig,
  loadEmaGlobalConfigFromText,
  parseCognitionConfig,
  memoryModelsFor,
  loadOrCreateCognitiveState,
  EmaMicroDreamEngine,
  emptyMetrics,
  NATIVE_DIALOGUE_MARKER,
  type EmaGlobalConfig,
  type PenguinServerLLMClient,
} from "../src/index.js";

const tmp: string[] = [];
const temp = () => {
  const dir = mkdtempSync(join(tmpdir(), "ema-dialogue-"));
  tmp.push(dir);
  return dir;
};
afterEach(() => {
  while (tmp.length) rmSync(tmp.pop()!, { recursive: true, force: true });
});
const channel = "qqbot:group:LAB";
const actor = { provider: "fixture", modelId: "actor-v1", thinkingLevel: "medium" as const };
const pin = {
  world: "qqbot",
  channelId: channel,
  scope: channel,
  initiative: "outgoing" as const,
  contactNote: "<pref>喜爱安静的画风</pref>",
};
function config(dialogue = "native", memory = "actor") {
  return {
    activities: { personas: { fish: pin } },
    model: { personas: { fish: actor } },
    cognition: parseCognitionConfig({ personas: { fish: { dialogue, memory } } }),
  } as EmaGlobalConfig;
}
const route = dialogueForRoute(config(), "fish", "qqbot", channel);
const now = Date.parse("2026-12-13T12:00:00+08:00");
function reply(text: string, options = route) {
  return buildWorldAgentTurnPrompt(
    [
      {
        id: "sample",
        world: "qqbot",
        partId: channel,
        sender: { id: "a", name: "user" },
        content: text,
        timestamp: now,
      },
    ],
    now,
    options,
  );
}
const event = {
  targetWorld: "qqbot",
  targetChannelId: channel,
  canPostProactive: true,
  policyReason: "allowed",
  hoursSinceLastUserMessage: 3,
  ...route,
};
it.each(["native", "assisted"] as const)("does not inject a second history into %s turns", dialogue => {
  const legacy = {
    ...route, dialogue, recentTurnsRecap: "fixture-recap",
    softThreads: [{ topic: "topic", context: "fixture-thread" }],
    commonGround: { explored: [{ dimension: "book", summary: "fixture-summary" }] },
  };
  const wake = buildWorldIdleWakeupPrompt({ ...event, ...legacy, interestsTopics: ["画画"] }, now);
  expect(wake).toContain("画画");
  expect(reply("hi", legacy) + wake).not.toMatch(/fixture-|ema memory context|<RecentThreads>|<CommonGround>/);
});

describe("Independent EMA assembly", () => {
  it("reads the real config format without writing preferences to the global model", () => {
    const dir = temp();
    const path = join(dir, "config.toml");
    ensureEmaGlobalConfig({ dataRoot: dir, configPath: path, emaDataDir: join(dir, "data") });
    const raw =
      readFileSync(path, "utf8") +
      '\n[cognition.personas.fish]\ndialogue="native"\nmemory="actor"\n[model.personas.fish]\nprovider="test"\nmodel_id="m"\n[activities.personas.fish]\nworld="qqbot"\nchannel_id="' +
      channel +
      '"\ncontact_note="a"\n';
    const a = loadEmaGlobalConfigFromText(raw, path);
    const scoped = loadEmaGlobalConfigFromText(raw + 'contact_facts=["A < B"]\n', path);
    const local = dialogueForRoute(scoped, "fish", "qqbot", channel);
    expect(reply("hi", local)).toContain("A &lt; B");
    expect(reply("hi", dialogueForRoute(scoped, "fish", "qqbot", "other"))).not.toContain("ContactFacts");
    expect(reply("hi", dialogueForRoute(scoped, "other", "qqbot", channel))).not.toContain("ContactFacts");
    expect(buildWorldIdleWakeupPrompt({ ...event, ...local }, now)).toContain('newMessage="false"');
    for (const bad of ['true', '[""]', '[42]', '["' + 'a'.repeat(121) + '"]']) {
      expect(() => loadEmaGlobalConfigFromText(raw + "contact_facts=" + bad, path)).toThrow(/contact_facts/);
    }
    expect(cognitionFor(a, "fish")).toEqual({ dialogue: "native", memory: "actor" });
    expect(cognitionFor(a, "other")).toEqual({ dialogue: "assisted", memory: "standard" });
    expect(a.activities?.personas.fish.contactNote).toBe("a");
    expect(() =>
      loadEmaGlobalConfigFromText(raw.replace('contact_note="a"', "contact_note=2"), path),
    ).toThrow();
    expect(() => loadEmaGlobalConfigFromText(raw.replace("native", "natvie"), path)).toThrow();
    expect(() => loadEmaGlobalConfigFromText(raw.replace('provider="test"', ""), path)).toThrow(
      /explicit/,
    );
  });
  it("keeps memory provider independent of outgoing and dialogue", () => {
    for (const mode of ["native", "assisted"]) {
      const a = config(mode, "actor");
      a.activities = undefined;
      expect(memoryModelsFor(a, "fish")).toMatchObject({
        d0Model: { ...actor, thinkingLevel: "low" },
        model: { ...actor, thinkingLevel: "high" },
      });
      expect(memoryModelsFor(config(mode, "standard"), "fish").d0Model.provider).not.toBe(
        actor.provider,
      );
    }
    const bad = config();
    bad.model = undefined;
    expect(() => memoryModelsFor(bad, "fish")).toThrow(/explicit/);
    expect(() => parseCognitionConfig({ personas: { fish: { memory: "typo" } } })).toThrow();
  });
  it("does not copy local contact preferences into another channel, persona or world", () => {
    expect(reply("别加糖")).toContain("&lt;pref&gt;");
    for (const [id, world, ch] of [
      ["fish", "web", channel],
      ["fish", "qqbot", "elsewhere"],
      ["other", "qqbot", channel],
    ]) {
      const ctx = dialogueForRoute(config(), id, world, ch);
      expect(reply("test", ctx)).not.toContain("ContactPreference");
      expect(ctx.initiative).toBeUndefined();
    }
  });
  it("removes cold-start instructions on reply, not actual agency, routing or real message content", () => {
    for (const text of [
      "我喜欢这首",
      "我不喜欢这首",
      "我还没听",
      "我说的是另一首",
      "你帮我起个名字",
      "三点提醒我发给她",
    ]) {
      const actual = reply(text);
      expect(actual).toContain(text);
      expect(actual).not.toContain("mcp__ema__");
      expect(actual).not.toMatch(/主动开启话题|两三条短气泡|--in 2h|开个小玩笑/);
    }
    const wake = buildWorldIdleWakeupPrompt(event, now);
    expect(wake).toContain('CanPostProactive allowed="true"');
    expect(wake).toContain("欢迎你先来");
    expect(wake).not.toContain("对方多次明确喜欢");
    expect(wake).not.toContain("逛逛热榜");
    const assisted = reply("test", dialogueForRoute(config("assisted"), "fish", "qqbot", channel));
    expect(assisted).toContain("主动开启话题");
    const resumed = buildWorldDeferElapsedPrompt({ world: "qqbot", channelId: channel, waitedSeconds: 6 }, now);
    const web = buildWorldAgentTurnPrompt([{
      id: "web", world: "web", partId: "web:room", sender: { id: "a", name: "visitor" },
      content: "test", timestamp: now,
    }], now);
    expect(resumed).toContain("<WaitedSeconds>6</WaitedSeconds>");
    expect(resumed).toContain("没有新消息");
    for (const prompt of [reply("test"), assisted, web, resumed, wake]) {
      expect(prompt).not.toMatch(/mcp__ema__|\b(?:via|delivery|focus)\b/);
      expect(prompt).not.toMatch(/exec_command|ema (?:world|memory|schedule|memo|sticker|act)|sceneId|epochId|\/world\/|--message|--image|--proactive|\\n/);
    }
  });
  it.each(["native", "assisted"] as const)("does not invite a post on a quiet or preview %s wake", dialogue => {
    const due = {
      ...pin, id: "a", personaId: "fish", kind: "commitment", note: "reminder", status: "pending",
      fireAtMs: now, createdAtMs: now, updatedAtMs: now, firedAtMs: null, cancelOnUserReply: false,
    } as const;
    for (const dueSelfSchedule of [undefined, due]) {
      const base = { ...event, dialogue, dueSelfSchedule };
      const quiet = buildWorldIdleWakeupPrompt({ ...base, canPostProactive: false }, now);
      const preview = buildWorldIdleWakeupPrompt({ ...base, preview: true }, now);
      for (const prompt of [quiet, preview]) {
        expect(prompt).toContain('CanPostProactive allowed="false"');
        expect(prompt).not.toMatch(/mcp__ema__post|可以直接发消息|可以直接联系|欢迎你先来|--proactive/);
      }
      expect(preview).not.toMatch(/mcp__ema__|ema schedule set|ema memo add|ema sticker save/);
      expect(preview).toContain("只读预览，不发言、不行动");
      expect(quiet).toMatch(/不向对方发言|这次不发消息/);
      expect(buildWorldIdleWakeupPrompt(base, now)).toContain('CanPostProactive allowed="true"');
    }
  });
  it("separates a private question, an observed finding, and a reason to speak", () => {
    const own = { ...event, recentOpeners: ["old filler"], interestsTopics: ["seed"],
      pursuits: [{ id: "a", title: "<try>", content: "question" }],
      keepsakes: [{ id: "b", title: "found", content: "result" }] };
    const wake = buildWorldIdleWakeupPrompt(own, now);
    expect(wake).toContain('&lt;try&gt;');
    expect(wake).toContain('Pursuit id="a" state="open"');
    expect(wake).toContain('Keepsake id="b"');
    expect(wake).not.toMatch(/old filler|<Interests>/);
    expect(wake).not.toMatch(/--tag|ema memo|ema schedule/);
    expect(wake).toContain('CanPostProactive allowed="true"');
    expect(buildWorldIdleWakeupPrompt({ ...own, preview: true }, now)).not.toMatch(/question|--tag|mcp__ema__post/);
    expect(buildWorldIdleWakeupPrompt({ ...own, dialogue: "assisted" }, now)).not.toContain("<Pursuit");
    expect(buildWorldIdleWakeupPrompt({ ...own, canPostProactive: false }, now)).toContain('CanPostProactive allowed="false"');
    expect(buildWorldIdleWakeupPrompt({ ...own, dueSelfSchedule: {
      id: "x", kind: "commitment", note: "call", fireAtMs: now, createdAtMs: now - 1000, reviewCount: 0,
    } as any }, now)).not.toMatch(/<Pursuit|<Keepsake|<Interests>|--tag pursuit/);
  });
  it("distinguishes a quiet wake, a first move and an unpaid commitment", () => {
    const blocked = buildWorldIdleWakeupPrompt({ ...event, canPostProactive: false }, now);
    expect(blocked).toContain('CanPostProactive allowed="false"');
    expect(blocked).not.toContain("欢迎你先来");
    expect(buildWorldIdleWakeupPrompt({ ...event, preview: true }, now)).not.toMatch(
      /ema memo add|mcp__ema__post/,
    );
    expect(buildWorldIdleWakeupPrompt({ ...event, unansweredSinceUserCount: 1 }, now)).toContain(
      "不要追问",
    );
    const promised = buildWorldIdleWakeupPrompt(
      {
        ...event,
        dueSelfSchedule: {
          id: "x",
          kind: "commitment",
          note: "test",
          fireAtMs: now,
          createdAtMs: now - 60000,
          reviewCount: 1,
        } as any,
      },
      now,
    );
    expect(promised).toContain("<Review>");
    expect(promised).toContain("履行");
    expect(promised).toContain('CanPostProactive allowed="true"');
  });
  const behavioralTurn = (messages: string[]) => ({
    userText: "这首好听",
    outboundBubbles: messages.map((message, i) => ({
      id: "ack-" + i, channelId: "fixture", message, atMs: i, atIso: new Date(i).toISOString(),
    })),
    flowStateBefore: { mode: "LIVE_FLOW" },
    metrics: {},
    toolCalls: [],
    blockedToolCalls: [],
  }) as unknown as EmaTestTurnResult;
  it("distinguishes missing input usage from a measured cache miss", () => {
    const turn = behavioralTurn([]);
    const ratio = (promptTokens: number, cachedTokens: number) => {
      const metrics = { ...emptyMetrics(), promptTokens, cachedTokens };
      return evaluateBehavioralTurnQuality({ ...turn, metrics }).cacheHitRatio;
    };
    expect(evaluateBehavioralTurnQuality(turn).cacheHitRatio).toBeNull();
    expect(ratio(0, 0)).toBeNull();
    expect(ratio(140, 0)).toBe(0);
    expect(ratio(47, 93)).toBe(0.6643);
  });
  it("separates post attempts from confirmed speech", () => {
    const turn = behavioralTurn([]);
    const post = { toolName: "mcp__ema__post", arguments: { to: "contact", messages: ["草稿"] } };
    expect(evaluateBehavioralTurnQuality({ ...turn, toolCalls: [post] })).toMatchObject({
      calledMessagePost: true, silent: true, bubbleCount: 0,
    });
    const blocked = { ...post, decision: "deny" as const };
    expect(evaluateBehavioralTurnQuality({ ...turn, toolCalls: [blocked], blockedToolCalls: [blocked] }))
      .toMatchObject({ calledMessagePost: true, silent: true, firewallBlockedCount: 1 });
    const shell = {
      toolName: "exec_command",
      command: "ema world post /world/qqbot/actions/message.post",
      arguments: {},
    };
    expect(evaluateBehavioralTurnQuality({ ...turn, toolCalls: [shell] })).toMatchObject({
      calledMessagePost: false, calledAct: false, calledMemoryRead: false, worldPostPaths: [], silent: true,
    });
    const act = { toolName: "mcp__ema__act", arguments: { choice: "offered" } };
    const recall = { toolName: "mcp__ema__recall", arguments: { from: "own", query: "前天" } };
    expect(evaluateBehavioralTurnQuality({ ...turn, toolCalls: [act, recall] })).toMatchObject({
      calledAct: true, calledMemoryRead: true, calledMessagePost: false, silent: true,
    });
    expect(evaluateBehavioralTurnQuality(behavioralTurn(["收到"]))).toMatchObject({
      calledMessagePost: false, silent: false, bubbleCount: 1,
    });
  });
  it("does not estimate willingness to reply from number of bubbles, length or filler", () => {
    for (const msgs of [
      ["我想听你挑一首。"],
      ["哈哈，我想听你挑一首。"],
      ["我想听", "你挑一首。"],
    ]) {
      const turn = behavioralTurn(msgs);
      expect(evaluateBehavioralTurnQuality(turn)).toMatchObject({
        continuation: "unjudged",
        isDeadEndPeriod: null,
      });
      expect(evaluateBehavioralTurnQuality(turn, { continuation: "blocked" }).isDeadEndPeriod).toBe(
        true,
      );
      expect(
        evaluateBehavioralTurnQuality(turn, { continuation: "complete" }).isDeadEndPeriod,
      ).toBe(false);
    }
  });
  it("retains archive and scope, ignores unsolicited style votes and survives a D0 prefix rewrite", async () => {
    const app = temp(),
      statePath = join(app, "state.json"),
      agentId = "fish";
    const toml = join(app, "persona.toml");
    writeFileSync(
      toml,
      '[speech_style]\ntone="自然"\nrhythm="fixed-rhythm"\n[invariants]\nprivacy="尊重隐私"\nalways_os_grounded="force-inner"',
    );
    const state = loadOrCreateCognitiveState({
      statePath,
      agentId,
      companionName: "Fish",
      protagonistName: "Test",
    });
    const identity = JSON.stringify(state.personality);
    let promptSeen = "";
    const text = "我喜欢你先开玩笑";
    const client = {
      readRouteSessionTurns: async () => ({
        sessionId: "demo",
        turns: [
          {
            turnIndex: 1,
            turnId: "turn",
            timestamp: new Date(now).toISOString(),
            sender: "test",
            inputText: text,
            channel,
            actionText: "好",
            latentOS: "",
          },
        ],
      }),
      complete: async (prompt: string) => {
        promptSeen = prompt;
        return {
          text: JSON.stringify({
            title: "one",
            summary: "a fact",
            openingFeedback: { style: "banter", quote: text },
          }),
          metrics: emptyMetrics(),
        };
      },
    } as unknown as PenguinServerLLMClient;
    const engine = new EmaMicroDreamEngine(
      {
        dialogue: "native",
        targetCharacter: "Fish",
        companionAgentId: agentId,
        statePath,
        archiveDbPath: join(app, "cold.sqlite"),
        appDataDir: app,
        personaTomlPath: toml,
        memoryRoute: { channelId: channel, scope: channel },
        syncAgentOnDisk: true,
      },
      { client },
    );
    const res = await engine.runMicroDreamD0(state, {
      routeSessionId: "demo",
      forceSyncAgentsMd: true,
    });
    expect(res.status).toBe("committed");
    expect(promptSeen).not.toContain("openingFeedback");
    expect(state.memoryIndex[0].scope).toBe(channel);
    expect(state.memoryIndex[0]).not.toHaveProperty("openingVote");
    expect(JSON.stringify(state.personality)).toBe(identity);
    const md = readFileSync(join(app, "agents", agentId, "agent_state", "AGENTS.md"), "utf8");
    expect(md.startsWith(NATIVE_DIALOGUE_MARKER)).toBe(true);
    expect(state.memoryIndex[0].summary).toBe("a fact");
    expect(md).not.toContain("a fact"); // route evidence is not a global personality trait
    expect(md).toContain("尊重隐私");
    expect(md).not.toMatch(/<OS>|force-inner|fixed-rhythm/);
  });
});
