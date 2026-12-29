import { afterEach, describe, expect, it, vi } from "vitest";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import {
  PenguinServerLLMClient,
  emptyMetrics,
  ensureEmaGlobalConfig,
  parseSessionTraceTurns,
  refreshDiscoveryShelf, readingRoute, recordPageReceipt, SimpleEmaRouter, DiscoveryShelf,
  type DiscoveryCard,
} from "@prism-shadow/EverMemoryArchive";
import { nextReading, ReadingDesk, pageId } from "../src/services/reading.js";
import { registerHubStickerAndSurfRoutes } from "../src/routes/hub-sticker-surf-routes.js";
import { currentOrigin, originRequest, withOrigin } from "../src/services/origin-store.js";
import { getTrajectory } from "../src/services/trajectory.js";
import { dispatchWorldInputToAgentSession } from "../src/services/world-dispatch.js";
import { ActorActions } from "../src/services/actor-actions.js";
import { getAgentStateDir } from "../src/shared.js";
import { actorTools } from "./actor-tools.js";
import { closeAllBudgetLedgers } from "../src/services/budget-ledger.js";
import { template, shortlist } from "../src/origin-taste.js";

vi.mock("../src/services/model-catalog.js", async (original) => ({
  ...(await original<object>()),
  resolvePenguinServerConnection: () => ({ baseUrl: "http://127.0.0.1:1", token: "" }),
}));
vi.mock("../src/services/chat-session.js", async (original) => ({
  ...(await original<object>()),
  ensureRegisteredPenguinAgent: async () => {},
}));

const scratch: string[] = [];
const id = "reader",
  t = Date.UTC(2026, 11, 10, 10),
  later = t + 3 * 3600000;
const pin = {
  world: "test",
  channelId: "room",
  scope: "local",
  initiative: "outgoing" as const,
  publicShelf: true,
  interests: { topics: [], bilibiliEnabled: true },
};
const card = (n: number, title: string, author: string): DiscoveryCard => ({
  title,
  author,
  source: "B站",
  fetchedAt: t,
  url: "https://www.bilibili.com/video/BV1TEST0012" + n,
  excerpt: "synopsis-" + n,
});
const past = card(0, "第一册", "A"),
  sequel = card(1, "第二册", "A"),
  song = card(2, "音乐现场", "B"),
  skip = card(3, "搞笑段子", "A"),
  other = card(4, "月球", "C");
const pool = [skip, song, other, sequel];
const shelf = [past, ...pool];
const save = (dir: string, revision: number, taste = template()) =>
  originRequest(dir, "POST", { id, revision, confirm: true, taste });
function setup() {
  const root = mkdtempSync(join(tmpdir(), "ema-shared-"));
  scratch.push(root);
  const dir = join(root, id);
  mkdirSync(dir);
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: id }));
  writeFileSync(join(dir, "persona.toml"), '[persona]\nid="reader"\n');
  expect(save(dir, 0).status).toBe(200);
  writeFileSync(join(dir, ".creation.json"), JSON.stringify({
    registered: true, instance: crypto.randomUUID(), syncResult: { personaId: id },
  }));
  const cfg = ensureEmaGlobalConfig({ dataRoot: root, personasDir: root });
  cfg.activities = { personas: { [id]: pin } };
  return { root, dir, cfg };
}
function opened(dir: string) {
  recordPageReceipt(dir, readingRoute(pin), pageId(past), t);
}
const offer = { persona: id, turn: "fixture", world: pin.world, channel: pin.channelId };
const stock = (dir: string) => refreshDiscoveryShelf(dir, pin, t, async () => ({
  source: "bilibili_popular", ok: true, count: shelf.length,
  items: shelf.map(({ title, url, excerpt, author }, i) => ({
    id: String(i), source: "bilibili_popular" as const, title, url, summary: excerpt, author,
  })),
}));

afterEach(() => {
  closeAllBudgetLedgers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  for (const dir of scratch.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("one subject over time", () => {
  it("an author's clarification has no invented start date, prior turn or new user message", () => {
    const { dir } = setup();
    const past = "我最近才开始喜欢看小说。";
    const task =
      "<Action>" +
      past +
      "</Action>\n<Input><Channel>room</Channel><Message>你好</Message></Input>";
    const prompt = withOrigin(dir, task);
    expect(prompt).toContain('source="author" kind="disposition"');
    expect(prompt).toContain("爱读书");
    expect(prompt).not.toContain("认识对方之前");
    expect(prompt.endsWith(task)).toBe(true);
    const transcript = [
      { role: "user", text: prompt },
      { role: "assistant", text: "你好呀" },
    ]
      .map((p) => JSON.stringify({ type: "model_msg", payload: { type: "text", ...p } }))
      .join("\n");
    expect(parseSessionTraceTurns(transcript).map((turn) => turn.inputText)).toEqual(["你好"]);
    expect(readFileSync(join(dir, "persona.toml"), "utf8")).toBe('[persona]\nid="reader"\n');
  });
  it("keeps Studio and the runtime aligned on all orders without receipts", async () => {
    const { dir } = setup();
    for (const a of [song, skip, other])
      for (const b of [song, skip, other]) {
        if (a === b) continue;
        const cards = [a, b, ...[song, skip, other].filter((c) => c !== a && c !== b)];
        const choices = nextReading(cards, t, template());
        expect(choices).toEqual(shortlist(cards, template()));
        expect(choices).toEqual([song, other]);
      }
    expect(existsSync(join(dir, "places.sqlite"))).toBe(false);
  });
  it("one role cannot revive a skipped page, claim false provenance or make a proposal count as a read", async () => {
    const { dir, cfg } = setup();
    opened(dir);
    await stock(dir);
    const desk = new ReadingDesk(() => cfg);
    const { items: cards } = desk.request(offer, later)!;
    if (!cards || !("page" in cards[1])) throw Error("missing choice");
    expect(cards.map((c) => c.title)).toEqual([song.title, sequel.title]);
    expect(cards[1].relatedBy).toBe("byline");
    desk.request({ ...offer, close: true, presented: true }, later);
    expect(desk.request({ ...offer, page: cards[1].page }, later + 1)).toBeUndefined();
    expect(getTrajectory(dir, id, pin, 4, later + 4).weeks.at(-1)?.page).toBe(1);
    const forged = {
      ...other,
      revisit: true,
      prior: { key: "bogus", at: t, link: "byline" },
      page: "ghost",
      relatedBy: "byline" as const,
    };
    expect(nextReading([forged], later)).toEqual([other]);
  });
  it("drops stale or misrouted advice without consuming the prior trail", async () => {
    const { dir, cfg } = setup();
    opened(dir);
    await stock(dir);
    let active = cfg;
    const desk = new ReadingDesk(() => active);
    expect(desk.request({ ...offer, world: "other" }, later)).toBeUndefined();
    expect(desk.request({ ...offer, channel: "other" }, later)).toBeUndefined();
    cfg.activities!.personas[id] = { ...pin, publicShelf: false };
    expect(desk.request(offer, later)).toBeUndefined();
    cfg.activities!.personas[id] = pin;
    expect(save(dir, 1, { ...template(), skip: ["音乐"] }).status).toBe(200);
    const { items: cards } = desk.request(offer, later)!;
    if (!cards || !("page" in cards[0]) || !("relatedBy" in cards[1])) throw Error("missing choice");
    expect(cards.map(c => c.title)).toEqual([other.title, sequel.title]);
    expect(cards[1].relatedBy).toBe("byline");
    const request = { ...offer, page: cards[0].page };
    for (const patch of [{ scope: "other" }, { world: "other" }, { channelId: "other" }]) {
      cfg.activities!.personas[id] = { ...pin, ...patch };
      expect(desk.request(request, later + 1)).toBeUndefined();
    }
    cfg.activities!.personas[id] = pin;
    active = setup().cfg;
    expect(desk.request(request, later + 1)).toBeUndefined();
    active = cfg;
    expect(save(dir, 2).status).toBe(200);
    expect(desk.request(request, later + 1)).toBeUndefined();
    desk.request({ ...offer, close: true, presented: false }, later + 1);
  });
  it("one inbound task, zero outward posts, only the actually opened synopsis in trajectory", async () => {
    const { dir, root, cfg } = setup();
    opened(dir);
    vi.stubGlobal("fetch", async () => { throw Error("no network"); });
    vi.spyOn(Date, "now").mockReturnValue(later);
    await stock(dir);
    cfg.cognition = { personas: { [id]: { dialogue: "native", memory: "actor" } } };
    const state = getAgentStateDir(id, cfg);
    mkdirSync(state, { recursive: true });
    writeFileSync(join(state, "system_config.yaml"), "tools: { builtin: [] }\n");
    const actions = new ActorActions();
    actions.mcpUrl = () => "http://localhost:17001/api/ema/mcp";
    const actors = { actions, port: () => undefined,
      space: () => undefined, status: () => ({ state: "unmanaged" as const }) };
    const browse = vi.fn(async () => { throw Error("offline"); });
    const menu = registerHubStickerAndSurfRoutes({ router: new SimpleEmaRouter() },
      { loadLatestConfig: () => cfg }, new DiscoveryShelf(browse));
    const request = vi.fn(async (path: string, init: RequestInit, owner?: "actor") => {
      if (owner !== "actor") throw Error("missing owner");
      return (await menu.ownerRequest(new Request("http://fixture.invalid" + path, init))).json();
    });
    actions.requestWorld = request;
    const host = vi
      .spyOn(PenguinServerLLMClient.prototype, "runInPersistentSession")
      .mockImplementation(async (input, options) => {
        const sessionId = "actor-test";
        const prompt = typeof input === "string" ? input : await input(sessionId);
        expect(prompt).toContain(song.title);
        expect(prompt).toContain(sequel.title);
        expect(prompt).not.toContain(`>${skip.title}</Headline>`);
        expect(prompt).not.toContain("synopsis-");
        expect(prompt).not.toContain("www.bilibili.com");
        expect(prompt).not.toContain("&page=");
        options!.beforeSubmit!(sessionId);
        options!.onSubmitted?.();
        const tools = actorTools(actions, sessionId, prompt);
        expect(prompt.match(/^choice: \S+ 翻开书架摘录/gm)).toHaveLength(2);
        const second = tools.choice(/翻开书架摘录.*第二册/);
        expect(tools.choice(/翻开书架摘录.*音乐现场/)).not.toBe(second);
        expect(request).toHaveBeenCalledTimes(1);
        expect(await tools.act(second)).toEqual({
          stage: "completed", externalData: true, excerptOnly: true,
          items: [{ source: sequel.source, title: sequel.title, excerpt: sequel.excerpt }],
        });
        return { sessionId, createdNewSession: true, text: "", thinking: "", metrics: emptyMetrics(), toolCallsCount: 1 };
      });
    const result = await dispatchWorldInputToAgentSession(id, [{
      id: "letter", sender: { id: "guest", name: "visitor" }, world: pin.world,
      partId: pin.channelId, content: "在看什么？", timestamp: later,
    }], root, {
      provider: "mock",
      modelId: "mock",
      runtime: { dataRoot: root, actors },
      globalCfg: cfg,
    });
    expect(host).toHaveBeenCalledTimes(1);
    const calls = request.mock.calls.map(([path, init]) => {
      expect(path).toBe("/world/personal/discoveries");
      expect(init.method).toBe("POST");
      return JSON.parse(String(init.body));
    });
    const session = { persona: id, turn: expect.any(String) };
    expect(calls).toEqual([
      { ...session, online: false, instance: expect.any(String), world: pin.world, channel: pin.channelId },
      { ...session, page: expect.any(String) },
      { ...session, close: true, presented: true },
    ]);
    expect(new Set(calls.map(call => call.turn)).size).toBe(1);
    expect(browse).not.toHaveBeenCalled();
    expect(result.replyText).toBe("");
    const [path, init] = request.mock.calls[1];
    expect((await menu.ownerRequest(new Request("http://fixture.invalid" + path, init))).status).toBe(404);
    menu.dispose();
    expect(getTrajectory(dir, id, pin, 4, later + 5).weeks.at(-1)).toMatchObject({
      page: 2,
      related: 1,
    });
    expect(currentOrigin(dir)?.revision).toBe(1);
  });
});
