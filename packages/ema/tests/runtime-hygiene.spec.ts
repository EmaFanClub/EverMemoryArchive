import { describe, expect, it } from "vitest";
import { EmaActivityScheduler, EmaActivityStore } from "../src/activities/index.js";
import {
  createInitialPersonalityTemplate,
  renderCompanionAgentsMd,
} from "../src/cognition/persona-mutator.js";
import { parseSessionTraceTurns } from "../src/cognition/trace-parser.js";
import { parseMicroDreamD0Output } from "../src/dreaming/micro-dream-prompts.js";

describe("Runtime hygiene: zero-noise memory, silent wakeup short-circuit, and AGENTS.md dedupe", () => {
  it("parseSessionTraceTurns skips silent idle_wakeup/defer_elapsed turns while keeping active turns", () => {
    const trace = [
      JSON.stringify({
        type: "model_msg",
        timestamp: "2026-12-10T10:00:00Z",
        payload: {
          role: "user",
          type: "text",
          text: '当前本地时间: 2026-12-10 18:00\n\n<Event type="idle_wakeup">\n  <CanPostProactive>false</CanPostProactive>\n</Event>',
        },
      }),
      JSON.stringify({
        type: "model_msg",
        timestamp: "2026-12-10T10:00:05Z",
        payload: {
          role: "assistant",
          type: "text",
          text: "<OS>配额已满，乖乖静默守候不打扰。</OS>",
        },
      }),
      JSON.stringify({
        type: "model_msg",
        timestamp: "2026-12-10T11:00:00Z",
        payload: {
          role: "user",
          type: "text",
          text: '<Input><World>qqbot</World><Channel>qqbot:group:G1</Channel><Name>Rei</Name><Message>今晚听什么歌</Message></Input>',
        },
      }),
      JSON.stringify({
        type: "model_msg",
        timestamp: "2026-12-10T11:00:05Z",
        payload: {
          role: "assistant",
          type: "text",
          text: "<OS>挑一首轻松的。</OS><Action>刚翻到一首木吉他翻唱挺好听</Action>",
        },
      }),
    ].join("\n");

    const turns = parseSessionTraceTurns(trace, { sessionId: "sess-1" });
    expect(turns).toHaveLength(1);
    expect(turns[0].inputText).toBe("今晚听什么歌");
    // An XML World reply without a matching post is still a draft.
    expect(turns[0].actionText).toBe("");
  });

  it("short-circuits idle_wakeup without waking actor.session when daily cap or cooldown blocks posting", async () => {
    const store = new EmaActivityStore(":memory:");
    const pinnedRoute = {
      world: "qqbot",
      channelId: "qqbot:group:G_CAP",
      scope: "qqbot:group:G_CAP",
    };
    let nowMs = Date.UTC(2026, 11, 10, 4, 0); // 12:00 CST (daytime)
    let wakeupCalls = 0;

    const scheduler = new EmaActivityScheduler({
      store,
      pinnedRoute,
      allowRouteDrift: false,
      policy: { timeZone: "Asia/Shanghai", dailyProactiveCap: 1, minCooldownMinutes: 30 },
      now: () => nowMs,
      runIdleWakeupInActorSession: async () => {
        wakeupCalls += 1;
        return { acted: true, adapterMessageId: "msg", messagePreview: "刚整理完小笔记" };
      },
    });

    // First tick uses up the 1/1 daily cap
    const firstRes = await scheduler.runTick({ dryRun: false });
    expect(firstRes.delivered).toBe(true);
    expect(wakeupCalls).toBe(1);

    // 2 hours later (past cooldown), daily cap is still full -> must short-circuit with 0 LLM calls
    nowMs += 2 * 60 * 60_000;
    const secondRes = await scheduler.runTick({ dryRun: false });
    expect(secondRes.skipped).toBe(true);
    expect(secondRes.reason).toContain("daily_cap_reached");
    expect(wakeupCalls).toBe(1);
    await scheduler.disposeAsync();
  });

  it("drops silent-waiting noise from D0 softThreads", () => {
    const parsed = parseMicroDreamD0Output(
      JSON.stringify({
        title: "闲聊",
        summary: "聊了晚饭和音乐",
        innerOSArc: "轻松",
        keyFacts: ["喜欢木吉他"],
        softThreads: [
          { topic: "深夜静默守候", context: "配额已满，乖乖在角落不打扰" },
          { topic: "弥汐新投稿", context: "喜欢她唱的慢节奏英文歌" },
        ],
      }),
      true,
      [],
    );
    expect(parsed.extractedSoftThreads).toHaveLength(1);
    expect(parsed.extractedSoftThreads[0].topic).toBe("弥汐新投稿");
  });

  it("a greeting does not count as following up the first due loop or a different scope", async () => {
    const store = new EmaActivityStore(":memory:");
    const route = { world: "web", channelId: "one", scope: "private" };
    let now = Date.UTC(2026, 10, 1, 12);
    const add = (scope: string) => store.upsertOpenLoop({
      ...route, scope, title: scope, summary: scope, sourceRef: scope, dueAtMs: now - 1, nowMs: now,
    });
    const here = add(route.scope), other = add("other");
    let resolvedLoopId: string | undefined;
    const scheduler = new EmaActivityScheduler({
      store, pinnedRoute: route, now: () => now, policy: { mode: "advisory", timeZone: "UTC" },
      runIdleWakeupInActorSession: async () => ({ acted: true, adapterMessageId: String(now), resolvedLoopId }),
    });
    try {
      expect((await scheduler.runTick()).journalEntry?.relatedLoopId).toBeNull();
      now += 1000;
      resolvedLoopId = other.id;
      expect((await scheduler.runTick()).journalEntry?.relatedLoopId).toBeNull();
      expect(store.getOpenLoop(here.id)?.status).toBe("open");
      expect(store.getOpenLoop(other.id)?.status).toBe("open");
      expect(store.listRecentProactiveDeliveries().map(x => x.loopId)).toEqual([null, null]);
    } finally { await scheduler.disposeAsync(); }
  });

  it("deduplicates repeated style constraints already present in EMA_PERSONA_STYLE_ANCHOR", () => {
    const p = createInitialPersonalityTemplate({ name: "鱼鱼", protagonistName: "主人" });
    p.antiOocConstraints = [
      "严禁使用（...）舞台括号描写动作。",
      "严禁使用（...）舞台括号描写动作。",
      "绝不说客服套话。",
    ];
    const styleAnchor = [
      "<!-- EMA_PERSONA_STYLE_ANCHOR_START -->",
      "- 严禁使用（...）舞台括号描写动作。",
      "<!-- EMA_PERSONA_STYLE_ANCHOR_END -->",
    ].join("\n");
    const md = renderCompanionAgentsMd(p, [], {
      protagonistName: "主人",
      preservedProtocolBlocks: [styleAnchor],
    });
    const occurrences = md.split("严禁使用（...）舞台括号描写动作。").length - 1;
    expect(occurrences).toBe(1);
    expect(md).toContain("绝不说客服套话。");
  });
});
