import { defineConfig, type Options } from "tsup";
import privateBuild from "../../scripts/tsup-private.js";
import { acquireNotices, notices } from "./notices.mjs";

const shared = {
  format: ["esm"],
  dts: privateBuild.dts,
  splitting: false,
  removeNodeProtocol: false,
  esbuildPlugins: [
    {
      name: "hd0-code-only",
      setup(build) {
        // Reject asset imports before a loader can inline them into the published JS.
        build.onLoad({ filter: /.*/, namespace: "file" }, ({ path }) => {
          if (!/\.[cm]?[jt]s$/.test(path)) throw Error("Unexpected HD0 build input: " + path);
          if (
            build.initialOptions.platform === "node" &&
            /[\\/]node_modules[\\/](three|modern-tar)[\\/]/.test(path)
          )
            throw Error("Browser importer reached the headless World: " + path);
        });
      },
    },
  ],
} satisfies Options;

// Independent entries in one output directory: neither build cleans the other's files.
export default defineConfig([
  {
    ...shared,
    entry: { index: "src/index.ts" },
    platform: "node",
    target: "node24",
    noExternal: [...privateBuild.noExternal, "@prismshadow/penguin-core", "entities", "rxjs"],
    banner: { js: notices("@prismshadow/penguin-core", "entities", "rxjs") },
  },
  {
    ...shared,
    entry: { acquire: "src/acquire.ts" },
    platform: "browser",
    target: "es2022",
    noExternal: ["three", "modern-tar"],
    banner: { js: acquireNotices },
  },
]);
