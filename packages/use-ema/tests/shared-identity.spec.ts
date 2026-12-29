import { afterEach, describe, expect, it, vi } from "vitest";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import {
  PenguinServerLLMClient,
  emptyMetrics,
  ensureEmaGlobalConfig,
  parseSessionTraceTurns,
  refreshDiscoveryShelf,
  type DiscoveryCard,
} from "@prism-shadow/EverMemoryArchive";
import { openReading, nextReading } from "../src/services/reading-plan.js";
import { readOfferedPage, readingWindow } from "../src/services/reading.js";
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
  return { root, dir };
}
function opened(dir: string) {
  const old = readingWindow(dir, pin, [past], t);
  expect(readOfferedPage(dir, pin, old.cards[0].page!, shelf, t + 1)).toEqual(past);
  old.close(true);
}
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
        const choices = nextReading(dir, pin, cards, t, template());
        expect(choices).toEqual(shortlist(cards, template()));
        expect(choices).toEqual([song, other]);
      }
    expect(existsSync(join(dir, "reading.sqlite"))).toBe(false);
  });
  it("one role cannot revive a skipped page, claim false provenance or make a proposal count as a read", async () => {
    const { dir } = setup();
    opened(dir);
    await stock(dir);
    const page = openReading(dir, pin, pin.world, pin.channelId, later)!;
    const { cards } = page;
    expect(cards.map((c) => c.title)).toEqual([song.title, sequel.title]);
    expect(cards[1].relatedBy).toBe("byline");
    page.close(true);
    expect(readOfferedPage(dir, pin, cards[1].page!, shelf, later + 1)).toBeUndefined();
    expect(getTrajectory(dir, id, pin, 4, later + 4).weeks.at(-1)?.page).toBe(1);
    const forged = {
      ...other,
      revisit: true,
      prior: { key: "bogus", at: t, link: "byline" },
      page: "ghost",
      relatedBy: "byline" as const,
    };
    expect(nextReading(dir, pin, [forged], later)).toEqual([other]);
  });
  it("drops stale or misrouted advice without consuming the prior trail", async () => {
    const { dir } = setup();
    opened(dir);
    await stock(dir);
    expect(openReading(dir, pin, "other", pin.channelId, later)).toBeUndefined();
    expect(openReading(dir, pin, pin.world, "other", later)).toBeUndefined();
    expect(openReading(dir, { ...pin, publicShelf: false }, pin.world, pin.channelId, later)).toBeUndefined();
    expect(save(dir, 1, { ...template(), skip: ["音乐"] }).status).toBe(200);
    const updated = openReading(dir, pin, pin.world, pin.channelId, later)!;
    const { cards } = updated;
    expect(cards.map(c => c.title)).toEqual([other.title, sequel.title]);
    expect(cards[1].relatedBy).toBe("byline");
    for (const patch of [{ scope: "other" }, { world: "other" }, { channelId: "other" }]) {
      expect(readOfferedPage(dir, { ...pin, ...patch }, cards[0].page!, shelf, later + 1)).toBeUndefined();
    }
    expect(readOfferedPage(setup().dir, pin, cards[0].page!, shelf, later + 1)).toBeUndefined();
    expect(save(dir, 2).status).toBe(200);
    expect(readOfferedPage(dir, pin, cards[0].page!, shelf, later + 1)).toBeUndefined();
    updated.close(false);
  });
  it("one inbound task, zero outward posts, only the actually opened synopsis in trajectory", async () => {
    const { dir, root } = setup();
    opened(dir);
    vi.stubGlobal("fetch", async () => { throw Error("no network"); });
    vi.spyOn(Date, "now").mockReturnValue(later);
    await stock(dir);
    const cfg = ensureEmaGlobalConfig({ dataRoot: root, personasDir: root });
    cfg.activities = { personas: { [id]: pin } };
    cfg.cognition = { personas: { [id]: { dialogue: "native", memory: "actor" } } };
    const state = getAgentStateDir(id, cfg);
    mkdirSync(state, { recursive: true });
    writeFileSync(join(state, "system_config.yaml"), "tools: { builtin: [] }\n");
    writeFileSync(join(dir, ".creation.json"), JSON.stringify({
      registered: true, instance: crypto.randomUUID(), syncResult: { personaId: id },
    }));
    const actions = new ActorActions();
    actions.mcpUrl = () => "http://localhost:17001/api/ema/mcp";
    const actors = { actions, port: () => undefined,
      space: () => undefined, status: () => ({ state: "unmanaged" as const }) };
    const request = vi.fn(async (path: string, init: RequestInit) => {
      const url = new URL(path, "http://fixture.invalid");
      if (init.method !== "GET" || url.pathname !== "/world/personal/discoveries" ||
          url.searchParams.get("persona") !== id) throw Error("unexpected World request");
      const item = readOfferedPage(dir, pin, url.searchParams.get("page")!, shelf, later + 2);
      return { ok: true, externalData: true, excerptOnly: true, item };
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
        expect(request).not.toHaveBeenCalled();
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
    expect(request).toHaveBeenCalledExactlyOnceWith(
      expect.stringMatching(/^\/world\/personal\/discoveries\?/), { method: "GET" },
    );
    expect((await request.mock.results[0].value).item).toEqual(sequel);
    expect(result.replyText).toBe("");
    const page = new URL(request.mock.calls[0][0], "http://fixture.invalid").searchParams.get("page")!;
    expect(readOfferedPage(dir, pin, page, shelf, later + 3)).toBeUndefined();
    expect(getTrajectory(dir, id, pin, 4, later + 5).weeks.at(-1)).toMatchObject({
      page: 2,
      related: 1,
    });
    expect(currentOrigin(dir)?.revision).toBe(1);
  });
});
