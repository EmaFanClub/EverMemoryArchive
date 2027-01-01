import { mkdtempDisposableSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { describe, expect, it, vi } from "vitest";
import {
  DEFAULT_BUDGET_POLICY, EmaBudgetLedger, estimateMediaSenseCostUsd, type EmaBudgetPolicyConfig,
} from "@prism-shadow/ema-budget";
import { SimpleEmaRouter } from "@prism-shadow/ema-world";
import {
  BilibiliWorld,
  listenBilibiliVideoAudioViaBrowser,
  watchBilibiliVideoFramesViaBrowser,
  type MmspSenseCallInput,
} from "../src/index.js";

const launch = vi.hoisted(() => vi.fn());
vi.mock("../src/cdp-browser.js", () => ({
  loadChromiumLauncher: async () => ({ launchPersistentContext: launch }),
  resolveSystemChromeExecutablePath: () => undefined,
}));

describe("BilibiliWorld Dual-Track Budget Gate & Watch/Listen Senses", () => {
  it("describes only the sampled data, not a title, a page screenshot, or a reaction", async () => {
    const shot = vi.fn(async () => Buffer.from("sample"));
    const pageShot = vi.fn(async () => Buffer.from("page"));
    let ready = false;
    const page = {
      goto: vi.fn(),
      close: async () => {},
      waitForTimeout: vi.fn(),
      locator: () => ({ first: () => ({ count: async () => 1, screenshot: shot }) }),
      screenshot: pageShot,
      evaluate: async (_fn: unknown, arg: unknown) => {
        if (typeof arg === "string") return ready;
        if (!arg || typeof arg !== "object") return;
        if ("bv" in arg)
          return {
            metadata: { title: "标题里的主观评价", author: "作者名" },
            audioUrl: "https://test.bilivideo.com/fake",
          };
        if ("streamUrl" in arg)
          return {
            ok: true,
            base64: Buffer.from("sample").toString("base64"),
            startSec: 7,
            actualSec: 13,
          };
      },
    };
    launch.mockResolvedValue({
      pages: () => [page],
      cookies: async () => [{ name: "SESSDATA", value: "fixture" }],
      close: async () => {},
    });
    const senseCaller = vi.fn(async (_input: MmspSenseCallInput) => ({
      text: "观察记录",
      promptTokens: 1,
      responseTokens: 1,
      costUsd: 0,
      provider: "fake",
      model: "fake",
    }));
    const options = {
      bvid: "BV1XL1AzZERs",
      userDataDir: tmpdir(),
      provider: "fake",
      model: "fake",
      senseCaller,
    };

    const missing = await watchBilibiliVideoFramesViaBrowser({ ...options, maxFrames: 1 });
    expect(missing).toMatchObject({
      success: false,
      modality: "metadata_only",
      honestyHint: "只取得元数据，未取得视频画面。",
    });
    expect(shot).not.toHaveBeenCalled();
    expect(pageShot).not.toHaveBeenCalled();
    expect(senseCaller).not.toHaveBeenCalled();

    ready = true;
    const frames = await watchBilibiliVideoFramesViaBrowser({ ...options, maxFrames: 2 });
    const audio = await listenBilibiliVideoAudioViaBrowser({ ...options, modality: "audio_full" });
    expect(frames).toMatchObject({
      frameCount: 2,
      honestyHint: "仅采样 2 张视频画面，未采样音频。",
    });
    expect(audio).toMatchObject({
      audioSeconds: 13,
      honestyHint: "仅采样第 7–20 秒的音频，约 13 秒，未采样画面。",
    });
    const [[visual], [auditory]] = senseCaller.mock.calls;
    expect(visual.inlineItems).toHaveLength(2);
    expect(visual.prompt).toContain("2 张抽样画面");
    expect(auditory.prompt).toContain("是否有人声");
    expect(auditory.prompt).toContain("音色和节奏");
    for (const { prompt } of [visual, auditory]) {
      expect(prompt).not.toMatch(/标题里的主观评价|作者名|情绪氛围|好听|印象最深|分享|接地气|乐评/);
    }
  });

  it("gates BilibiliWorld listen/watch actions with graceful L1 fallback, caching, and dual-track spend recording", async () => {
    using dir = mkdtempDisposableSync(join(tmpdir(), "ema-bili-budget-"));
    using ledger = new EmaBudgetLedger(join(dir.path, "budget.sqlite"));
    let policy: EmaBudgetPolicyConfig = {
      ...DEFAULT_BUDGET_POLICY,
      mode: "allowance",
      leisureDailyCapUsd: 0.05,
      audioModel: "gemini-4-argon",
    };

    const router = new SimpleEmaRouter();
    const world = new BilibiliWorld({ dbPath: ":memory:", passive: true, cookies: {} });
    let listenCalls = 0;
    let inspectCalls = 0;
    world.attachBudgetRuntime({
      openLedger: () => new EmaBudgetLedger(ledger.dbPath),
      getPolicy: () => policy,
      videoWatcher: async () => {
        throw new Error("Watch should be blocked by text-only policy");
      },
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
          observation: "可听到钢琴和人声，后半段音量升高。",
          honestyHint: "仅采样 45 秒音频。",
          message: "listened",
        };
      },
    });

    const handle = world.start({ router });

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
    expect(res3.result.honestyHint).toBe("只取得元数据，未听音频。");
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

    const watch = await world.watchVideoFrames({ bvid: "BV1NewSong99", trigger: "idle_wakeup" });
    expect(watch).toMatchObject({
      modality: "metadata_only",
      budgetDecision: { reason: "policy_text_only" },
      honestyHint: "只取得元数据，未看画面。",
    });
    expect(ledger.getSummary(policy).leisure.todayUsd).toBe(summary.leisure.todayUsd);

    handle.dispose();
  });
});
