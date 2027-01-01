import { mkdtempDisposableSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { DEFAULT_BUDGET_POLICY } from "@prism-shadow/ema-budget/pricing-policy.js";
import { EmaBudgetLedger } from "@prism-shadow/ema-budget";
import { SimpleEmaRouter } from "@prism-shadow/ema-world/router.js";
import { BilibiliWorld } from "../../ema-world-bilibili/src/world.js";
import { media } from "../../ema-world-bilibili/src/media.js";
import { mediaWorlds } from "@prism-shadow/EverMemoryArchive/actors/media-worlds";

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
  { desc: "山边的雪" },
  { comment: "像初春" },
  { comment: "美" },
  { desc: " ", comment: " ", readable: false },
  { desc: "被遮挡的文字", body: "安全验证", readable: false },
])("reads untitled metadata: %j", async ({ desc = "", comment = "", body = "", readable = true }) => {
  vi.stubGlobal("window", { __INITIAL_STATE__: {videoData: {desc}} });
  vi.stubGlobal("document", {
    title: "", body: {innerText: body}, querySelector: () => null,
    querySelectorAll: () => [{querySelector: (s: string) => s.includes(".reply-content") && {textContent: comment}}],
  });
  using dir = mkdtempDisposableSync(join(tmpdir(), "ema-inspect-"));
  const router = new SimpleEmaRouter(), ledger = new EmaBudgetLedger(join(dir.path, "budget.sqlite"));
  const world = new BilibiliWorld({
    passive: true, rooms: [], cookies: {}, userDataDir: join(dir.path, "profile"), dbPath: ":memory:",
  });
  const policy = { ...DEFAULT_BUDGET_POLICY, mode: "text_only" as const, leisureDailyCapUsd: 1 };
  world.attachBudgetRuntime({openLedger: actor => actor === "demo" ? new EmaBudgetLedger(ledger.dbPath) : null, getPolicy: () => policy});
  const handle = world.start({router});
  try {
    const url = "https://www.bilibili.com/video/BV1XL1AzZERs";
    const { bilibili } = mediaWorlds("demo", {
      mounted: id => id === "bilibili", local: id => id === "bilibili" ? { media } : undefined,
      requestWorld: (path, init) => router.read(path, init),
    }, { batch: [{
      world: "qqbot", id: "one", partId: "demo", timestamp: 1, sender: {id: "sender", name: "示例"},
      content: url,
    }] }, { online: true });
    const run = (action: string) => bilibili!(action, { url }, () => {});
    const text = {modality: "metadata_only", comments: comment ? [comment] : [], ...(desc && {desc})};
    expect(await run("inspect")).toMatchObject(readable
      ? {...text, stage: "completed", cached: false} : {stage: "rejected"});
    if (readable) for (const action of ["watch", "listen"])
      expect(await run(action), action).toMatchObject({...text, stage: "rejected", cached: true});
    expect(ledger.getSummary(policy).leisure.todayUsd).toBe(readable ? 0.0005 : 0);
  } finally {
    handle.dispose();
    ledger.close();
  }
});
