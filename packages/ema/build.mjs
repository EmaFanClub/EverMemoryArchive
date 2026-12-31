import { chmodSync, cpSync, readFileSync, rmSync } from "node:fs";

// Only the public package ships. Keep one unbundled module graph shared by
// its CLI, root exports and subpaths; consumers need no private workspace.
const dist = new URL("./dist/", import.meta.url);
const { devDependencies } = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8"));
rmSync(dist, { recursive: true, force: true });
for (const [dependency, version] of Object.entries(devDependencies)) {
  const name = /^@prism-shadow\/ema-([a-z][a-z0-9-]*)$/.exec(dependency)?.[1];
  if (!name || version !== "workspace:*") continue;
  cpSync(new URL(`../ema-${name}/dist/`, import.meta.url), new URL(name, dist), { recursive: true });
}
chmodSync(new URL("cli/bin.js", dist), 0o755);
