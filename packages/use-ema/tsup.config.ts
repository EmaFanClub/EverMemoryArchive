import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "tsup";

const require = createRequire(import.meta.url);
const PKG_DIR = path.dirname(fileURLToPath(import.meta.url));

function copySilkWasmToDist(): void {
  const wasmSrc = require.resolve("silk-wasm/lib/silk.wasm");
  const wasmDest = path.resolve(PKG_DIR, "dist", "silk.wasm");
  fs.mkdirSync(path.dirname(wasmDest), { recursive: true });
  fs.copyFileSync(wasmSrc, wasmDest);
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
      module: "src/module.ts",
      "persona-contract": "src/persona-contract.ts",
      "world-contract": "src/world-contract.ts",
    },
    format: ["esm"],
    platform: "node",
    target: "node24",
    dts: true,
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
      copySilkWasmToDist();
      const { assemble } = await import("../ema/runtime/build-life.mjs");
      const image = path.join(PKG_DIR, "dist/life-runtime");
      // tsup clean only removes its JS outputs, not a previously generated Life directory.
      if (fs.existsSync(image)) {
        if (fs.realpathSync(image) !== path.join(fs.realpathSync(PKG_DIR), "dist/life-runtime"))
          throw Error("Refusing linked Life output");
        fs.rmSync(image, { recursive: true });
      }
      await assemble(image, path.join(PKG_DIR, "life"), { managed: true });
      fs.copyFileSync(
        path.resolve(PKG_DIR, "../../scripts/expression/vrchat/enter.py"),
        path.resolve(PKG_DIR, "dist/vrc-probe.py"),
      );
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
