import { createRequire } from "node:module";

const name = "@penguinharness/use-ema";
export const service = {
  name,
  version: createRequire(import.meta.url)("../package.json").version as string,
  mount: `/api/plugins/${name}`,
} as const;
export const worldApiPrefix = service.mount + "/world";

export function workbenchRoutePath(path: string): string {
  if (path === service.mount || path.startsWith(service.mount + "/")) path = path.slice(service.mount.length);
  return path.replace(/\/$/, "").replace(/^\/api(?=\/|$)/, "") || "/";
}
