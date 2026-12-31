import { chmodSync, existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";

const dist = new URL("./dist/", import.meta.url);
chmodSync(new URL("bin.js", dist), 0o755);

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
writeFileSync(new URL("plugins.json", dist), JSON.stringify(commands));
