/**
 * @prism-shadow/EverMemoryArchive - `ema memory` & `ema memo` CLI Subcommands
 */

import fs from "node:fs";
import path from "node:path";
import { readColdArchiveSceneVerbatim, resolveEpochChildScenes } from "../compaction/index.js";
import { loadEmaGlobalConfig } from "../config.js";
import { parseDueExpression } from "../personal/index.js";
import { resolveWorldHubConnection } from "../world-server.js";
import { requestWorldHubEndpoint } from "./hub-http.js";

export async function runMemoryCliCommand(args: string[]): Promise<void> {
  const hasExplicitSub = Boolean(args[1] && !args[1].startsWith("-"));
  const sub = hasExplicitSub ? args[1] : "ls";
  const startIdx = hasExplicitSub ? 2 : 1;
  let configPath: string | undefined;
  let agentId: string | undefined;
  let explicitWorldUrl: string | undefined;
  let flagPersona: string | undefined;
  let flagPersonaDir: string | undefined;
  let asJson = false;
  const positional: string[] = [];

  for (let i = startIdx; i < args.length; i++) {
    const a = args[i];
    if (a === "--config" && i + 1 < args.length) configPath = args[++i];
    else if ((a === "--agent" || a === "-a") && i + 1 < args.length) agentId = args[++i];
    else if ((a === "--url" || a === "--world-url") && i + 1 < args.length)
      explicitWorldUrl = args[++i].replace(/\/$/, "");
    else if ((a === "--persona" || a === "-p") && i + 1 < args.length) flagPersona = args[++i];
    else if (a === "--persona-dir" && i + 1 < args.length) flagPersonaDir = args[++i];
    else if (a === "--json") asJson = true;
    else if (a.startsWith("--")) {
      throw new Error(`[EMA Memory CLI Panic] Unknown flag for 'ema memory': ${a}`);
    } else {
      positional.push(a);
    }
  }

  const resolveLocalPersonaDir = (): string | null => {
    if (flagPersonaDir && fs.existsSync(flagPersonaDir)) return flagPersonaDir;
    const envDir = process.env.EMA_PERSONA_DIR?.trim();
    if (envDir && fs.existsSync(envDir)) return envDir;
    try {
      const cfg = loadEmaGlobalConfig(configPath);
      const candidates: string[] = [];
      if (flagPersona?.trim()) candidates.push(flagPersona.trim());
      const envPersona = process.env.EMA_PERSONA_ID?.trim();
      if (envPersona) candidates.push(envPersona);
      const activeFromCfg = (cfg as any).activePersonaId;
      if (typeof activeFromCfg === "string" && activeFromCfg.trim()) {
        candidates.push(activeFromCfg.trim());
      }
      for (const cand of candidates) {
        if (!/^[a-zA-Z0-9._-]+$/.test(cand)) continue;
        const pDir = path.join(cfg.personasDir, cand);
        if (
          fs.existsSync(path.join(pDir, "cold-archive.sqlite")) ||
          fs.existsSync(path.join(pDir, "cognitive-state.json"))
        ) {
          return pDir;
        }
      }
      if (fs.existsSync(cfg.personasDir)) {
        const dirs = fs
          .readdirSync(cfg.personasDir, { withFileTypes: true })
          .filter((d) => d.isDirectory())
          .map((d) => path.join(cfg.personasDir, d.name))
          .filter((p) => fs.existsSync(path.join(p, "cold-archive.sqlite")));
        if (dirs.length === 1) return dirs[0];
      }
    } catch {
      // Ignore config lookup error
    }
    return null;
  };

  const tryHubGet = async (routePath: string): Promise<any | null> => {
    if (flagPersonaDir) return null;
    try {
      const conn = await resolveWorldHubConnection({
        configPath,
        agentId,
        explicitUrl: explicitWorldUrl,
      });
      return await requestWorldHubEndpoint(
        conn,
        routePath,
        { method: "GET" },
        { panicTag: "EMA Memory", timeoutMs: 5000 },
      );
    } catch {
      return null;
    }
  };

  const personaQuery = flagPersona?.trim() ? `?persona=${encodeURIComponent(flagPersona.trim())}` : "";

  if (sub === "ls" || sub === "list") {
    const hubData = await tryHubGet(`/world/memory/scenes${personaQuery}`);
    if (hubData) {
      if (asJson) {
        console.log(JSON.stringify(hubData, null, 2));
      } else {
        for (const ep of hubData.l1Epochs || []) {
          console.log(
            `[L1 ${ep.epochId}] ${ep.title} (${ep.timeSpan}) -> scenes: ${(ep.sourceSceneIds || []).join(", ")}`,
          );
        }
        for (const sc of hubData.scenes || []) {
          console.log(`[L0 ${sc.sceneId}] ${sc.title} (${sc.setting})`);
        }
      }
      return;
    }
    const localDir = resolveLocalPersonaDir();
    if (!localDir) {
      throw new Error(
        "[EMA Memory CLI] Unable to locate World Hub or local persona directory. Pass --persona <id> or --url <hubUrl>.",
      );
    }
    const statePath = path.join(localDir, "cognitive-state.json");
    const state = fs.existsSync(statePath)
      ? JSON.parse(fs.readFileSync(statePath, "utf8"))
      : { memoryIndex: [], l1MemoryIndex: [] };
    const out = {
      personaDir: localDir,
      l1Epochs: state.l1MemoryIndex || [],
      scenes: (state.memoryIndex || []).map((s: any) => ({
        sceneId: s.sceneId,
        order: s.order,
        title: s.title,
        setting: s.setting,
        scope: s.scope,
        rolledUpIntoEpochId: s.rolledUpIntoEpochId,
      })),
    };
    if (asJson) {
      console.log(JSON.stringify(out, null, 2));
    } else {
      for (const ep of out.l1Epochs) {
        console.log(
          `[L1 ${ep.epochId}] ${ep.title} (${ep.timeSpan}) -> scenes: ${(ep.sourceSceneIds || []).join(", ")}`,
        );
      }
      for (const sc of out.scenes) {
        console.log(`[L0 ${sc.sceneId}] ${sc.title} (${sc.setting})`);
      }
    }
    return;
  }

  if (sub === "read" || sub === "get") {
    const sceneId = positional[0]?.trim();
    if (!sceneId) {
      throw new Error(
        "[EMA Memory CLI] Usage: ema memory read <sceneId> [--persona <id>] [--url <hubUrl>]",
      );
    }
    const sep = personaQuery ? "&" : "?";
    const hubData = await tryHubGet(
      `/world/memory/scene${personaQuery}${sep}sceneId=${encodeURIComponent(sceneId)}`,
    );
    let entry = hubData?.scene || null;
    if (!entry) {
      const localDir = resolveLocalPersonaDir();
      if (localDir) {
        entry = readColdArchiveSceneVerbatim(path.join(localDir, "cold-archive.sqlite"), sceneId);
      }
    }
    if (!entry) {
      throw new Error(`[EMA Memory CLI] Cold-archive scene "${sceneId}" not found.`);
    }
    if (asJson) {
      console.log(JSON.stringify(entry, null, 2));
    } else {
      console.log(`=== Verbatim Cold Archive: ${entry.sceneId} | ${entry.title} (${entry.setting}) ===`);
      for (const item of entry.items || []) {
        const line = [item.inputText, item.gtActionText || item.predictedAction]
          .filter((s) => typeof s === "string" && s.trim())
          .join("\n  -> ");
        console.log(`[turn ${item.turnIndexInScene ?? 0} | ${item.turnId}] ${line}`);
      }
    }
    return;
  }

  if (sub === "epoch") {
    const epochId = positional[0]?.trim();
    if (!epochId) {
      throw new Error(
        "[EMA Memory CLI] Usage: ema memory epoch <epochId> [--persona <id>] [--url <hubUrl>]",
      );
    }
    const sep = personaQuery ? "&" : "?";
    const hubData = await tryHubGet(
      `/world/memory/epoch${personaQuery}${sep}epochId=${encodeURIComponent(epochId)}`,
    );
    let resolved = hubData?.epoch
      ? { epoch: hubData.epoch, childScenes: hubData.childScenes || [] }
      : null;
    if (!resolved) {
      const localDir = resolveLocalPersonaDir();
      if (localDir && fs.existsSync(path.join(localDir, "cognitive-state.json"))) {
        const state = JSON.parse(fs.readFileSync(path.join(localDir, "cognitive-state.json"), "utf8"));
        resolved = resolveEpochChildScenes(state, epochId);
      }
    }
    if (!resolved) {
      throw new Error(`[EMA Memory CLI] L1 epoch "${epochId}" not found.`);
    }
    if (asJson) {
      console.log(JSON.stringify(resolved, null, 2));
    } else {
      console.log(
        `=== L1 Epoch: ${resolved.epoch.epochId} | ${resolved.epoch.title} (${resolved.epoch.timeSpan}) ===`,
      );
      console.log(`Summary: ${resolved.epoch.summary}`);
      for (const sc of resolved.childScenes) {
        console.log(`- [${sc.sceneId} | ${sc.title} (${sc.setting})]: ${sc.summary}`);
      }
    }
    return;
  }

  if (sub === "context" || sub === "ctx") {
    const hubData = await tryHubGet(`/world/memory/context${personaQuery}`);
    let ctxData: { commonGround?: any; softThreads?: any[] } | null = hubData
      ? { commonGround: hubData.commonGround, softThreads: hubData.softThreads }
      : null;
    if (!ctxData) {
      const localDir = resolveLocalPersonaDir();
      if (localDir && fs.existsSync(path.join(localDir, "cognitive-state.json"))) {
        const state = JSON.parse(
          fs.readFileSync(path.join(localDir, "cognitive-state.json"), "utf8"),
        );
        ctxData = {
          commonGround: state.commonGround || { explored: [], openDimensions: [] },
          softThreads: Array.isArray(state.softThreads) ? state.softThreads : [],
        };
      }
    }
    if (!ctxData) {
      throw new Error(
        "[EMA Memory CLI] Unable to locate World Hub or local cognitive-state.json.",
      );
    }
    if (asJson) {
      console.log(JSON.stringify(ctxData, null, 2));
      return;
    }
    const explored = Array.isArray(ctxData.commonGround?.explored)
      ? ctxData.commonGround.explored
      : [];
    const threads = Array.isArray(ctxData.softThreads) ? ctxData.softThreads : [];
    console.log("=== Common Ground ===");
    if (explored.length === 0) console.log("(none)");
    for (const item of explored) {
      console.log(`- [${item.dimension}] ${item.summary}`);
    }
    console.log("=== Soft Threads ===");
    if (threads.length === 0) console.log("(none)");
    for (const t of threads) {
      console.log(`- ${t.topic}: ${t.context}`);
    }
    return;
  }

  throw new Error(
    `[EMA Memory CLI] Unknown subcommand "${sub}". Use: ls | read <sceneId> | epoch <epochId> | context.`,
  );
}

export async function runMemoCliCommand(args: string[]): Promise<void> {
  const hasExplicitSub = Boolean(args[1] && !args[1].startsWith("-"));
  const sub = hasExplicitSub ? args[1] : "ls";
  const startIdx = hasExplicitSub ? 2 : 1;
  let configPath: string | undefined;
  let agentId: string | undefined;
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
    else if ((a === "--agent" || a === "-a") && i + 1 < args.length) agentId = args[++i];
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
    agentId,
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
