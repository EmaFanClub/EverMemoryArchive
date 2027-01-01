import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { defineConfig } from "tsup";
import privateBuild from "../../scripts/tsup-private.js";

const require = createRequire(import.meta.url);
const PKG_DIR = path.dirname(fileURLToPath(import.meta.url));

async function bundleMedia(dist: string): Promise<void> {
  fs.copyFileSync(require.resolve("silk-wasm/lib/silk.wasm"), path.join(dist, "silk.wasm"));
  // One portable decoder. Do not ship platform binaries or the unused memory64 build.
  const worker = require.resolve("@prism-shadow/ema-cognition/media-preview-worker.js");
  const wasm = createRequire(worker).resolve("@imagemagick/magick-wasm/magick.wasm");
  fs.copyFileSync(wasm, path.join(dist, "magick.wasm"));
  for (const doc of ["LICENSE", "NOTICE"]) {
    fs.copyFileSync(path.resolve(path.dirname(wasm), "../..", doc), path.join(dist, "magick." + doc));
  }
  await build({
    entryPoints: [worker],
    outfile: path.join(dist, "media-preview-worker.js"),
    platform: "node", target: "node24", format: "esm", bundle: true,
  });
}

export default defineConfig({
  entry: {
    index: "src/index.ts",
    "world-main": "../../packages/ema/src/world/world-main.ts",
    module: "src/module.ts",
    "persona-contract": "src/persona-contract.ts",
    "world-contract": "src/world-contract.ts",
  },
  format: ["esm"],
  platform: "node",
  target: "node24",
  dts: privateBuild.dts,
  // Penguin includes CommonJS dependencies; provide Node require in ESM chunks.
  banner: { js: 'const require=process.getBuiltinModule("node:module").createRequire(import.meta.url);' },
  define: {
    __EMA_EMBEDDED_MEDIA__: "true",
    __EMA_WORLD_SKILL__: JSON.stringify("../skills/ema-world/SKILL.md"),
  },
  clean: true,
  removeNodeProtocol: false,
  noExternal: [
    ...privateBuild.noExternal,
    "@prismshadow/penguin-core",
    "@modelcontextprotocol/server",
    "yaml",
    "zod",
    "hono",
    "smol-toml",
    "fast-xml-parser",
  ],
  external: ["qrcode-terminal"],
  onSuccess: async () => {
    // tsup cleans generated JS, not files copied by an older build.
    const dist = path.join(PKG_DIR, "dist");
    if (fs.realpathSync(dist) !== path.join(fs.realpathSync(PKG_DIR), "dist"))
      throw Error("Refusing linked plugin output");
    fs.rmSync(path.join(dist, "vrc-probe.py"), { force: true });
    await bundleMedia(dist);
  },
});
