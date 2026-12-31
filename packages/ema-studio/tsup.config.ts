import { defineConfig } from "tsup";

export default defineConfig([
  {
    entry: { index: "src/index.ts" },
    format: ["esm"],
    platform: "node",
    target: "node24",
    noExternal: ["@prismshadow/penguin-core"],
    dts: true,
    clean: true,
  },
  {
    entry: {
      app: "studio/main.ts",
      style: "workbenches/ema/ui/style.css",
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
