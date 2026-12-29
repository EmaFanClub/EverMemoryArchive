import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { projectConfigPath } from "@prismshadow/penguin-core";
import {
  DiscoveryShelf, emptyMetrics, ensureEmaGlobalConfig, loadEmaGlobalConfig, PenguinServerLLMClient,
  receivePlaceGuidance, SimpleEmaRouter, updateEmaActivitiesPersonaSection, type browseSurfFeed,
} from "@prism-shadow/EverMemoryArchive";
import { stringify } from "smol-toml";
import { expect, it, onTestFinished, vi } from "vitest";
import { getAgentStateDir } from "../src/shared.js";
import { ActorHost } from "../src/services/actor-host.js";
import { closeAllBudgetLedgers } from "../src/services/budget-ledger.js";
import { originRequest } from "../src/services/origin-store.js";
import { createPersona } from "../src/services/persona-store.js";
import { getTrajectory } from "../src/services/trajectory.js";
import { registerHubStickerAndSurfRoutes } from "../src/routes/hub-sticker-surf-routes.js";
import { actorTools } from "./actor-tools.js";
import { openScene } from "./hd0.js";

it("a quiet managed clock reaches the public shelf without an inbound message", async () => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "ema-world-reading-")));
  const id = "reader", model = { provider: "custom", model_id: "offline" };
  vi.useFakeTimers({ now: new Date(2026, 11, 11, 20) });
  vi.stubEnv("HOME", home).stubEnv("USERPROFILE", home).stubEnv("PENGUIN_API_TOKEN", "");
  let host!: ActorHost, world!: ReturnType<typeof registerHubStickerAndSurfRoutes>;
  onTestFinished(async () => {
    await host?.dispose();
    world?.dispose();
    closeAllBudgetLedgers();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    vi.useRealTimers();
    rmSync(home, { recursive: true, force: true });
  });
  const { configPath, personasDir } = ensureEmaGlobalConfig({ dataRoot: home });
  const config = () => loadEmaGlobalConfig(configPath);
  updateEmaActivitiesPersonaSection(configPath, id, () => ({
    world: "web", channel_id: "private", public_shelf: true,
    place_guides: [{ world: "web", channel_id: "desk", sender_id: "owner" }],
    interests: { bilibili_enabled: true, max_items_per_browse: 10 },
    min_wake_minutes: 30, max_wake_minutes: 30,
  }));
  const allow = (public_shelf: boolean) => updateEmaActivitiesPersonaSection(configPath, id, p => ({...p, public_shelf}));
  const role = join(personasDir, id);
  createPersona({ id, name: "Reader", summary: "test" }, personasDir, config());
  writeFileSync(join(role, ".creation.json"), JSON.stringify({
    registered: true, instance: crypto.randomUUID(), syncResult: { personaId: id },
  }));
  const agent = getAgentStateDir(id, config());
  mkdirSync(agent, { recursive: true });
  writeFileSync(join(agent, "system_config.yaml"), "{}");
  const pricing = { unit: "usd_per_mtok", cache_write: 2, cache_read: 0.2, output: 10 };
  writeFileSync(projectConfigPath(home, "default_project"), stringify({ default_model: model, models: [{ ...model, pricing }] }));

  const pin = config().activities!.personas[id];
  expect(originRequest(role, "POST", { id, confirm: true, revision: 0,
    taste: { facets: [], skipGags: false, seek: [], skip: ["旧刊"] } }).status).toBe(200);
  expect(receivePlaceGuidance(role, pin, [{
    id: "note", world: "web", partId: "desk", sender: { id: "owner", name: "owner" },
    timestamp: Date.now(), content: "去逛：B站 / 灯塔",
  }])).toHaveLength(1);
  const titles = ["风铃", "港口", "纸船", "灯塔", "潮音", "溯溪", "旧刊雨滴"];
  const browse = vi.fn<typeof browseSurfFeed>(async () => ({
    source: "bilibili_popular", ok: true, count: titles.length,
    items: titles.map((title, i) => ({
      id: String(i), source: "bilibili_popular", title, summary: "excerpt-" + i,
      url: "https://www.bilibili.com/video/BV1TEST0012" + i,
    })),
  }));
  function boot() {
    world = registerHubStickerAndSurfRoutes(
      {router: new SimpleEmaRouter()}, {loadLatestConfig: config}, new DiscoveryShelf(browse),
    );
    host = new ActorHost(home, config(), openScene, undefined, undefined,
      async (actor, instance) => world.releaseActor(actor, instance));
    host.actions.mcpUrl = () => "http://localhost:17001/api/ema/mcp";
    host.actions.requestWorld = async (path, init, owner) => {
      if (owner !== "actor") throw Error("Not an actor request");
      const res = await world.ownerRequest(new Request("http://world" + path, init));
      if (!res.ok) throw Error("World request failed");
      return res.json();
    };
  }
  const pages = () => getTrajectory(role, id, pin, 4).events.filter(e => e.kind === "page");
  type Decision = "pass" | "expand" | "open" | "revoke" | "pause";
  let decision: Decision, result: unknown, text = "", more = "";
  let pause: ReturnType<ActorHost["setEnabled"]> | undefined;
  const run = vi.spyOn(PenguinServerLLMClient.prototype, "runInPersistentSession").mockImplementation(async (prompt, opts) => {
    const sessionId = opts!.sessionId ?? "reading";
    text = typeof prompt === "function" ? await prompt(sessionId) : opts!.resumedPrompt ?? prompt;
    opts!.beforeSubmit!(sessionId);
    opts!.onSubmitted?.();
    const tools = actorTools(host.actions, sessionId, text);
    if (decision === "expand" || decision === "open") {
      const list = await tools.act(tools.choice(/^展开后续目录/)) as { choices: string };
      more = list.choices;
    }
    if (decision !== "pass" && decision !== "expand") {
      const choice = more ? actorTools(host.actions, sessionId, more).choice(/旧刊雨滴/) : tools.choice(/风铃/);
      if (decision === "revoke") allow(false);
      // Pausing drains the active task; ask for the action while its old handle still exists.
      if (decision === "pause") pause = host.setEnabled(id, false);
      result = await tools.act(choice).catch(error => error);
    }
    return { sessionId, createdNewSession: !opts!.sessionId, text: "", thinking: "",
      toolCallsCount: Number(!!more) + Number(result !== undefined),
      metrics: { ...emptyMetrics(), promptTokens: 200, responseTokens: 30, totalTokens: 230 } };
  });

  // Advance to the actor's own deadline. Wait for the resulting state event, not a polling interval.
  async function tick(action: Decision = "pass") {
    decision = action;
    result = undefined;
    more = "";
    const count = run.mock.calls.length, next = host.status(id).nextAt!;
    await vi.advanceTimersByTimeAsync(next * 1000 - Date.now() - 1);
    const settled = Promise.withResolvers<void>();
    const leave = host.port(id)!.watch(frame => {
      if (!frame || host.status(id).nextAt !== next) settled.resolve();
    });
    await vi.advanceTimersByTimeAsync(1);
    await settled.promise;
    leave();
    if (pause) expect(await pause).toMatchObject({ state: "paused" });
    else expect(host.status(id)).toMatchObject({ state: "online", attention: "ready" });
    expect(run).toHaveBeenCalledTimes(count + 1);
    expect(text).toContain('<Event kind="clock"');
    expect(text + "\n" + more).not.toMatch(/<Input>|^to:|excerpt-/m);
    return result;
  }

  boot();
  expect(await host.create(id, true)).toMatchObject({ state: "online" });
  await tick();
  expect(browse).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ source: "bilibili_popular" }));
  expect(text).not.toMatch(/雨滴|风铃/);
  await tick();
  expect(text).toContain("风铃");
  expect(text).toContain('<Suggestion source="B站">灯塔</Suggestion>');
  expect(pages()).toEqual([]);
  await tick("expand");
  const headlines = [...(text + more).matchAll(/<Headline source="B站"[^>]*>([^<]+)<\/Headline>/g)];
  expect(headlines.map(m => m[1])).toEqual(titles);
  expect(more).toContain("旧刊雨滴");
  expect(more).not.toContain("openedAt");
  expect(pages()).toEqual([]);

  const receipt = { stage: "completed", items: [{ title: "旧刊雨滴", excerpt: "excerpt-6" }] };
  expect(await tick("open")).toMatchObject(receipt);
  const first = Date.now();
  expect(pages()).toMatchObject([{ at: first }]);
  await host.dispose();
  world.dispose();
  browse.mockRejectedValue(new Error("source offline"));
  vi.setSystemTime(first + 12 * 3600_000);
  boot();
  expect(await host.setEnabled(id, true)).toMatchObject({ state: "online" });
  expect(await tick("open")).toMatchObject(receipt);
  expect(more).toContain(`openedAt="${new Date(first).toISOString()}">旧刊雨滴`);
  expect(pages()).toMatchObject([{ via: "revisit", previous: first, fromPage: first }, { at: first }]);

  expect(await tick("revoke")).toMatchObject({ stage: "rejected" });
  expect(pages()).toHaveLength(2);
  await tick();
  expect(text).not.toMatch(/雨滴|风铃/);
  allow(true);
  expect(await tick("pause")).toMatchObject({ name: "AbortError" });
  await vi.advanceTimersByTimeAsync(3 * 3600_000);
  expect(run).toHaveBeenCalledTimes(8);
  expect(browse).toHaveBeenCalledTimes(2);
  expect(pages()).toHaveLength(2);
}, 15_000);
