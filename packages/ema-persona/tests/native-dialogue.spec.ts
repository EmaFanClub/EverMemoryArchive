import { describe, expect, it, afterEach } from "vitest";
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { dialogueForRoute } from "@prism-shadow/ema-actor/activities/config.js";
import { cognitionFor, parseCognitionConfig } from "@prism-shadow/ema-cognition/profile.js";
import {
  buildWorldAgentTurnPrompt,
  buildWorldDeferElapsedPrompt,
} from "@prism-shadow/ema-cognition/world-turn.js";
import type { PenguinServerLLMClient } from "@prism-shadow/ema-penguin/llm-client.js";
import { memoryModelsFor } from "@prism-shadow/ema-penguin/model.js";
import { emptyMetrics } from "@prism-shadow/ema-penguin/pricing.js";
import {
  ensureEmaGlobalConfig,
  loadEmaGlobalConfigFromText,
  type EmaGlobalConfig,
} from "@prism-shadow/ema-penguin/project.js";
import { EmaMicroDreamEngine } from "../src/dreaming/micro-dream.js";
import { loadOrCreateCognitiveState } from "../src/state.js";
import { NATIVE_DIALOGUE_MARKER } from "../src/sync.js";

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
function config(dialogue = "native", memory = "actor"): Pick<EmaGlobalConfig, "activities" | "cognition" | "model"> {
  return {
    activities: { personas: { fish: pin } },
    model: { personas: { fish: actor } },
    cognition: parseCognitionConfig({ personas: { fish: { dialogue, memory } } }),
  };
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
it.each(["native", "assisted"] as const)("does not inject a second history into %s turns", dialogue => {
  const legacy = {
    ...route, dialogue, recentTurnsRecap: "fixture-recap",
    pendingSelfSchedules: [{ kind: "thought", fireAtMs: now + 120000 }],
    softThreads: [{ topic: "topic", context: "fixture-thread" }],
    commonGround: { explored: [{ dimension: "book", summary: "fixture-summary" }] },
  };
  const prompt = reply("hi", legacy);
  expect(prompt).not.toMatch(/fixture-|ema memory context|<RecentThreads>|<CommonGround>|<SelfSchedule/);
});

it.each(["native", "assisted"] as const)("reports group follow-up facts without deciding speech or asking for permissions (%s)", dialogue => {
  const prompt = buildWorldAgentTurnPrompt([{
    id: "follow", world: "qqbot", partId: channel, timestamp: now,
    sender: { id: "a", name: "小鱼" }, content: "我没说晚安。",
    metadata: { observerFollowUp: true, permissionHint: "请群主打开主动发言开关" },
  }], now, { ...route, dialogue });
  expect(prompt).toContain("我没说晚安。");
  expect(prompt).toContain("没有重新 @");
  expect(prompt).not.toMatch(/请群主|几分钟内|热聊|自然接话|保持静默|回应眼前|每轮反问/);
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
    expect(reply("hi", local)).toContain('newMessage="false"');
    const deferred = buildWorldDeferElapsedPrompt({ ...local, world: "qqbot", channelId: channel,
      waitedSeconds: 6, reason: "<still waiting>" }, now);
    expect(deferred).toContain("<Reason>&lt;still waiting&gt;</Reason>");
    expect(deferred).toContain("<Fact>A &lt; B</Fact>");
    expect(deferred).toContain('newMessage="false"');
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
    const assisted = reply("test", dialogueForRoute(config("assisted"), "fish", "qqbot", channel));
    expect(assisted).toContain("主动开启话题");
    const resumed = buildWorldDeferElapsedPrompt({ world: "qqbot", channelId: channel, waitedSeconds: 6 }, now);
    const web = buildWorldAgentTurnPrompt([{
      id: "web", world: "web", partId: "web:room", sender: { id: "a", name: "visitor" },
      content: "test", timestamp: now,
    }], now);
    expect(resumed).toContain("<WaitedSeconds>6</WaitedSeconds>");
    expect(resumed).toContain("没有新消息");
    for (const prompt of [reply("test"), assisted, web, resumed]) {
      expect(prompt).not.toMatch(/mcp__ema__|\b(?:via|delivery|focus)\b/);
      expect(prompt).not.toMatch(/exec_command|ema (?:world|memory|schedule|memo|sticker|act)|sceneId|epochId|\/world\/|--message|--image|--proactive|\\n/);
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
