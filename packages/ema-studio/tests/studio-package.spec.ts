import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { REPO_ROOT, studioReleaseAsset } from "../../../scripts/check-packages.mjs";
import { pnpmCommand } from "../../../scripts/pnpm-command.mjs";

it("keeps the ema tab on the Studio plugin and the dependency one-way", () => {
  const read = (file: string) => JSON.parse(readFileSync(join(REPO_ROOT, "packages", file), "utf8"));
  expect(read("use-ema/ifaces.json").deps ?? []).not.toContainEqual({ package: "@penguinharness/ema-studio" });
  expect(read("ema-studio/ifaces.json").deps).toEqual([{ package: "@penguinharness/use-ema" }]);
  const { penguin } = read("ema-studio/workbenches/ema/package.json");
  expect(penguin.appCenter.tab).toBe("ema");
  expect(penguin.modules[0].contributes["WebModule.sessionTabs"]).toMatchObject([
    { id: "ema.main", key: "ema", renderer: { iframe: { src: "ui/index.html" } } },
  ]);
});

it.each(["use-ema", "ema-studio"])("pins the checked %s bytes under the release name", (plugin) => {
  const name = `penguinharness-${plugin}-1.2.3.tgz`;
  const bytes = Buffer.from([31, 139, 8, 0, 255]);
  const asset = studioReleaseAsset(join("tmp", name), "1.2.3", bytes);
  expect(asset.out).toBe(join(REPO_ROOT, "dist", name));
  expect(asset.bytes).toBe(bytes);
  expect(asset.integrity).toBe("sha512-" + createHash("sha512").update(bytes).digest("base64"));
  expect(() => studioReleaseAsset(name, "1.2.4", bytes)).toThrow();
  expect(() => studioReleaseAsset(`${plugin}-1.2.3.zip`, "1.2.3", bytes)).toThrow();
  expect(() => studioReleaseAsset("penguinharness-ema-world-room-1.2.3.tgz", "1.2.3", bytes)).toThrow();
});

it("reuses Windows pnpm without sending arguments through a shell", () => {
  const dir = "C:/Program Files/pnpm/";
  const run = (name: string) => pnpmCommand({ npm_execpath: dir + name }, "win32");
  expect(run("pnpm-native.exe")).toEqual([dir + "pnpm-native.exe"]);
  expect(run("pnpm.cjs")).toEqual([process.execPath, dir + "pnpm.cjs"]);
  expect(run("npm-cli.js")).toEqual(["pnpm"]);
  expect(pnpmCommand({ npm_execpath: "/bin/pnpm.js" }, "linux")).toEqual(["pnpm"]);
});
