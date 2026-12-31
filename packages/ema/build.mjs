import { cpSync, rmSync } from "node:fs";

// Only the public package ships. Keep one unbundled module graph shared by
// its CLI, root exports and subpaths; consumers need no private workspace.
const dist = new URL("./dist/", import.meta.url);
rmSync(dist, { recursive: true, force: true });
for (const name of ["actor", "expression", "world"]) {
  cpSync(new URL(`../ema-${name}/dist/`, import.meta.url), new URL(name, dist), { recursive: true });
}
