import { expect, it, vi } from "vitest";
import { DEFAULT_BUDGET_POLICY, EmaBudgetLedger, SimpleEmaRouter, type EmaInput } from "@prism-shadow/EverMemoryArchive";
import { BilibiliWorld } from "../../ema-world-bilibili/src/world.js";
import { createUseEmaRoutes } from "../src/routes.js";
import { WorldProcess } from "../src/world-client.js";
import { worldFetch, worldRequests } from "../src/world-http.js";
import { mediaChoices } from "../src/services/media-choices.js";

const bvid = "BV1XL1AzZERs", url = "https://www.bilibili.com/video/" + bvid + "/?a=1&b=2#start";
const input = (content: string): EmaInput => ({
  world: "qqbot", partId: "qqbot:group:demo", id: "one", timestamp: 1, sender: { id: "demo", name: "示例" },
  content, metadata: { url, trigger: "user_request", forActor: "other" },
});

it("binds the original link only, checks the live call, and rejects an unrelated or empty receipt", async () => {
  const request = vi.fn(async () => ({
    success: true, action: "watch", target: bvid, result: { success: true, bvid, modality: "frames", message: "/private/path" },
  }));
  expect(mediaChoices("demo", [input("https://example.org/video/" + bvid + " " + url.split("?")[0] + "?p=2")], request)).toEqual([]);
  const choices = mediaChoices("demo", [input("「" + url + "」 " + url)], request);
  expect(choices).toHaveLength(3);
  const watch = choices.find(c => c.label.includes("关键帧"))!;
  await expect(watch.run(() => { throw Error("expired"); })).rejects.toThrow("expired");
  expect(request).not.toHaveBeenCalled();
  expect(await watch.run(() => {})).toMatchObject({ stage: "rejected" });
  expect(request).toHaveBeenCalledWith("/world/bilibili/actions/watch", expect.objectContaining({
    method: "POST", body: JSON.stringify({ url, forActor: "demo" }),
  }));
});

it("uses the mounted Bilibili routes, matching actor ledger and only the senses that actually ran", async () => {
  const ledger = new EmaBudgetLedger(":memory:");
  const router = new SimpleEmaRouter(), world = new BilibiliWorld({
    dbPath: ":memory:", passive: true, rooms: [], cookies: {},
  });
  const policy = { ...DEFAULT_BUDGET_POLICY, leisureDailyCapUsd: 0 };
  const base = { success: true, authenticated: true, url, bvid, message: "/private/path", honestyHint: "private" };
  const metadata = {
    bvid, url, title: "窗边", author: "作者", desc: "午后", durationSec: 120, tags: [], stats: {},
    tname: "记录", hasAudioStream: true, topComments: [{ author: "访客", content: "有风" }],
  };
  const inspect = vi.fn(), watch = vi.fn(), listen = vi.fn();
  world.attachBudgetRuntime({
    getLedger: actor => actor && actor !== "demo" ? null : ledger,
    getPolicy: () => policy,
    videoInspector: async () => { inspect(); return { ...base, modality: "metadata_only", metadata }; },
    videoWatcher: async () => { watch(); return { ...base, modality: "frames", frameCount: 2, observation: "窗帘飘动" }; },
    videoListener: async () => { listen(); return { ...base, modality: "audio_clip", audioSeconds: 20, observation: "风声" }; },
  });
  const handle = world.start({ router });
  // Exercise both HTTP boundaries in memory. No child, sockets, browser or provider.
  const worldClient = new WorldProcess();
  const wire = worldRequests(req => router.app.fetch(req));
  const forward = worldFetch((method, ...args) => Reflect.get(wire, method)(...args));
  worldClient.router.app.notFound(c => forward(c.req.raw));
  const app = createUseEmaRoutes({ worldClient });
  const choose = (label: string, actor = "demo") => mediaChoices(actor, [input(url)],
    async (path, init) => (await app.request(path, init)).json()).find(c => c.label.includes(label))!.run(() => {});
  try {
    policy.mode = "text_only";
    expect(await choose("收听")).toMatchObject({ stage: "rejected" });
    expect(inspect).not.toHaveBeenCalled();
    expect(ledger.getSummary(policy).leisure.todayUsd).toBe(0);
    policy.leisureDailyCapUsd = 1;
    expect(await choose("收听")).toMatchObject({
      stage: "rejected", modality: "metadata_only", title: "窗边", desc: "午后", comments: ["有风"],
    });
    expect(listen).not.toHaveBeenCalled();
    expect(ledger.getSummary(policy).pendingApprovals).toHaveLength(0);
    expect(await choose("介绍")).toMatchObject({ stage: "completed", cached: true });
    expect(inspect).toHaveBeenCalledOnce();
    policy.mode = "allowance";
    expect(await choose("观看", "other")).toMatchObject({ stage: "rejected" });
    expect(watch).not.toHaveBeenCalled();
    const frames = await choose("观看");
    expect(frames).toMatchObject({ stage: "completed", frameCount: 2, observation: "窗帘飘动" });
    expect(JSON.stringify(frames)).not.toContain("private");
    expect(await choose("收听")).toMatchObject({ stage: "completed", audioSeconds: 20, observation: "风声" });
    expect(watch).toHaveBeenCalledOnce();
    expect(listen).toHaveBeenCalledOnce();
    const summary = ledger.getSummary(policy);
    expect(summary.leisure.todayUsd).toBeGreaterThan(0);
    expect(summary.essential.todayUsd).toBe(0);
  } finally {
    wire.dispose();
    handle.dispose();
    ledger.close();
  }
});
