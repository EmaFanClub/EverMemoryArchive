import { defineConfig } from "tsup";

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
  },
]);
