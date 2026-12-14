import { describe, it, expect } from "vitest";
import { portraitKey, readExpressions, snapshot } from "../workbenches/ema/ui/src/portrait.js";

function file(path: string, content: unknown = {}) {
  const f = new File([JSON.stringify(content)], path.split("/").at(-1)!);
  Object.defineProperty(f, "webkitRelativePath", { value: path });
  return f;
}
const manifest = file("a/moon.8192.model3.json");
const glow = file("a/mood/glow.exp3.json", {
  Parameters: [
    { Id: "Glow", Value: 1 },
    { Id: "Scale", Blend: "Multiply", Value: 0.5 },
    { Id: "Glow2", Blend: "Overwrite", Value: 0 },
    { Id: "Motion", Blend: "Other", Value: 5 },
    { Id: "bad", Value: "10" },
  ],
});
const ref = { Name: "Glow", File: "mood/glow.exp3.json" };
describe("local portraits", () => {
  it("adopts matching native toggles once and preserves their blend operations", async () => {
    const pack = file("a/moon.vtube.json", {
      Hotkeys: [
        { ...ref, Name: "ignore", Action: "StartAnimation" },
        { ...ref, Name: "微光", Action: "ToggleExpression" },
      ],
    });
    const entries = await readExpressions(manifest, [pack, glow], [ref]);
    expect(entries).toEqual([
      {
        name: "微光",
        changes: [
          { id: "Glow", value: 1, blend: "Add" },
          { id: "Scale", value: 0.5, blend: "Multiply" },
          { id: "Glow2", value: 0, blend: "Overwrite" },
        ],
      },
    ]);
  });
  it("supports manifest-only expressions, ignoring a broken optional sidecar", async () => {
    const broken = new File(["{"], "moon.vtube.json");
    Object.defineProperty(broken, "webkitRelativePath", { value: "a/moon.vtube.json" });
    const entries = await readExpressions(manifest, [broken, glow], [ref]);
    expect(entries.map((x) => x.name)).toEqual(["Glow"]);
  });
  it("does not import arbitrary, remote, oversized or unreferenced files", async () => {
    const wrong = file("a/other.vtube.json", { Hotkeys: [{ ...ref, Action: "ToggleExpression" }] });
    const names = [
      "../a/mood/glow.exp3.json",
      "x.json",
      "https://invalid.test/m.exp3.json",
      "/m.exp3.json",
      "large.exp3.json",
    ];
    const files = names.map((n) =>
      file("a/" + n, {
        Parameters: [{ Id: "Glow", Value: 1 }],
        pad: n.startsWith("large") ? "0".repeat(65536) : "",
      }),
    );
    const entries = await readExpressions(
      manifest,
      [wrong, glow, ...files],
      names.map((File) => ({ Name: "skip", File })),
    );
    expect(entries).toEqual([]);
  });
  it("binds to the exact workspace and role without page names", () => {
    const a = "/server/one/api/projects/p/agents/a/workbenches/ema/ui/";
    const key = portraitKey(a, "fish");
    expect(portraitKey(a + "index.html", "fish")).toBe(key);
    expect(portraitKey(a, "other")).not.toBe(key);
    for (const field of ["/one/", "/p/", "/a/", "/ema/"])
      expect(portraitKey(a.replace(field, "/two/"), "fish")).not.toBe(key);
  });
  it("keeps independent snapshots without source paths or unrelated files", async () => {
    const model = {
      moc: file("a/secret.moc3"),
      textures: [file("a/private.png")],
      physics: file("a/fiz.json"),
      name: "moon",
      groups: [],
      expressions: [],
      unrelated: file("a/notes.txt"),
    };
    const copy = await snapshot(model);
    expect(copy).not.toHaveProperty("unrelated");
    expect(copy.moc).not.toBe(model.moc);
    expect(await copy.moc.text()).toEqual(await model.moc.text());
    expect([copy.moc.name, copy.textures[0].name, copy.physics?.name]).toEqual([
      "model.moc3",
      "0.png",
      "physics.json",
    ]);
    expect(copy.moc.webkitRelativePath).not.toBe("a/secret.moc3");
  });
});
