import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { estimateActiveContextTokensFromTrace } from "../src/penguin/trace-parser.js";
import { estimateCostUsd, resolveModelPricing } from "../src/penguin/pricing.js";

const tmpDirs: string[] = [];

afterEach(() => {
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("Penguin SDK pricing & trace context token integration", () => {
  it("reads model pricing dynamically from Penguin .project_config.toml before fallback", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ema-pricing-cfg-"));
    tmpDirs.push(tmpDir);
    const cfgPath = path.join(tmpDir, ".project_config.toml");
    fs.writeFileSync(
      cfgPath,
      [
        "[[models]]",
        'provider = "custom-gw"',
        'model_id = "my-custom-model"',
        'pricing = { unit = "usd_per_mtok", cache_read = 0.5, cache_write = 4.0, output = 16.0 }',
        "",
      ].join("\n"),
      "utf8",
    );

    const rates = resolveModelPricing("my-custom-model", {
      provider: "custom-gw",
      projectConfigPath: cfgPath,
    });
    expect(rates).toEqual({ cacheRead: 0.5, cacheWrite: 4.0, output: 16.0 });

    const cost = estimateCostUsd("my-custom-model", 1_000_000, 500_000, 250_000, {
      provider: "custom-gw",
      projectConfigPath: cfgPath,
    });
    // 1M * 0.5 + 0.5M * 4.0 + 0.25M * 16.0 = 0.5 + 2.0 + 4.0 = 6.5
    expect(cost).toBe(6.5);
  });

  it("uses Penguin context-limits approximateMessagesTokens so base64 images do not inflate trace token counts", () => {
    const hugeBase64 = "A".repeat(120_000);
    const trace = [
      JSON.stringify({
        type: "model_msg",
        payload: { type: "text", role: "user", text: "old turn before compaction" },
      }),
      JSON.stringify({
        type: "event_msg",
        payload: { type: "compaction_end" },
      }),
      JSON.stringify({
        type: "model_msg",
        payload: {
          type: "image_url",
          role: "user",
          image_url: `data:image/png;base64,${hugeBase64}`,
        },
      }),
      JSON.stringify({
        type: "model_msg",
        payload: { type: "text", role: "user", text: "看看这张图" },
      }),
    ].join("\n");

    const tokens = estimateActiveContextTokensFromTrace(trace);
    // Naive chars/3 would return > 40,000 tokens; Penguin approximateMessagesTokens uses flat image allowance
    expect(tokens).toBeGreaterThan(100);
    expect(tokens).toBeLessThan(5_000);
  });

  it("handles payload-less JSON lines safely and ignores literal compaction_end mentions inside user text", () => {
    const trace = [
      JSON.stringify({ version: 1, meta: "header-without-payload" }),
      JSON.stringify({
        type: "model_msg",
        payload: { type: "text", role: "user", text: "这里有一段比较长的对话内容需要保留在上下文计数里" },
      }),
      JSON.stringify({
        type: "model_msg",
        payload: {
          type: "text",
          role: "user",
          text: '刚才聊到的 "compaction_end" 只是普通聊天文本，不是事件',
        },
      }),
    ].join("\n");

    const tokens = estimateActiveContextTokensFromTrace(trace);
    expect(tokens).toBeGreaterThan(30);
  });
});
