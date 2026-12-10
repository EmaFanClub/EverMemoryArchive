import { defineConfig } from "tsup";

export default defineConfig({
  entry: {
    index: "src/index.ts",
    world: "src/world.ts",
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
});
