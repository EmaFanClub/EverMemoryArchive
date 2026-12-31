import { cpSync, existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";

// Only the public package ships. Keep one unbundled module graph shared by
// its CLI, root exports and subpaths; consumers need no private workspace.
const dist = new URL("./dist/", import.meta.url);
rmSync(dist, { recursive: true, force: true });
for (const name of ["actor", "expression", "memory", "world"]) {
  cpSync(new URL(`../ema-${name}/dist/`, import.meta.url), new URL(name, dist), { recursive: true });
}

// Freeze the terminal contributions as data. A checkout without plugins is
// valid; building the portal neither imports nor builds any plugin.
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
writeFileSync(new URL("cli-plugins.json", dist), JSON.stringify(commands));
