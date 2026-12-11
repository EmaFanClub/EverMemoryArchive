/**
 * @prism-shadow/EverMemoryArchive - `ema schedule` CLI Subcommands
 *
 * Companion-owned Self-Schedule interface:
 *   ema schedule set (--in 2h | --at "16:30") --note "..." [--kind thought|commitment|self_activity]
 *   ema schedule ls [--all]
 *   ema schedule cancel <id>
 */

import { resolveWorldHubConnection } from "../world-server.js";
import { requestWorldHubEndpoint } from "./hub-http.js";

function inferWorldFromChannel(channelId?: string): string | undefined {
  if (!channelId) return undefined;
  const idx = channelId.indexOf(":");
  if (idx <= 0) return undefined;
  const prefix = channelId.slice(0, idx).trim().toLowerCase();
  if (prefix === "qqbot" || prefix === "web" || prefix === "channel" || prefix === "bilibili") {
    return prefix;
  }
  return undefined;
}

export async function runScheduleCliCommand(args: string[]): Promise<void> {
  const hasExplicitSub = Boolean(args[1] && !args[1].startsWith("-"));
  const sub = hasExplicitSub ? args[1].toLowerCase() : "ls";
  const startIdx = hasExplicitSub ? 2 : 1;

  let configPath: string | undefined;
  let agentId: string | undefined;
  let explicitWorldUrl: string | undefined;
  let personaId: string | undefined;
  let world: string | undefined;
  let channelId: string | undefined;
  let kind: string | undefined;
  let inSpec: string | undefined;
  let atSpec: string | undefined;
  let note: string | undefined;
  let scheduleIdFlag: string | undefined;
  let keepOnReply = false;
  let includeAll = false;
  let asJson = false;
  const positional: string[] = [];

  for (let i = startIdx; i < args.length; i++) {
    const a = args[i];
    if (a === "--config" && i + 1 < args.length) configPath = args[++i];
    else if ((a === "--agent" || a === "-a") && i + 1 < args.length) agentId = args[++i];
    else if ((a === "--url" || a === "--world-url") && i + 1 < args.length)
      explicitWorldUrl = args[++i].replace(/\/$/, "");
    else if ((a === "--persona" || a === "-p") && i + 1 < args.length) personaId = args[++i];
    else if (a === "--world" && i + 1 < args.length) world = args[++i];
    else if ((a === "--channel" || a === "-c") && i + 1 < args.length) channelId = args[++i];
    else if ((a === "--kind" || a === "-k") && i + 1 < args.length) kind = args[++i];
    else if (a === "--in" && i + 1 < args.length) inSpec = args[++i];
    else if (a === "--at" && i + 1 < args.length) atSpec = args[++i];
    else if ((a === "--note" || a === "--reason" || a === "-m") && i + 1 < args.length)
      note = args[++i];
    else if (a === "--id" && i + 1 < args.length) scheduleIdFlag = args[++i];
    else if (a === "--keep-on-reply") keepOnReply = true;
    else if (a === "--all") includeAll = true;
    else if (a === "--json") asJson = true;
    else if (a.startsWith("--")) {
      throw new Error(`[EMA Schedule CLI] Unknown flag: ${a}`);
    } else {
      positional.push(a);
    }
  }

  const conn = await resolveWorldHubConnection({
    configPath,
    agentId,
    explicitUrl: explicitWorldUrl,
  });

  if (sub === "set" || sub === "add") {
    const effectiveNote = (note || positional.join(" ")).trim();
    if (!effectiveNote) {
      throw new Error(
        `Usage: ema schedule set (--in 2h | --at "16:30") --note "写给未来自己的备忘" [--kind thought|commitment|self_activity]`,
      );
    }
    if (!inSpec && !atSpec) {
      throw new Error("Provide either --in <duration> (e.g. 2h, 45m) or --at <time> (e.g. 16:30).");
    }
    const effectiveWorld = world || inferWorldFromChannel(channelId);
    const body: Record<string, unknown> = {
      ...(personaId ? { personaId } : {}),
      ...(effectiveWorld ? { world: effectiveWorld } : {}),
      ...(channelId ? { channelId } : {}),
      ...(kind ? { kind } : {}),
      ...(inSpec ? { in: inSpec } : {}),
      ...(atSpec ? { at: atSpec } : {}),
      note: effectiveNote,
      ...(keepOnReply ? { cancelOnUserReply: false } : {}),
    };
    const res = await requestWorldHubEndpoint(
      conn,
      "/world/schedule",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      },
      { panicTag: "EMA Schedule", timeoutMs: 8000 },
    );
    console.log(JSON.stringify(res, null, 2));
    return;
  }

  if (sub === "ls" || sub === "list") {
    const params = new URLSearchParams();
    if (personaId) params.set("persona", personaId);
    if (world) params.set("world", world);
    if (channelId) params.set("channel", channelId);
    if (includeAll) params.set("all", "1");
    const qs = params.toString() ? `?${params.toString()}` : "";
    const res = (await requestWorldHubEndpoint(
      conn,
      `/world/schedule${qs}`,
      { method: "GET" },
      { panicTag: "EMA Schedule", timeoutMs: 8000 },
    )) as { schedules?: Array<Record<string, any>> };
    if (asJson) {
      console.log(JSON.stringify(res, null, 2));
      return;
    }
    const list = Array.isArray(res?.schedules) ? res.schedules : [];
    if (list.length === 0) {
      console.log("(no pending self-schedules)");
      return;
    }
    for (const s of list) {
      console.log(
        `[${s.id}] ${s.localTime || new Date(s.fireAtMs).toISOString()} (${s.kind}, ${s.status}) — ${s.note}`,
      );
    }
    return;
  }

  if (sub === "cancel" || sub === "rm" || sub === "delete") {
    const id = (scheduleIdFlag || positional[0] || "").trim();
    if (!id) {
      throw new Error(
        "Usage: ema schedule cancel <scheduleId> (or --id <scheduleId>) [--persona <id>] [--url <url>]",
      );
    }
    const params = new URLSearchParams({ id });
    if (personaId) params.set("persona", personaId);
    const res = await requestWorldHubEndpoint(
      conn,
      `/world/schedule?${params.toString()}`,
      { method: "DELETE" },
      { panicTag: "EMA Schedule", timeoutMs: 8000 },
    );
    console.log(JSON.stringify(res, null, 2));
    return;
  }

  throw new Error(
    `Unknown 'ema schedule' subcommand "${sub}". Use: ema schedule set | ls | cancel`,
  );
}
