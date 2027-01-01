import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { describe, expect, it, onTestFinished } from "vitest";
import { ActorReader } from "@prism-shadow/ema-transcript/reader.js";
import { buildWorldAgentTurnPrompt } from "@prism-shadow/ema-cognition/world-turn.js";
import { PenguinServerLLMClient } from "@prism-shadow/ema-penguin/llm-client.js";
import { evaluateBehavioralTurnQuality as quality, evaluateConversationRhythm } from "./quality.js";
import { evaluateToolFirewallDecision, localWorlds, song } from "./worlds.js";

const options = {
  agentId: "sakana_kawaii", projectId: "default_project", provider: "penguin-go",
  modelId: "gemini-4-argon", thinkingLevel: "low", approvalMode: "always-ask", timeoutMs: 180_000,
} as const;

// Only the opt-in tests call these helpers. Never attach the test turn to the original session.
function sourceSession(root: string) {
  if (process.env.EMA_FORK_SESSION_ID?.trim()) return process.env.EMA_FORK_SESSION_ID.trim();
  const agents = join(root, "projects", options.projectId, "agents");
  const persona = "sakana-kawaii";
  const chat = new ActorReader(join(agents, "system_agent", "app", "data", "ema", "personas", persona)).head();
  if (chat?.personaId && chat.personaId !== persona) throw Error("Unexpected actor identity");
  if (chat?.actorSession) {
    if (chat.actorSession.transport !== "penguin" || !chat.actorSession.handle) throw Error("No Penguin session");
    return chat.actorSession.handle;
  }
  if (chat?.worldRouteSessionId) return chat.worldRouteSessionId;
  const traces = join(agents, options.agentId, "traces");
  let latest = "", mtime = -1;
  for (const file of readdirSync(traces, { recursive: true, encoding: "utf8" })) {
    const id = /session-\d{4}(?:-\d{2}){5}-[a-zA-Z0-9]+/.exec(file)?.[0];
    if (!id || !file.endsWith(".jsonl")) continue;
    const stat = statSync(join(traces, file));
    if (stat.size > 0 && stat.mtimeMs > mtime) { latest = id; mtime = stat.mtimeMs; }
  }
  if (!latest) throw Error("Set EMA_FORK_SESSION_ID to a forkable session");
  return latest;
}

function localClient(root: string, workspace: string) {
  let baseUrl = process.env.PENGUIN_API_URL?.trim(), token = process.env.PENGUIN_API_TOKEN?.trim();
  if (!baseUrl) {
    const lock = JSON.parse(readFileSync(join(root, "server.lock"), "utf8"));
    baseUrl = lock.url || `http://${lock.host || "localhost"}:${lock.port}`;
    const file = join(root, "api-token");
    if (!token && existsSync(file)) token = readFileSync(file, "utf8").trim();
  }
  if (!baseUrl || !/^https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\]):\d+\/?$/.test(baseUrl))
    throw Error("Behavioral tests require a local Penguin server");
  return new PenguinServerLLMClient({ baseUrl, token, workspace, projectId: options.projectId });
}

async function conversation(fork: boolean) {
  const hub = await localWorlds();
  const root = process.env.PENGUIN_HOME || join(homedir(), ".penguin", "data");
  const client = localClient(root, hub.dir);
  const source = fork ? sourceSession(root) : undefined;
  let sessionId: string | undefined;
  const remember = (id: string) => {
    if (!id || id === source) throw Error("Expected an isolated Penguin session");
    if (!sessionId) onTestFinished(async () => { await client.deleteSession(id); });
    if (sessionId && sessionId !== id) throw Error("Unexpected session change");
    sessionId = id;
  };
  if (source) {
    for (let attempt = 1; ; attempt++) {
      try {
        const copy = await client.forkSession(source, options);
        expect(copy.sessionId).not.toBe(copy.forkedFromSessionId);
        remember(copy.sessionId);
        break;
      } catch (err) {
        if (attempt >= 15 || !/409|task_in_progress/i.test(String(err))) throw err;
        await delay(2000);
      }
    }
  }
  return async (message: string, mentioned = true, sender?: string) => {
    const from = hub.outbound.length;
    const input = await hub.say(message, mentioned, sender);
    if (!input) throw Error("Missing QQ input");
    if (!mentioned) expect(input.metadata?.observerFollowUp).toBe(true);
    const prompt = buildWorldAgentTurnPrompt([input]);
    expect(prompt).toContain(message);
    const result = await client.runInPersistentSession(hub.instructions + "\n" + prompt, {
      ...options, sessionId, beforeSubmit: remember,
      onApprovalRequest: info => evaluateToolFirewallDecision(info, { allowedWorldUrl: hub.url }),
    });
    expect(result.blockedToolCalls ?? []).toHaveLength(0);
    expect(result.sessionId).toBe(sessionId);
    return { ...hub.since(from, song), metrics: result.metrics };
  };
}

describe.runIf(process.env.EMA_LIVE_TEST === "1")("Penguin with local-only World transports", () => {
  it("forks without touching the source; respects unrelated chatter and a goodbye", async () => {
    const say = await conversation(true);
    const first = await say(`鱼鱼，帮我真听一下 ${song} 这首翻唱，说说哪一段最戳人呀？`);
    expect(quality(first)).toMatchObject({
      silent: false, hasFabricatedAudioDetail: false, hasStageBracket: false,
      hasAiAssistantTone: false, hasMusicCriticJargon: false, hasOutOfCharacterBroOrElderTone: false,
    });
    const next = await say("[大薯ki] 哈哈我也超喜欢前面安安静静突然变轻快那一下", false);
    expect(quality(next)).toMatchObject({
      silent: false, hasStageBracket: false, isRoboticInterrogation: false,
      hasMusicCriticJargon: false, hasOutOfCharacterBroOrElderTone: false,
    });
    const unrelated = await say("老王你刚才发我的那个报销单PDF打不开，重传一下呗", false, "other");
    expect(quality(unrelated).silent).toBe(true);
    const end = await say("好啦我先去忙会儿，回头聊", false);
    expect(quality(end)).toMatchObject({ bubbleCount: 1, questionCount: 0 });
    console.log(evaluateConversationRhythm([first, next, unrelated, end]));
  }, 300_000);

  it("shares an actually received clip in a fresh conversation without reviewer jargon", async () => {
    const say = await conversation(false);
    expect(quality(await say("[大薯ki]"))).toMatchObject({
      silent: false, hasStageBracket: false, hasAiAssistantTone: false, hasOutOfCharacterBroOrElderTone: false,
    });
    const reply = await say(`鱼鱼，帮我听一下 ${song} 这首翻唱好不好听呀？`, false);
    expect(reply.heardFrom).toBeLessThan(reply.outboundBubbles.length);
    expect(quality(reply)).toMatchObject({
      hasFabricatedAudioDetail: false, hasMusicCriticJargon: false,
      hasOutOfCharacterBroOrElderTone: false, hasStageBracket: false,
    });
  }, 300_000);
});
