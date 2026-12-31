import { defineConfig } from "tsup";
import privateBuild from "../../scripts/tsup-private.js";

export default defineConfig({
  entry: {
    index: "src/index.ts",
    cli: "src/cli.ts",
  },
  format: ["esm"],
  platform: "node",
  target: "node24",
  dts: privateBuild.dts,
  clean: true,
  removeNodeProtocol: false,
  noExternal: [
    ...privateBuild.noExternal,
    "@prismshadow/penguin-core",
    "hono",
    "smol-toml",
    "fast-xml-parser",
  ],
  external: ["playwright", "qrcode-terminal"],
});
