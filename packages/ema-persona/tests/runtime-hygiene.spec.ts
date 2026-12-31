import { describe, expect, it } from "vitest";
import { parseMicroDreamD0Output } from "@prism-shadow/ema-memory/micro-dream.js";
import { extractJsonFromLlm } from "@prism-shadow/ema-penguin/sse-stream.js";
import { parseSessionTraceTurns } from "@prism-shadow/ema-penguin/trace-parser.js";
import { createInitialPersonalityTemplate } from "../src/personality.js";
import { renderCompanionAgentsMd } from "../src/sync.js";

describe("Runtime hygiene: zero-noise memory and AGENTS.md dedupe", () => {
  it("parseSessionTraceTurns skips historical silent idle_wakeup turns while keeping active turns", () => {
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

  it("keeps actual scene evidence, not speculative advice or generated small-talk lists", () => {
    const parsed = parseMicroDreamD0Output(extractJsonFromLlm(
      JSON.stringify({
        title: "闲聊",
        summary: "聊了晚饭和音乐",
        innerOSArc: "轻松",
        keyFacts: ["喜欢木吉他", {topic:"invalid"}],
        chemistryLesson: "以后必须每天提起",
        commonGroundUpdates: [{ dimension:"音乐", summary:"每天听歌" }],
        softThreads: [
          { topic: "深夜静默守候", context: "配额已满，乖乖在角落不打扰" },
          { topic: "弥汐新投稿", context: "喜欢她唱的慢节奏英文歌" },
        ],
      }),
    ));
    expect(parsed).toEqual({
      title: "闲聊", summary: "聊了晚饭和音乐", innerOSArc: "轻松", keyFacts: ["喜欢木吉他"],
    });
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
