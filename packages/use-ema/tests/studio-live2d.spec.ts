import { describe, expect, it, vi } from "vitest";
vi.mock("../workbenches/ema/ui/src/state.js", () => ({ state: {} }));
import { localEngine, localModel } from "../workbenches/ema/ui/src/live2d.js";
import { mouthLevel } from "../workbenches/ema/ui/src/sound-stage.js";
function file(path: string, body = "sample") {
  const f = new File([body], path.split("/").at(-1)!);
  Object.defineProperty(f, "webkitRelativePath", { value: path });
  return f;
}
function model(ref = "img/test.png") {
  return file(
    "model/demo.model3.json",
    JSON.stringify({ Version: 3, FileReferences: { Moc: "demo.moc3", Textures: [ref] } }),
  );
}
describe("Live2D files and speech envelope", () => {
  it("selects the standard model variant and returns only referenced local parts", async () => {
    const mesh = file("model/demo.moc3"),
      texture = file("model/img/test.png");
    const data = await localModel([
      model(),
      mesh,
      texture,
      file("model/demo.8192.model3.json", "invalid"),
      file("model/notes.txt"),
    ]);
    expect(data.moc).toBe(mesh);
    expect(data.textures[0]).toBe(texture);
    expect(data.textures).toHaveLength(1);
  });
  it("does not guess among standard manifests or fill in missing files", async () => {
    await expect(localModel([model(), model()])).rejects.toThrow(".model3.json");
    await expect(localModel([model()])).rejects.toThrow("缺少");
  });
  it("keeps references inside the selected directory", async () => {
    for (const ref of [
      "https://example.invalid/remote.png",
      "../outside.png",
      "c:\\other.png",
      "/opaque.png",
    ]) {
      await expect(localModel([model(ref), file("model/demo.moc3")])).rejects.toThrow("目录内");
    }
  });
  it("does not load arbitrary scripts as a runtime", async () => {
    await expect(
      localEngine([file("live2dcubismcore.min.js"), file("sakana-live2d.js")]),
    ).rejects.toThrow("没有执行");
  });
  it("uses real sample amplitude and closes the mouth on silence or end-of-clip", () => {
    const samples = new Float32Array(2048);
    samples.fill(0.25, 0, 1024);
    expect(mouthLevel(samples, 0, 32000)).toBe(1);
    expect(mouthLevel(samples, 1024, 32000)).toBe(0);
    expect(mouthLevel(samples, 2048, 32000)).toBe(0);
    expect(mouthLevel(samples, -1, 32000)).toBe(0);
  });
});
