/**
 * @prism-shadow/EverMemoryArchive - `ema sticker` CLI Subcommands
 *
 * Companion-owned sticker & meme collection CLI:
 * - `ema sticker save <path> [--tags "委屈,摸头"] [--note "小猫灵魂出窍"] [--source "qq"]`
 * - `ema sticker ls [query] [--tag <tag>] [--limit <n>]`
 * - `ema sticker rm <id>`
 */

import path from "node:path";
import { resolveWorldHubConnection } from "../world-server.js";
import { requestWorldHubEndpoint } from "./hub-http.js";

function printStickerUsage(): void {
  console.log(`Usage:
  ema sticker save <filePath> [--tags "tag1,tag2"] [--note "<desc>"] [--source "<src>"] [--persona <id>] [--url <hubUrl>]
  ema sticker ls [query] [--tag <tag>] [--limit <n>] [--persona <id>] [--url <hubUrl>]
  ema sticker rm <id> [--persona <id>] [--url <hubUrl>]`);
}

export async function runStickerCliCommand(args: string[]): Promise<void> {
  const sub = args[1];
  if (!sub || sub === "--help" || sub === "-h" || sub === "help") {
    printStickerUsage();
    return;
  }

  let configPath: string | undefined;
  let explicitWorldUrl: string | undefined;
  let personaId: string | undefined;
  let tagsRaw: string | undefined;
  let tag: string | undefined;
  let note: string | undefined;
  let source: string | undefined;
  let limit: number | undefined;
  const positional: string[] = [];

  for (let i = 2; i < args.length; i++) {
    const a = args[i];
    if (a === "--config" && i + 1 < args.length) {
      configPath = args[++i];
    } else if ((a === "--url" || a === "--world-url") && i + 1 < args.length) {
      explicitWorldUrl = args[++i].replace(/\/$/, "");
    } else if ((a === "--persona" || a === "-p") && i + 1 < args.length) {
      personaId = args[++i];
    } else if ((a === "--tags" || a === "-t") && i + 1 < args.length) {
      tagsRaw = args[++i];
    } else if (a === "--tag" && i + 1 < args.length) {
      tag = args[++i];
    } else if ((a === "--note" || a === "-n") && i + 1 < args.length) {
      note = args[++i];
    } else if (a === "--source" && i + 1 < args.length) {
      source = args[++i];
    } else if ((a === "--limit" || a === "-l") && i + 1 < args.length) {
      const parsed = Number(args[++i]);
      if (!Number.isFinite(parsed) || parsed <= 0) {
        throw new Error("[EMA Sticker CLI] --limit must be a positive integer.");
      }
      limit = Math.round(parsed);
    } else if (a.startsWith("--")) {
      throw new Error(`[EMA Sticker CLI] Unknown flag: ${a}`);
    } else {
      positional.push(a);
    }
  }

  const conn = await resolveWorldHubConnection({ configPath, explicitUrl: explicitWorldUrl });
  const request = (routePath: string, init: RequestInit = {}) =>
    requestWorldHubEndpoint(conn, routePath, init, { panicTag: "EMA Sticker" });

  if (sub === "save" || sub === "add") {
    const fileArg = positional[0];
    if (!fileArg) {
      throw new Error("[EMA Sticker CLI] Missing image file path. Example: ema sticker save /path/to/meme.gif --tags \"委屈\" --note \"小猫\"");
    }
    const tags = tagsRaw
      ? tagsRaw
          .split(/[,，、\s]+/)
          .map((t) => t.trim())
          .filter(Boolean)
      : [];
    const res = await request("/world/personal/stickers", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...(personaId ? { personaId } : {}),
        filePath: path.resolve(fileArg),
        tags,
        ...(note ? { note } : {}),
        ...(source ? { source } : {}),
      }),
    });
    console.log(JSON.stringify(res));
    return;
  }

  if (sub === "ls" || sub === "list" || sub === "search") {
    const params = new URLSearchParams();
    if (personaId) params.set("persona", personaId);
    if (positional[0]) params.set("q", positional[0]);
    if (tag) params.set("tag", tag);
    if (limit !== undefined) params.set("limit", String(limit));
    const qs = params.toString() ? `?${params.toString()}` : "";
    const res = await request(`/world/personal/stickers${qs}`, { method: "GET" });
    console.log(JSON.stringify(res));
    return;
  }

  if (sub === "rm" || sub === "delete" || sub === "del") {
    const id = positional[0];
    if (!id) {
      throw new Error("[EMA Sticker CLI] Missing sticker id. Example: ema sticker rm stk_123456789abc");
    }
    const params = new URLSearchParams({ id });
    if (personaId) params.set("persona", personaId);
    const res = await request(`/world/personal/stickers?${params.toString()}`, {
      method: "DELETE",
    });
    console.log(JSON.stringify(res));
    return;
  }

  printStickerUsage();
  process.exitCode = 1;
}
