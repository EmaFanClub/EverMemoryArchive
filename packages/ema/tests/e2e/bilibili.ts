import { join } from "node:path";
import { EmaBudgetLedger } from "@prism-shadow/ema-budget";
import { DEFAULT_BUDGET_POLICY } from "@prism-shadow/ema-budget/pricing-policy.js";
import type { EmaCtx } from "@prism-shadow/ema-world/interfaces.js";
import { BilibiliWorld } from "../../../../plugins/ema-world-bilibili/src/world.js";

const unavailable = async (): Promise<never> => { throw new Error("Offline media fixture"); };

// Only the browser observations are fixtures. The plugin owns routing, authorization,
// fallback, caching and billing; the harness exposes only its listen action.
export function mountBilibili(ctx: EmaCtx, tmpDir: string) {
  const bvid = "BV1XL1AzZERs";
  const media = { bvid, url: `https://www.bilibili.com/video/${bvid}`, success: true, authenticated: true };
  const world = new BilibiliWorld({
    dbPath: ":memory:", passive: true, cookies: {}, env: {}, userDataDir: join(tmpDir, "browser"),
    feedBrowser: unavailable, loginSessionFactory: unavailable, dynamicSender: unavailable,
  });
  const ledger = new EmaBudgetLedger(":memory:");
  world.attachBudgetRuntime({
    getLedger: actor => actor === undefined ? ledger : null,
    getPolicy: () => ({ ...DEFAULT_BUDGET_POLICY, mode: "text_only" }),
    videoWatcher: unavailable,
    videoInspector: async input => {
      if (input.bvid !== bvid) return unavailable();
      return {
        ...media, modality: "metadata_only", message: "离线元数据",
        metadata: {
          bvid, url: media.url, title: "钢琴翻唱片段", author: "测试作者", desc: "", tname: "音乐",
          durationSec: 214, tags: [], stats: {}, topComments: [], hasAudioStream: true,
        },
      };
    },
    videoListener: async input => {
      if (input.bvid !== bvid || input.modality !== "audio_clip") return unavailable();
      return {
        ...media, modality: input.modality, audioSeconds: input.clipSeconds,
        observation: (input.clipSeconds ?? 0) >= 22 ? "钢琴前奏，约22秒加入鼓点。" : "开头是钢琴声。",
        honestyHint: "仅听过片段。", message: "离线音频片段",
      };
    },
  });
  const handle = world.start(ctx);
  return { close() { handle.dispose(); ledger.close(); } };
}
