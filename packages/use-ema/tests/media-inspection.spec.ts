import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { DEFAULT_BUDGET_POLICY, EmaBudgetLedger, SimpleEmaRouter } from "@prism-shadow/EverMemoryArchive";
import { BilibiliWorld } from "../../ema-world-bilibili/src/world.js";
import { mediaChoices } from "../src/services/media-choices.js";

// Only run the page's metadata projection, never navigation or a browser.
vi.mock("../../ema-world-bilibili/src/cdp-browser.js", () => ({
  resolveSystemChromeExecutablePath: () => undefined,
  loadChromiumLauncher: async () => ({
    launchPersistentContext: async () => ({
      cookies: async () => [],
      pages: () => [{
        async goto() {}, async waitForTimeout() {}, async close() {},
        async evaluate(fn: (arg: unknown) => unknown, arg?: unknown) { return arg && fn(arg); },
      }],
      async close() {},
    }),
  }),
}));
afterEach(() => vi.unstubAllGlobals());

it.each([
  { desc: "山边的雪", comment: "", body: "", readable: true },
  { desc: "", comment: "像初春", body: "", readable: true },
  { desc: "", comment: "美", body: "", readable: true },
  { desc: " ", comment: " ", body: "", readable: false },
  { desc: "被遮挡的文字", comment: "", body: "安全验证", readable: false },
])("reports exactly the text read without a title: $desc / $comment / $body", async ({desc,comment,body,readable}) => {
  vi.stubGlobal("window", { __INITIAL_STATE__: {videoData: {desc}} });
  vi.stubGlobal("document", {
    title: "", body: {innerText: body}, querySelector: () => null,
    querySelectorAll: () => [{querySelector: (s: string) => s.includes(".reply-content") && {textContent: comment}}],
  });
  const dir = mkdtempSync(join(tmpdir(), "ema-inspect-"));
  const router = new SimpleEmaRouter(), ledger = new EmaBudgetLedger(":memory:");
  const world = new BilibiliWorld({
    passive: true, rooms: [], cookies: {}, userDataDir: join(dir, "profile"), dbPath: ":memory:",
  });
  const policy = { ...DEFAULT_BUDGET_POLICY, mode: "text_only" as const, leisureDailyCapUsd: 1 };
  world.attachBudgetRuntime({getLedger: actor => actor === "demo" ? ledger : null, getPolicy: () => policy});
  const handle = world.start({router});
  try {
    const choices = mediaChoices("demo", [{
      world: "qqbot", id: "one", partId: "demo", timestamp: 1, sender: {id: "sender", name: "示例"},
      content: "https://www.bilibili.com/video/BV1XL1AzZERs",
    }], (path, init) => router.read(path, init));
    const choose = (label: string) => choices.find(c => c.label.includes(label))!.run(() => {});
    const text = {modality: "metadata_only", comments: comment ? [comment] : [], ...(desc && {desc})};
    expect(await choose("查看")).toMatchObject(readable
      ? {...text, stage: "completed", cached: false} : {stage: "rejected"});
    if (readable) {
      const denied = {...text, stage: "rejected", cached: true};
      expect([await choose("观看"), await choose("收听")]).toMatchObject([denied, denied]);
    }
    expect(ledger.getSummary(policy).leisure.todayUsd).toBe(readable ? 0.0005 : 0);
  } finally {
    handle.dispose();
    ledger.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
