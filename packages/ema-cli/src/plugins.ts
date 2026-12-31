import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import type { CliCommandData } from "@prismshadow/penguin-core/cli";

// EMA runs its existing argv handlers in the terminal. This isn't a Penguin
// server command (which would run against the server's files and credentials).
type Contribution = CliCommandData & {
  name: string;
  checkout: string;
  usage: string;
  aliases?: string[];
  world?: string;
};

type LocalCli = {
  default(args: string[]): Promise<void>;
  formatWorldItem?(item: Record<string, unknown>): Record<string, unknown> | undefined;
  formatWorldResult?(targetPath: string, result: Record<string, unknown>): unknown;
};

const manifest = new URL("./plugins.json", import.meta.url);
const entries: Contribution[] = existsSync(manifest) ? JSON.parse(readFileSync(manifest, "utf8")) : [];
const require = createRequire(import.meta.url);

function resolve(entry: Contribution): URL | undefined {
  // The module specifier comes only from the build, never from argv or a URL.
  try {
    return pathToFileURL(require.resolve(entry.name + "/cli"));
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== "MODULE_NOT_FOUND" && code !== "ERR_PACKAGE_PATH_NOT_EXPORTED") throw error;
  }
  // A workspace build can use an unlinked sibling. Installed packages do not
  // contain build.mjs and must never search outside the package resolution path.
  const parent = new URL("../", import.meta.url);
  const root = parent.pathname.endsWith("/dist/") ? new URL("../", parent) : parent;
  if (/\/packages\/ema(?:-cli)?\/$/.test(root.pathname) && existsSync(new URL("build.mjs", root))) {
    const local = new URL(entry.checkout, root);
    if (existsSync(local)) return local;
  }
  return undefined;
}

export const plugins = entries.map(entry => {
  const url = resolve(entry);
  const load = url && ((): Promise<LocalCli> => import(url.href));
  return { ...entry, load };
});

export async function worldPresentation(targetPath: string) {
  const world = /^\/world\/([^/?]+)\//i.exec(targetPath)?.[1].toLowerCase();
  return world ? plugins.find(plugin => plugin.world === world)?.load?.() : undefined;
}
