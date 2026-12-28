import { win32 } from "node:path";

// Windows' pnpm.cmd is not an executable. Reuse the pnpm that launched this
// script, passing arguments directly (no shell quoting of paths or versions).
export function pnpmCommand(env = process.env, platform = process.platform) {
  const cli = env.npm_execpath;
  if (platform === "win32" && cli && win32.isAbsolute(cli)) {
    const name = win32.basename(cli);
    if (/^pnpm(?:-native)?\.exe$/i.test(name)) return [cli];
    if (/^pnpm\.[cm]?js$/i.test(name)) return [process.execPath, cli];
  }
  return ["pnpm"];
}
