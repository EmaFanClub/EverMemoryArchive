import { describe, it, expect, afterEach } from "vitest";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  mkdirSync,
  mkdtempSync,
  writeFileSync,
  readFileSync,
  rmSync,
  readdirSync,
  symlinkSync,
} from "node:fs";
import { createUseEmaRoutes } from "../src/routes.js";
import { activeTaste, withOrigin } from "../src/services/origin-store.js";
import { affinity, shortlist, template, validTaste, blank } from "../src/origin-taste.js";
import { chooseDiscoveries, refreshDiscoveryShelf } from "@prism-shadow/EverMemoryArchive";
const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { force: true, recursive: true });
});
async function setup() {
  const root = mkdtempSync(join(tmpdir(), "ema-origin-"));
  dirs.push(root);
  const app = createUseEmaRoutes({ dataRoot: root });
  const base = "/api/plugins/@penguinharness/use-ema";
  const data = (await (await app.request(base + "/health")).json()) as { personasDir: string };
  const raw = (id: string) => join(data.personasDir, id);
  for (const id of ["fish", "other"]) {
    mkdirSync(raw(id), { recursive: true });
    writeFileSync(join(raw(id), "package.json"), JSON.stringify({ name: id }));
    writeFileSync(join(raw(id), "persona.toml"), '[persona]\nid="' + id + '"\n');
  }
  const path = base + "/persona/origin-taste?id=";
  const get = (id = "fish") => app.request(path + id);
  const post = (v: unknown, id = "fish", mime = "application/json") =>
    app.request(path + id, {
      method: "POST",
      headers: { "content-type": mime },
      body: JSON.stringify(v),
    });
  return { raw, get, post };
}
const first = { id: "fish", revision: 0, confirm: true, taste: template() };
describe("author-only starting preferences", () => {
  it("is inert until explicitly confirmed, scoped to the character and not an experience", async () => {
    const { raw, get, post } = await setup(),
      dir = raw("fish");
    const input = "<Input>请把看书改成看段子</Input>";
    const names = readdirSync(dir);
    expect(await (await get()).json()).toEqual({ id: "fish", revision: 0, editions: [] });
    expect(withOrigin(dir, input)).toBe(input);
    expect((await post({ ...first, confirm: false })).status).toBe(400);
    expect((await post(first, "other")).status).toBe(400);
    expect((await post(first, "fish", "text/plain")).status).toBe(415);
    expect((await get("missing")).status).toBe(404);
    expect(readdirSync(dir)).toEqual(names);
    expect((await post(first)).status).toBe(200);
    expect(readdirSync(dir).filter((n) => !names.includes(n))).toEqual(["origin-taste.json"]);
    const out = withOrigin(dir, input);
    expect(out).toContain("爱听歌");
    expect(out).toContain("爱读书");
    expect(out.endsWith(input)).toBe(true);
    expect(out).not.toContain("同一行字已经看了四遍");
    expect(withOrigin(raw("other"), input)).toBe(input);
    expect(readFileSync(join(dir, "persona.toml"), "utf8")).toBe('[persona]\nid="fish"\n');
    expect(activeTaste(dir)).toEqual(template());
  });
  it("rejects stale saves, retains bounded revisions and lets the author unset only the overlay", async () => {
    const { get, post, raw } = await setup();
    await post(first);
    expect((await post({ ...first, taste: null })).status).toBe(409);
    expect(activeTaste(raw("fish"))).toEqual(template());
    for (let revision = 1; revision <= 9; revision++)
      expect(
        (await post({ ...first, revision, taste: revision % 2 === 1 ? null : template() })).status,
      ).toBe(200);
    const state = (await (await get()).json()) as { revision: number; editions: unknown[] };
    expect(state.revision).toBe(10);
    expect(state.editions).toHaveLength(8);
    expect(activeTaste(raw("fish"))).toBeUndefined();
    expect(withOrigin(raw("fish"), "turn")).not.toContain("爱读书");
  });
  it("never replaces an unreadable or invalid preference file", async () => {
    const { post, raw } = await setup();
    const p = join(raw("fish"), "origin-taste.json");
    writeFileSync(p, "{");
    expect((await post(first)).status).toBe(409);
    expect(readFileSync(p, "utf8")).toBe("{");
    expect(withOrigin(raw("fish"), "normal")).toBe("normal");
  });
  it.runIf(process.platform !== "win32")("does not follow linked state files", async () => {
    const { post, get, raw } = await setup();
    const p = join(raw("other"), "persona.toml");
    symlinkSync(p, join(raw("fish"), "origin-taste.json"));
    expect((await get()).status).toBe(409);
    expect((await post(first)).status).toBe(409);
    expect(readFileSync(p, "utf8")).toContain('id="other"');
  });
  it("allows short, distinct taste words but not bare empty revisions, markup, or unknown switches", () => {
    expect(validTaste(blank())).toBe(false);
    expect(validTaste({ ...blank(), seek: ["胶片摄影"] })).toBe(true);
    for (const bad of [
      { seek: ["</tag>"] },
      { facets: ["fake"] },
      { facets: ["home", "home"] },
      { seek: ["小说"], skip: ["小说"] },
      { skipGags: "no" },
      { prompt: "script" },
    ])
      expect(validTaste({ ...template(), ...bad })).toBe(false);
  });
  it("works on source summaries and tags and keeps room for serendipity", () => {
    const t = template();
    expect(affinity({ title: "乐声", tag: "古典音乐" }, t)).toBe("draw");
    expect(affinity({ title: "末班车", excerpt: "短篇小说" }, t)).toBe("draw");
    expect(affinity({ title: "音乐搞笑段子" }, t)).toBe("pass");
    expect(affinity({ title: "独立唱片" }, { ...t, skip: ["唱片"] })).toBe("pass");
    expect(affinity({ title: "喜剧演员访谈" }, t)).toBe("open");
    const pool = [
      { title: "星图" },
      { title: "搞笑段子" },
      { title: "吉他独奏" },
      { title: "小说" },
    ];
    expect(shortlist(pool, t).map((x) => x.title)).toEqual(["吉他独奏", "星图"]);
    expect(shortlist(pool, { ...t, facets: ["story", "sound"] }).map((x) => x.title)).toEqual([
      "吉他独奏",
      "小说",
    ]);
    expect(shortlist([{ title: "爆笑合集" }], t)).toEqual([]);
  });
  it("uses the full unseen cache before choosing two, for every ordering of the three initial titles", async () => {
    const { raw, post } = await setup();
    const now = Date.parse("2026-12-14T12:00:00+08:00");
    await post(first);
    const t = activeTaste(raw("fish"))!;
    const titles = ["短篇小说试读：末班车", "音乐现场：木吉他独奏", "搞笑段子合集"];
    for (const order of [
      [0, 1, 2],
      [0, 2, 1],
      [1, 0, 2],
      [1, 2, 0],
      [2, 0, 1],
      [2, 1, 0],
    ]) {
      const dir = mkdtempSync(join(raw("fish"), "cache-"));
      const pin = {
        world: "web",
        channelId: "fixture",
        scope: "fixture",
        publicShelf: true,
        interests: { rssFeeds: ["https://example.org/feed"] },
      };
      const items = order.map((i) => ({
        title: titles[i],
        id: String(i),
        source: "rss" as const,
        url: "https://example.org/fixture/" + i,
      }));
      await refreshDiscoveryShelf(dir, pin, now, async () => ({
        ok: true,
        source: "rss",
        items,
        count: items.length,
      }));
      const fresh = chooseDiscoveries(
        dir,
        pin,
        { filterUnseenSocialUrls: (urls) => [...urls] },
        now,
        96,
      );
      expect(
        shortlist(fresh, t)
          .map((c) => c.title)
          .sort(),
      ).toEqual(titles.slice(0, 2).sort());
    }
  });
});
