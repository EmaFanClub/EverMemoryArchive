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
import { currentOrigin, withOrigin } from "@prism-shadow/ema-persona/origin-store.js";
import { describe as describeTaste, facets, validTaste, type Taste } from "../src/companion-contract.js";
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
const sample: Taste = { facets: [...facets], skipGags: true, seek: [], skip: [] };
const first = { id: "fish", revision: 0, confirm: true, taste: sample };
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
    expect(withOrigin(raw("other"), input)).toBe(input);
    expect(readFileSync(join(dir, "persona.toml"), "utf8")).toBe('[persona]\nid="fish"\n');
    expect(currentOrigin(dir)?.editions[0].taste).toEqual(sample);
  });
  it("rejects stale saves, retains bounded revisions and lets the author unset only the overlay", async () => {
    const { get, post, raw } = await setup();
    await post(first);
    expect((await post({ ...first, taste: null })).status).toBe(409);
    expect(currentOrigin(raw("fish"))?.editions[0].taste).toEqual(sample);
    for (let revision = 1; revision <= 9; revision++)
      expect(
        (await post({ ...first, revision, taste: revision % 2 === 1 ? null : sample })).status,
      ).toBe(200);
    const state = (await (await get()).json()) as { revision: number; editions: unknown[] };
    expect(state.revision).toBe(10);
    expect(state.editions).toHaveLength(8);
    expect(currentOrigin(raw("fish"))?.editions[0].taste).toBeNull();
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
    const empty = { facets: [], skipGags: false, seek: [], skip: [] };
    expect(validTaste(empty)).toBe(false);
    expect(validTaste({ ...empty, seek: ["胶片摄影"] })).toBe(true);
    for (const bad of [
      { seek: ["</tag>"] },
      { facets: ["fake"] },
      { facets: ["home", "home"] },
      { seek: ["小说"], skip: ["小说"] },
      { skipGags: "no" },
      { prompt: "script" },
    ])
      expect(validTaste({ ...sample, ...bad })).toBe(false);
  });
  it("presents the previewed preferences without changing what the actor can see", async () => {
    const { raw, post } = await setup();
    const taste = { ...sample, seek: ["雨声"], skip: ["整蛊合集"] };
    const input = "<Observation>整蛊合集、雨声、搞笑段子</Observation>";
    expect((await post({ ...first, taste })).status).toBe(200);
    const context = withOrigin(raw("fish"), input);
    const preview = describeTaste(taste).join("\n");
    expect(preview).toContain("雨声");
    expect(preview).toContain("整蛊合集");
    expect(context).toContain(preview);
    expect(context.endsWith(input)).toBe(true);
  });
});
