import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";

// Each plugin builds from its own directory. Use the same private exports for
// esbuild and for declaration rollup, which otherwise treats workspace links as external.
const packages = resolve("../../packages");
const noExternal: string[] = [];
const paths: Record<string, string[]> = {};
// The host and its browser contract both bundle the workspace application, never the CLI.
if (resolve(".") === resolve("../../plugins/use-ema")) {
  const app = "@prism-shadow/EverMemoryArchive";
  noExternal.push(app);
  paths[app + "/*"] = [resolve(packages, "ema/src/*.ts")];
}
for (const dir of readdirSync(packages, { withFileTypes: true })) {
  if (!dir.isDirectory()) continue;
  const root = join(packages, dir.name);
  const file = join(root, "package.json");
  if (!existsSync(file)) continue;
  const pkg = JSON.parse(readFileSync(file, "utf8"));
  if (pkg.private !== true) continue;
  noExternal.push(pkg.name);
  for (const [subpath, target] of Object.entries<string | { types: string }>(pkg.exports)) {
    const types = typeof target === "string" ? target.replace(/\.([cm]?)js$/, ".d.$1ts") : target.types;
    paths[pkg.name + subpath.slice(1)] = [resolve(root, types)];
  }
}

export default { removeNodeProtocol: false, noExternal, dts: { compilerOptions: { paths } } };
