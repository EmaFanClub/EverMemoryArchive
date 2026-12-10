import { describe, expect, it } from "vitest";
import {
  DEFAULT_BUDGET_POLICY,
  EmaBudgetLedger,
  SimpleEmaRouter,
  estimateMediaSenseCostUsd,
  type EmaBudgetPolicyConfig,
} from "@prism-shadow/EverMemoryArchive";
import { BilibiliWorld } from "../src/index.js";

describe("BilibiliWorld Dual-Track Budget Gate & Watch/Listen Senses", () => {
  it("gates BilibiliWorld listen/watch actions with graceful L1 fallback, caching, and dual-track spend recording", async () => {
    const ledger = new EmaBudgetLedger(":memory:");
    let policy: EmaBudgetPolicyConfig = {
      ...DEFAULT_BUDGET_POLICY,
      mode: "allowance",
      leisureDailyCapUsd: 0.05,
      audioModel: "gemini-4-argon",
    };

    const router = new SimpleEmaRouter();
    const world = new BilibiliWorld({ dbPath: ":memory:", passive: true });
    let listenCalls = 0;
    let inspectCalls = 0;
    world.attachBudgetRuntime({
      getLedger: () => ledger,
      getPolicy: () => policy,
      videoInspector: async ({ bvid }) => {
        inspectCalls += 1;
        return {
          success: true,
          authenticated: true,
          modality: "metadata_only",
          bvid,
          url: `https://www.bilibili.com/video/${bvid}`,
          metadata: {
            bvid,
            url: `https://www.bilibili.com/video/${bvid}`,
            title: "《鸟之诗》温柔钢琴翻唱",
            author: "星海音乐屋",
            desc: "深夜钢琴翻唱版",
            tname: "翻唱",
            durationSec: 245,
            tags: ["鸟之诗", "翻唱"],
            stats: { view: 12000, like: 900 },
            topComments: [{ author: "听众A", content: "副歌转调好温柔" }],
            hasAudioStream: true,
          },
          message: "inspected",
        };
      },
      videoListener: async ({ bvid, modality, clipSeconds }) => {
        listenCalls += 1;
        const est = estimateMediaSenseCostUsd({
          modality,
          modelId: policy.audioModel,
          audioSeconds: clipSeconds,
        });
        return {
          success: true,
          authenticated: true,
          modality,
          bvid,
          url: `https://www.bilibili.com/video/${bvid}`,
          provider: "penguin-go",
          model: "gemini-4-argon",
          audioSeconds: clipSeconds ?? 45,
          promptTokens: 1600,
          responseTokens: 180,
          costUsd: est,
          observation: "纯钢琴伴奏搭配轻柔通透的女声，节奏舒缓，副歌情绪渐进非常治愈。",
          honestyHint: "已真实听过 45 秒音频。",
          message: "listened",
        };
      },
    });

    const handle = world.start({
      router,
      registry: {
        register: () => ({ dispose: () => {} }),
        get: () => undefined,
        list: () => [],
      } as any,
      batcher: { push: () => {}, onBatch: () => ({ dispose: () => {} }) } as any,
    });

    // 1. First listen succeeds, records leisure spend & caches result
    const res1 = (await router.read("/world/bilibili/actions/listen", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        bvid: "BV1XL1AzZERs",
        mode: "clip",
        clipSeconds: 45,
        trigger: "idle_wakeup",
      }),
    })) as any;
    expect(res1.success).toBe(true);
    expect(res1.result.modality).toBe("audio_clip");
    expect(listenCalls).toBe(1);

    // 2. Second listen on same BV hits cache -> 0 new listen calls, 0 extra cost!
    const res2 = (await router.read("/world/bilibili/actions/listen", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        bvid: "BV1XL1AzZERs",
        mode: "clip",
        clipSeconds: 45,
        trigger: "idle_wakeup",
      }),
    })) as any;
    expect(res2.result.cached).toBe(true);
    expect(listenCalls).toBe(1);

    // 3. Switch policy to `text_only` -> new BV listen degrades gracefully to L1 metadata_only + creates approval request
    policy = { ...policy, mode: "text_only" };
    const res3 = (await router.read("/world/bilibili/actions/listen", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ bvid: "BV1NewSong99", mode: "clip", trigger: "idle_wakeup" }),
    })) as any;
    expect(res3.result.modality).toBe("metadata_only");
    expect(res3.result.budgetDecision.reason).toBe("policy_text_only");
    expect(res3.result.approvalRequestId).toBeTruthy();
    expect(res3.result.honestyHint).toContain("严禁声称听过旋律");
    expect(inspectCalls).toBe(1);

    // 4. User-requested listen (`trigger: "user_request"`) bills to `essential` track and succeeds even in `text_only` mode!
    const res4 = (await router.read("/world/bilibili/actions/listen", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ bvid: "BV1UserAsk88", mode: "clip", trigger: "user_request" }),
    })) as any;
    expect(res4.result.modality).toBe("audio_clip");
    expect(listenCalls).toBe(2);

    const summary = ledger.getSummary(policy);
    expect(summary.essential.todayUsd).toBeGreaterThan(0);
    expect(summary.leisure.todayUsd).toBeGreaterThan(0);
    expect(summary.pendingApprovals).toHaveLength(1);

    handle.dispose();
    ledger.close();
  });
});
