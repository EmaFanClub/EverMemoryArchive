import { resolveWorldHubConnection, requestWorldHubEndpoint } from "@prism-shadow/ema-penguin/world-connection.js";

export async function runScheduleCliCommand(args: string[]): Promise<void> {
  const hasExplicitSub = Boolean(args[1] && !args[1].startsWith("-"));
  const sub = hasExplicitSub ? args[1].toLowerCase() : "ls";
  const listing = sub === "ls" || sub === "list";
  if (!listing && !["cancel", "rm", "delete"].includes(sub)) {
    throw new Error(`Unknown 'ema schedule' subcommand "${sub}". Use: ema schedule ls | cancel`);
  }
  const startIdx = hasExplicitSub ? 2 : 1;

  let configPath: string | undefined;
  let explicitWorldUrl: string | undefined;
  let personaId: string | undefined;
  let world: string | undefined;
  let channelId: string | undefined;
  let scheduleId: string | undefined;
  let includeAll = false;
  let asJson = false;

  for (let i = startIdx; i < args.length; i++) {
    const a = args[i];
    if (a === "--config" && i + 1 < args.length) configPath = args[++i];
    else if ((a === "--url" || a === "--world-url") && i + 1 < args.length)
      explicitWorldUrl = args[++i].replace(/\/$/, "");
    else if ((a === "--persona" || a === "-p") && i + 1 < args.length) personaId = args[++i];
    else if (a === "--world" && i + 1 < args.length) world = args[++i];
    else if ((a === "--channel" || a === "-c") && i + 1 < args.length) channelId = args[++i];
    else if (a === "--id" && i + 1 < args.length) scheduleId = args[++i];
    else if (a === "--all") includeAll = true;
    else if (a === "--json") asJson = true;
    else if (a.startsWith("-")) {
      throw new Error(`[EMA Schedule CLI] Unknown flag: ${a}`);
    } else {
      scheduleId ??= a;
    }
  }

  const params = new URLSearchParams();
  if (!listing) {
    if (!scheduleId?.trim()) throw new Error("Usage: ema schedule cancel <id> (or --id <id>)");
    params.set("id", scheduleId.trim());
  }
  if (personaId) params.set("persona", personaId);
  if (listing && world) params.set("world", world);
  if (listing && channelId) params.set("channel", channelId);
  if (listing && includeAll) params.set("all", "1");

  const conn = await resolveWorldHubConnection({ configPath, explicitUrl: explicitWorldUrl });
  const res = await requestWorldHubEndpoint(
    conn,
    `/world/schedule${params.size ? `?${params}` : ""}`,
    { method: listing ? "GET" : "DELETE" },
    { panicTag: "EMA Schedule", timeoutMs: 8000 },
  );
  if (!listing || asJson) {
    console.log(JSON.stringify(res, null, 2));
    return;
  }
  const schedules = Array.isArray(res?.schedules) ? res.schedules : [];
  if (schedules.length === 0) {
    console.log("(no matching schedules)");
    return;
  }
  for (const s of schedules) {
    console.log(
      `[${s.id}] ${s.localTime || new Date(s.fireAtMs).toISOString()} (${s.kind}, ${s.status}) — ${s.note}`,
    );
  }
}
