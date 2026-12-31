import { defineConfig } from "tsup";

export default defineConfig({
  entry: { index: "src/index.ts" },
  format: ["esm"],
  platform: "node",
  target: "node24",
  dts: true,
  clean: true,
  splitting: false,
  removeNodeProtocol: false,
  noExternal: ["@prism-shadow/EverMemoryArchive", "@prismshadow/penguin-core", "hono"],
});
