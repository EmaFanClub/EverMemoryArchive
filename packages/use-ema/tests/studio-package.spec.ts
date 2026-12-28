import { createHash } from "node:crypto";
import { join } from "node:path";
import { expect, it } from "vitest";
import { REPO_ROOT, studioReleaseAsset } from "../../../scripts/check-packages.mjs";
import { pnpmCommand } from "../../../scripts/pnpm-command.mjs";

it("keeps the checked Studio bytes under the Release name and pins those bytes", () => {
  const name = "penguinharness-use-ema-1.2.3.tgz";
  const bytes = Buffer.from([31, 139, 8, 0, 255]);
  const asset = studioReleaseAsset(join("tmp", name), "1.2.3", bytes);
  expect(asset.out).toBe(join(REPO_ROOT, "dist", name));
  expect(asset.bytes).toBe(bytes);
  expect(asset.integrity).toBe("sha512-" + createHash("sha512").update(bytes).digest("base64"));
  expect(() => studioReleaseAsset(name, "1.2.4", bytes)).toThrow();
  expect(() => studioReleaseAsset("use-ema-1.2.3.zip", "1.2.3", bytes)).toThrow();
});

it("reuses Windows pnpm without sending arguments through a shell", () => {
  const dir = "C:/Program Files/pnpm/";
  const run = (name: string) => pnpmCommand({ npm_execpath: dir + name }, "win32");
  expect(run("pnpm-native.exe")).toEqual([dir + "pnpm-native.exe"]);
  expect(run("pnpm.cjs")).toEqual([process.execPath, dir + "pnpm.cjs"]);
  expect(run("npm-cli.js")).toEqual(["pnpm"]);
  expect(pnpmCommand({ npm_execpath: "/bin/pnpm.js" }, "linux")).toEqual(["pnpm"]);
});
