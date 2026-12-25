import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { defineConfig } from "tsup";

const require = createRequire(import.meta.url);
const PKG_DIR = path.dirname(fileURLToPath(import.meta.url));

async function bundleMedia(dist: string): Promise<void> {
  fs.copyFileSync(require.resolve("silk-wasm/lib/silk.wasm"), path.join(dist, "silk.wasm"));
  // One portable decoder. Do not ship platform binaries or the unused memory64 build.
  const core = createRequire(path.join(PKG_DIR, "../ema/package.json"));
  const wasm = core.resolve("@imagemagick/magick-wasm/magick.wasm");
  fs.copyFileSync(wasm, path.join(dist, "magick.wasm"));
  for (const doc of ["LICENSE", "NOTICE"]) {
    fs.copyFileSync(path.resolve(path.dirname(wasm), "../..", doc), path.join(dist, "magick." + doc));
  }
  await build({
    entryPoints: [path.resolve(PKG_DIR, "../ema/src/media-preview-worker.ts")],
    outfile: path.join(dist, "media-preview-worker.js"),
    platform: "node", target: "node24", format: "esm", bundle: true,
  });
}

const UI_STYLE_MODULES = [
  "base.css",
  "identity-train.css",
  "chat-archive.css",
  "worlds-modals.css",
  "studio-budget.css",
  "trajectory.css",
  "origin.css",
  "studio.css",
];

function bundleUiStylesheet(): void {
  const stylesDir = path.resolve(PKG_DIR, "workbenches/ema/ui/styles");
  const outPath = path.resolve(PKG_DIR, "workbenches/ema/ui/dist/style.css");
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const parts = UI_STYLE_MODULES.map((name) => {
    const filePath = path.join(stylesDir, name);
    return `/* === ${name} === */\n${fs.readFileSync(filePath, "utf8").trimEnd()}\n`;
  });
  fs.writeFileSync(outPath, parts.join("\n"), "utf8");
}

export default defineConfig([
  {
    entry: {
      index: "src/index.ts",
      "world-main": "src/world-main.ts",
      module: "src/module.ts",
      "persona-contract": "src/persona-contract.ts",
      "world-contract": "src/world-contract.ts",
    },
    format: ["esm"],
    platform: "node",
    target: "node24",
    dts: true,
    define: { __EMA_EMBEDDED_MEDIA__: "true" },
    clean: true,
    removeNodeProtocol: false,
    noExternal: [
      "@prism-shadow/EverMemoryArchive",
      "@prismshadow/penguin-core",
      "hono",
      "smol-toml",
      "fast-xml-parser",
    ],
    external: ["playwright", "qrcode-terminal"],
    onSuccess: async () => {
      // tsup cleans generated JS, not files copied by an older build.
      const dist = path.join(PKG_DIR, "dist");
      if (fs.realpathSync(dist) !== path.join(fs.realpathSync(PKG_DIR), "dist"))
        throw Error("Refusing linked plugin output");
      fs.rmSync(path.join(dist, "vrc-probe.py"), { force: true });
      await bundleMedia(dist);
      const { assemble } = await import("../ema/runtime/build-life.mjs");
      const image = path.join(PKG_DIR, "dist/life-runtime");
      // tsup clean only removes its JS outputs, not a previously generated Life directory.
      if (fs.existsSync(image)) {
        if (fs.realpathSync(image) !== path.join(fs.realpathSync(PKG_DIR), "dist/life-runtime"))
          throw Error("Refusing linked Life output");
        fs.rmSync(image, { recursive: true });
      }
      await assemble(image, path.join(PKG_DIR, "life"), { managed: true });
    },
  },
  {
    entry: {
      app: "workbenches/ema/ui/src/main.ts",
    },
    outDir: "workbenches/ema/ui/dist",
    format: ["iife"],
    platform: "browser",
    target: "es2022",
    dts: false,
    clean: true,
    sourcemap: false,
    outExtension() {
      return { js: ".js" };
    },
    onSuccess: async () => {
      bundleUiStylesheet();
    },
  },
]);
