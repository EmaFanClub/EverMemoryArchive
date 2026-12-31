import { parseDueExpression } from "@prism-shadow/ema-action/notebook.js";
import { resolveWorldHubConnection, requestWorldHubEndpoint } from "@prism-shadow/ema-penguin/world-connection.js";

export async function runMemoCliCommand(args: string[]): Promise<void> {
  const hasExplicitSub = Boolean(args[1] && !args[1].startsWith("-"));
  const sub = hasExplicitSub ? args[1] : "ls";
  const startIdx = hasExplicitSub ? 2 : 1;
  let configPath: string | undefined;
  let explicitWorldUrl: string | undefined;
  let flagPersona: string | undefined;
  let flagKind: string | undefined;
  let flagTitle: string | undefined;
  let flagContent: string | undefined;
  let flagTagsCsv: string | undefined;
  const repeatedTags: string[] = [];
  let flagPriority: string | undefined;
  let flagDue: string | undefined;
  let flagScope: string | undefined;
  let flagStatus: string | undefined;
  let flagQuery: string | undefined;
  let flagLimit: number | undefined;
  const positional: string[] = [];

  for (let i = startIdx; i < args.length; i++) {
    const a = args[i];
    if (a === "--config" && i + 1 < args.length) configPath = args[++i];
    else if ((a === "--url" || a === "--world-url") && i + 1 < args.length)
      explicitWorldUrl = args[++i].replace(/\/$/, "");
    else if ((a === "--persona" || a === "-p") && i + 1 < args.length) flagPersona = args[++i];
    else if (a === "--kind" && i + 1 < args.length) flagKind = args[++i];
    else if ((a === "--title" || a === "-t") && i + 1 < args.length) flagTitle = args[++i];
    else if ((a === "--content" || a === "-c") && i + 1 < args.length) flagContent = args[++i];
    else if (a === "--tags" && i + 1 < args.length) flagTagsCsv = args[++i];
    else if (a === "--tag" && i + 1 < args.length) repeatedTags.push(args[++i]);
    else if (a === "--priority" && i + 1 < args.length) flagPriority = args[++i];
    else if (a === "--due" && i + 1 < args.length) flagDue = args[++i];
    else if ((a === "--scope" || a === "--channel") && i + 1 < args.length) flagScope = args[++i];
    else if (a === "--status" && i + 1 < args.length) flagStatus = args[++i];
    else if ((a === "--q" || a === "--query" || a === "-q") && i + 1 < args.length)
      flagQuery = args[++i];
    else if (a === "--limit" && i + 1 < args.length) {
      const n = Number(args[++i]);
      if (!Number.isInteger(n) || n <= 0) {
        throw new Error("[EMA Memo CLI Panic] --limit must be a positive integer.");
      }
      flagLimit = n;
    } else if (a.startsWith("--")) {
      throw new Error(`[EMA Memo CLI Panic] Unknown flag for 'ema memo': ${a}`);
    } else {
      positional.push(a);
    }
  }

  const effectiveScope = (flagScope || "").trim();
  if (!effectiveScope) {
    throw new Error(
      '[EMA Memo CLI Panic] Explicit --scope "<Channel>" (or --scope "private") is required.',
    );
  }

  const conn = await resolveWorldHubConnection({
    configPath,
    explicitUrl: explicitWorldUrl,
  });

  const requestMemoHub = (routePath: string, init: RequestInit = {}) =>
    requestWorldHubEndpoint(conn, routePath, init, { panicTag: "EMA Memo" });

  const mergeTagsArg = (): string[] | undefined => {
    if (flagTagsCsv === undefined && repeatedTags.length === 0) return undefined;
    const out: string[] = [];
    if (flagTagsCsv !== undefined) {
      out.push(
        ...flagTagsCsv
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
      );
    }
    for (const t of repeatedTags) {
      const trimmed = t.trim();
      if (trimmed) out.push(trimmed);
    }
    return out;
  };

  if (sub === "ls" || sub === "list") {
    const qs = new URLSearchParams();
    qs.set("scope", effectiveScope);
    if (flagPersona) qs.set("persona", flagPersona);
    if (flagKind) qs.set("kind", flagKind);
    if (flagStatus) qs.set("status", flagStatus);
    if (repeatedTags.length > 0) qs.set("tag", repeatedTags[0].trim());
    if (flagQuery) qs.set("q", flagQuery);
    if (flagLimit !== undefined) qs.set("limit", String(flagLimit));
    const result = await requestMemoHub(`/world/personal/memos?${qs.toString()}`, {
      method: "GET",
    });
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  if (sub === "add") {
    if (flagStatus !== undefined) {
      throw new Error("[EMA Memo CLI Panic] --status is not supported on 'ema memo add'.");
    }
    const title = (flagTitle ?? positional[0] ?? "").trim();
    if (!title) {
      throw new Error(
        'Missing --title for "ema memo add". Example: ema memo add --title "买牛奶" --kind todo --due +3h --scope "<Channel>"',
      );
    }
    const dueAtMs =
      flagDue !== undefined
        ? flagDue.trim() === "" || flagDue.trim().toLowerCase() === "none"
          ? null
          : parseDueExpression(flagDue)
        : undefined;
    const mergedTags = mergeTagsArg();
    const body: Record<string, unknown> = {
      scope: effectiveScope,
      ...(flagPersona ? { personaId: flagPersona } : {}),
      ...(flagKind ? { kind: flagKind } : {}),
      title,
      ...(flagContent !== undefined ? { content: flagContent } : {}),
      ...(mergedTags !== undefined ? { tags: mergedTags } : {}),
      ...(flagPriority ? { priority: flagPriority } : {}),
      ...(dueAtMs !== undefined ? { dueAtMs } : {}),
    };
    const result = await requestMemoHub("/world/personal/memos", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  if (
    sub === "done" ||
    sub === "reopen" ||
    sub === "archive" ||
    sub === "rm" ||
    sub === "delete" ||
    sub === "update"
  ) {
    const id = (positional[0] || "").trim();
    if (!id) {
      throw new Error(`Missing memo ID for "ema memo ${sub}".`);
    }
    const action = sub === "rm" ? "delete" : sub === "done" ? "complete" : sub;
    const dueAtMs =
      flagDue !== undefined
        ? flagDue.trim() === "" || flagDue.trim().toLowerCase() === "none"
          ? null
          : parseDueExpression(flagDue)
        : undefined;
    const mergedTags = mergeTagsArg();
    const body: Record<string, unknown> = {
      action,
      scope: effectiveScope,
      ...(flagPersona ? { personaId: flagPersona } : {}),
      ...(action === "update" && flagTitle !== undefined ? { title: flagTitle } : {}),
      ...(action === "update" && flagContent !== undefined ? { content: flagContent } : {}),
      ...(action === "update" && mergedTags !== undefined ? { tags: mergedTags } : {}),
      ...(action === "update" && flagPriority ? { priority: flagPriority } : {}),
      ...(action === "update" && flagStatus ? { status: flagStatus } : {}),
      ...(action === "update" && dueAtMs !== undefined ? { dueAtMs } : {}),
    };
    const result = await requestMemoHub(
      `/world/personal/memos/${encodeURIComponent(id)}/action`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      },
    );
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  throw new Error(
    `Unknown 'memo' subcommand: '${sub}'. Use add, ls, done, reopen, archive, update, or rm.`,
  );
}
