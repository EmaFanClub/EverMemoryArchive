import { defineConfig } from "tsup";

export default defineConfig({
  entry: {
    index: "src/index.ts",
  },
  format: ["esm"],
  platform: "node",
  target: "node24",
  dts: { resolve: ["@prism-shadow/ema-party"] },
  clean: true,
  removeNodeProtocol: false,
  noExternal: [
    "@prism-shadow/ema-party",
    "@prism-shadow/EverMemoryArchive",
    "@prismshadow/penguin-core",
    "hono",
    "smol-toml",
    "fast-xml-parser",
  ],
  external: ["playwright", "qrcode-terminal"],
});
