import { chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = new URL("./", import.meta.url);
const dist = new URL("./dist/", root);
const cli = new URL("./cli/", dist);
const { dependencies } = JSON.parse(readFileSync(new URL("package.json", root), "utf8"));

// Ship just the executable and the workspace code its commands actually use.
// Split lazy imports so --help reads metadata without loading command implementations.
rmSync(dist, { recursive: true, force: true });
await build({
  absWorkingDir: fileURLToPath(root),
  entryPoints: ["src/cli/bin.ts"],
  outdir: fileURLToPath(cli),
  platform: "node",
  target: "node22",
  format: "esm",
  bundle: true,
  splitting: true,
  external: Object.keys(dependencies),
});
chmodSync(new URL("bin.js", cli), 0o755);

const tools = new URL("./penguin/bin/", dist);
mkdirSync(tools, { recursive: true });
for (const name of ["bwrap-whitelist", "sandbox-profile"]) {
  copyFileSync(new URL(`../ema-penguin/dist/bin/${name}`, root), new URL(name, tools));
}

// Freeze the terminal contributions as data. A checkout without plugins is
// valid; building the terminal neither imports nor builds any plugin.
const plugins = new URL("../../plugins/", import.meta.url);
const commands = [];
for (const dir of existsSync(plugins) ? readdirSync(plugins, { withFileTypes: true }) : []) {
  if (!dir.isDirectory() || !/^[a-z][a-z0-9-]*$/.test(dir.name)) continue;
  const manifest = new URL(`${dir.name}/package.json`, plugins);
  if (!existsSync(manifest)) continue;
  const { name, exports, emaCli } = JSON.parse(readFileSync(manifest, "utf8"));
  if (!emaCli) continue;
  const entry = exports?.["./cli"]?.default;
  if (!/^@[a-z0-9-]+\/[a-z][a-z0-9-]*$/.test(name) || !/^\.\/dist\/[a-z0-9-]+\.js$/.test(entry)) {
    throw Error(`Invalid terminal export in ${dir.name}`);
  }
  commands.push({ ...emaCli, name, checkout: `../../plugins/${dir.name}/${entry.slice(2)}` });
}
writeFileSync(new URL("plugins.json", cli), JSON.stringify(commands));
