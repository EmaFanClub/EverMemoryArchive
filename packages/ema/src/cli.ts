/**
 * @prism-shadow/EverMemoryArchive - Unified TypeScript CLI Entrypoint (`runEmaCli`)
 *
 * Implements the canonical CLI entrypoint for EMA (bound in `ema-specs/specs/main.vil`):
 * - Training & Persona management: `wash`, `train`, `persona`, `eval`
 * - Memory & Dreaming maintenance: `compact`, `dream`
 * - World interaction & platform login: `world ls|get|post|serve`, `qq`, `bilibili`, `run`
 *   (`world ls|get|post` auto-discovers the `UseEmaPlugin`-hosted World Hub inside PenguinHarness
 *    via `resolveWorldHubConnection`, falling back to `config.toml`'s standalone `world.url`)
 * - Sandbox policy & profiling: `sandbox status|check-bin|profile`
 */

import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createMinimalPrototype, parseWatchDuration, assertAgentIdentity, DEFAULT_MINIMAL_SYSTEM_PROMPT } from "./minimal.js";
import { BilibiliLoginManager, publishBilibiliDynamic } from "./worlds/bilibili/index.js";
import {
  loadGalgameDataset,
  loadExternalPersonaSeed,
  EmaPersonaTrainer,
  washDatasetFromConfig,
  trainFromConfig,
  managePersonaFromConfig,
  loadUnifiedTomlConfig,
  runHeldOutImComparison,
} from "./training/index.js";
import {
  EmaMemoryCompactor,
  loadOrCreateCognitiveState,
  readColdArchiveSceneVerbatim,
  resolveEpochChildScenes,
} from "./compaction/index.js";
import { EmaDreamEngine, startParallelRouteSessionConsolidator } from "./dreaming/index.js";
import { parseDueExpression } from "./personal/index.js";
import { loadEmaGlobalConfig, loadEmaAgentConfig, assertSandboxBinaryAllowed } from "./config.js";
import {
  ensureSharedWorldServer,
  resolveEffectiveWorldConfigPath,
  resolveWorldHubConnection,
} from "./world-server.js";
import {
  getEmaSandboxStatus,
  buildLinuxBwrapWhitelistArgs,
  buildWindowsWslBwrapWhitelistArgs,
  buildMacosSeatbeltWhitelistProfile,
} from "./sandbox/index.js";

export function printEmaCliUsage(): void {
  console.log(`EMA Command-Line Interface (RFC-0001 .. RFC-0008)

Unified Single-TOML Persona & Training Commands:
  ema wash --config <persona.toml> [--prompt "<what to wash>"]
    Wash script chapters & autonomy tracks from a single TOML config into a causal dataset

  ema train --config <persona.toml> [--prompt "<training focus>"] [--scenes <n>]
    Execute supervised causal window RSI training from the single TOML config & prompt

  ema persona [show|sync|init] --config <persona.toml> [--prompt "<directive>"]
    Inspect, initialize, or sync a persona's AGENTS.md from the single TOML config

  ema eval --baseline <v1/AGENTS.md> --candidate <v2/AGENTS.md> [--config <persona.toml>] [--judge] [--out-md <report.md>] [--out-json <report.json>]
    Run held-out multi-turn IM A/B evaluation with zero-LLM objective telemetry & blind transcripts

World & Runtime Commands:
  ema world ls [--config <path>] [--url <url>]
    List active worlds (auto-discovers UseEmaPlugin-hosted World Hub, falls back to standalone world.url)

  ema world get <path> [--config <path>] [--url <url>]
    Query resources from the EMA Router (e.g. /world/web/channels/web:chatroom:default/items)

  ema world post <path> [jsonBody] [--channel <id>] [--message <text>] [--voice <text>] [--emotion <auto|happy|calm|sad|surprised|angry>] [--image|--audio|--video|--file <path>] [--reply-to-msg-id <id>] [--message-id <id>] [--proactive] [--config <path>] [--url <url>]
    Dispatch an action or post text, local media (<= 5 MiB), or native TTS voice to an EMA Router endpoint

  ema world defer --channel <id> [--seconds <n>] [--reason <text>] [--cancel] [--list] [--url <url>]
    Schedule (or cancel/list) a non-blocking, interruptible patience timer for a channel

  ema memo [add|ls|done|reopen|archive|update|rm] [options]
    Manage scoped personal todos, memos, and bookmarks via the hosted EMA Hub

  ema world serve [--config <path>]
    Run a standalone Shared World HTTP Server for headless usage without PenguinHarness

  ema qqbot [setup|status|run|send] [options]
    Official QQ Bot headless CLI (WebSocket Gateway / Ed25519 Webhook, via @penguinharness/ema-world-qqbot)

  ema bilibili [login|post-dynamic] [options]
    Interactive QR login or dynamic publishing for Bilibili

  ema run [options]
    Run the Minimal Prototype with PenguinChannelWorld and transactional input batcher

Memory & Maintenance Commands:
  ema compact --route-session <id> [--agent <id>] [--state <path>] [--archive <path>]
  ema dream [--agent <id>] [--route-session <id>] [--watch] [--force-refine]
  ema memory [ls|read <sceneId>|epoch <epochId>] [--persona <id>] [--url <hubUrl>] [--json]
  ema sandbox [status|check-bin|profile] [--agent <id>] [--config <path>]
`);
}

export async function runEmaCli(argv: string[] = process.argv.slice(2)): Promise<void> {
  const args = argv;
  const command = args[0];

  if (!command || command === "--help" || command === "-h" || command === "help") {
    printEmaCliUsage();
    return;
  }

  if (command === "sandbox") {
    const sub = args[1] || "status";
    let configPath: string | undefined;
    let agentId: string | undefined;
    let targetBin: string | undefined;
    let targetPlatform: string | undefined;
    let workspaceRoot = process.cwd();
    let scratchpadDir: string | undefined;
    let distro = "penguin-sandbox";

    for (let i = 2; i < args.length; i++) {
      const a = args[i];
      if (a === "--config" && i + 1 < args.length) {
        configPath = args[++i];
      } else if (a === "--agent" && i + 1 < args.length) {
        agentId = args[++i];
      } else if (a === "--platform" && i + 1 < args.length) {
        targetPlatform = args[++i];
      } else if (a === "--workspace" && i + 1 < args.length) {
        workspaceRoot = args[++i];
      } else if (a === "--scratchpad" && i + 1 < args.length) {
        scratchpadDir = args[++i];
      } else if (a === "--distro" && i + 1 < args.length) {
        distro = args[++i];
      } else if (!a.startsWith("--") && !targetBin) {
        targetBin = a;
      }
    }

    const globalCfg = loadEmaGlobalConfig(configPath);
    const agentCfg = agentId
      ? loadEmaAgentConfig(agentId, { globalConfigPath: configPath })
      : null;

    if (sub === "status") {
      const status = getEmaSandboxStatus({
        configPath,
        agentId,
        platform: targetPlatform as NodeJS.Platform | undefined,
      });
      console.log(JSON.stringify(status, null, 2));
      return;
    } else if (sub === "check-bin") {
      if (!targetBin) {
        console.error("Usage: ema sandbox check-bin <binName> [--agent <id>] [--config <path>]");
        process.exitCode = 1;
        return;
      }
      assertSandboxBinaryAllowed(targetBin, globalCfg, agentCfg);
      console.log(JSON.stringify({ ok: true, bin: targetBin, allowed: true }, null, 2));
      return;
    } else if (sub === "profile") {
      const plat = targetPlatform || process.platform;
      if (plat === "linux") {
        console.log(
          JSON.stringify(
            buildLinuxBwrapWhitelistArgs({
              workspaceRoot,
              scratchpadDir,
              globalCfg,
              agentCfg,
            }),
            null,
            2,
          ),
        );
      } else if (plat === "win32") {
        console.log(
          JSON.stringify(
            buildWindowsWslBwrapWhitelistArgs({
              workspaceRoot,
              scratchpadDir,
              distro,
              globalCfg,
              agentCfg,
            }),
            null,
            2,
          ),
        );
      } else if (plat === "darwin") {
        console.log(
          buildMacosSeatbeltWhitelistProfile({
            workspaceRoot,
            scratchpadDir,
            globalCfg,
            agentCfg,
          }),
        );
      } else {
        throw new Error(`[EMA Sandbox Panic] Unsupported platform '${plat}'`);
      }
      return;
    } else {
      console.error(`Unknown 'sandbox' subcommand: ${sub}. Use 'status', 'check-bin', or 'profile'.`);
      process.exitCode = 1;
      return;
    }
  }

  if (command === "world") {
    const sub = args[1];

    let configPath: string | undefined;
    let agentId: string | undefined;
    let explicitWorldUrl: string | undefined;
    let flagChannel: string | undefined;
    let flagMessage: string | undefined;
    let flagParent: string | undefined;
    let flagSender: string | undefined;
    let flagSenderName: string | undefined;
    let flagBody: string | undefined;
    let flagProactive = false;
    let flagImage: string | undefined;
    let flagAudio: string | undefined;
    let flagVideo: string | undefined;
    let flagFile: string | undefined;
    let flagVoice: string | undefined;
    let flagEmotion: string | undefined;
    let flagMessageId: string | undefined;
    let flagReplyToMsgId: string | undefined;
    let flagSeconds: number | undefined;
    let flagReason: string | undefined;
    let flagCancel = false;
    let flagList = false;
    let flagWorld: string | undefined;
    const positional: string[] = [];

    for (let i = 2; i < args.length; i++) {
      if (args[i] === "--config" && i + 1 < args.length) {
        configPath = args[++i];
      } else if ((args[i] === "--agent" || args[i] === "-a") && i + 1 < args.length) {
        agentId = args[++i];
      } else if ((args[i] === "--url" || args[i] === "--world-url") && i + 1 < args.length) {
        explicitWorldUrl = args[++i].replace(/\/$/, "");
      } else if ((args[i] === "--channel" || args[i] === "--channel-id") && i + 1 < args.length) {
        flagChannel = args[++i];
      } else if ((args[i] === "--message" || args[i] === "--text" || args[i] === "-m") && i + 1 < args.length) {
        flagMessage = args[++i];
      } else if ((args[i] === "--parent" || args[i] === "--reply-to") && i + 1 < args.length) {
        flagParent = args[++i];
      } else if (args[i] === "--sender" && i + 1 < args.length) {
        flagSender = args[++i];
      } else if (args[i] === "--sender-name" && i + 1 < args.length) {
        flagSenderName = args[++i];
      } else if ((args[i] === "--body" || args[i] === "-d") && i + 1 < args.length) {
        flagBody = args[++i];
      } else if (args[i] === "--proactive") {
        flagProactive = true;
      } else if (args[i] === "--image") {
        if (i + 1 >= args.length) throw new Error("[EMA World CLI Panic] --image requires a file path.");
        if (flagImage !== undefined) throw new Error("[EMA World CLI Panic] Duplicate --image flag.");
        flagImage = args[++i];
      } else if (args[i] === "--audio") {
        if (i + 1 >= args.length) throw new Error("[EMA World CLI Panic] --audio requires a .silk file path.");
        if (flagAudio !== undefined) throw new Error("[EMA World CLI Panic] Duplicate --audio flag.");
        flagAudio = args[++i];
      } else if (args[i] === "--video") {
        if (i + 1 >= args.length) throw new Error("[EMA World CLI Panic] --video requires a file path.");
        if (flagVideo !== undefined) throw new Error("[EMA World CLI Panic] Duplicate --video flag.");
        flagVideo = args[++i];
      } else if (args[i] === "--file") {
        if (i + 1 >= args.length) throw new Error("[EMA World CLI Panic] --file requires a file path.");
        if (flagFile !== undefined) throw new Error("[EMA World CLI Panic] Duplicate --file flag.");
        flagFile = args[++i];
      } else if (args[i] === "--voice") {
        if (i + 1 >= args.length) throw new Error("[EMA World CLI Panic] --voice requires spoken text.");
        if (flagVoice !== undefined) throw new Error("[EMA World CLI Panic] Duplicate --voice flag.");
        flagVoice = args[++i];
      } else if (args[i] === "--emotion" || args[i] === "--voice-emotion") {
        if (i + 1 >= args.length) throw new Error("[EMA World CLI Panic] --emotion requires a value.");
        if (flagEmotion !== undefined) throw new Error("[EMA World CLI Panic] Duplicate --emotion flag.");
        flagEmotion = args[++i];
      } else if (args[i] === "--message-id" || args[i] === "--msg-id") {
        if (i + 1 >= args.length) throw new Error("[EMA World CLI Panic] --message-id requires a value.");
        flagMessageId = args[++i];
      } else if (args[i] === "--reply-to-msg-id") {
        if (i + 1 >= args.length) throw new Error("[EMA World CLI Panic] --reply-to-msg-id requires a value.");
        flagReplyToMsgId = args[++i];
      } else if ((args[i] === "--seconds" || args[i] === "-s") && i + 1 < args.length) {
        const parsedSec = Number(args[++i]);
        if (!Number.isFinite(parsedSec) || parsedSec <= 0) {
          throw new Error("[EMA World CLI Panic] --seconds must be a positive number.");
        }
        flagSeconds = parsedSec;
      } else if (args[i] === "--reason" && i + 1 < args.length) {
        flagReason = args[++i];
      } else if (args[i] === "--world" && i + 1 < args.length) {
        flagWorld = args[++i];
      } else if (args[i] === "--cancel") {
        flagCancel = true;
      } else if (args[i] === "--list") {
        flagList = true;
      } else if (args[i] === "--raw") {
        // Handled by printWorldCliJson via args.includes("--raw")
      } else if (args[i].startsWith("--")) {
        throw new Error(`[EMA World CLI Panic] Unknown flag for 'ema world': ${args[i]}`);
      } else {
        positional.push(args[i]);
      }
    }

    if (sub === "serve") {
      const effectiveConfigPath = resolveEffectiveWorldConfigPath({ configPath });
      const hub = await ensureSharedWorldServer({ configPath: effectiveConfigPath });
      console.log(`=== EMA Shared World HTTP Server (Standalone) ===`);
      console.log(`Listening:  ${hub.url}`);
      console.log(`World Data: ${hub.worldDataDir}`);
      console.log(`Web DB:     ${hub.webDbPath}`);
      for (const r of hub.listFormattedRoutes()) {
        console.log(`  - ${r.worldName} ${r.prefix}`);
      }
      const shutdown = () => {
        hub.dispose();
        process.exit(0);
      };
      process.on("SIGINT", shutdown);
      process.on("SIGTERM", shutdown);
      return;
    }

    const conn = await resolveWorldHubConnection({
      configPath,
      agentId,
      explicitUrl: explicitWorldUrl,
    });
    const agentCfg = agentId
      ? loadEmaAgentConfig(agentId, { globalConfigPath: conn.configPath ?? configPath })
      : null;

    const requestWorldOverHttp = async (routePath: string, init: RequestInit = {}): Promise<any> => {
      const normalizedPath = routePath.startsWith("/") ? routePath : `/${routePath}`;
      const base = new URL(`${conn.url}/`);
      const target = new URL(normalizedPath.replace(/^\/+/, ""), base);
      const expectedWorldPrefix = `${base.pathname}world`;
      if (
        target.origin !== base.origin ||
        (target.pathname !== expectedWorldPrefix &&
          !target.pathname.startsWith(`${expectedWorldPrefix}/`))
      ) {
        throw new Error(
          `[EMA World Route Panic] Refusing route outside /world/ boundary: ${routePath}`,
        );
      }
      const headers = new Headers(init.headers);
      if (conn.token && !headers.has("Authorization")) {
        headers.set("Authorization", `Bearer ${conn.token}`);
      }
      let res: Response;
      try {
        res = await fetch(target.toString(), {
          ...init,
          headers,
          redirect: conn.token ? "error" : init.redirect,
        });
      } catch (err: any) {
        throw new Error(
          `[EMA World Panic] Failed to connect to Shared World Hub (${conn.mode}) at ${conn.url}: ${err?.message || err}. Start PenguinHarness with @penguinharness/use-ema or run 'ema world serve'.`,
        );
      }
      if (res.status === 404) {
        const text = await res.text();
        throw new Error(`Route not found: ${normalizedPath}${text ? ` (${text})` : ""}`);
      }
      if (!res.ok) {
        const text = await res.text();
        throw new Error(`Route error (${res.status}): ${text || normalizedPath}`);
      }
      const ct = res.headers.get("content-type") || "";
      if (ct.includes("application/json")) {
        return await res.json();
      }
      return await res.text();
    };

    const formatWorldCliResultCompact = (targetPath: string, result: unknown): unknown => {
      if (!result || typeof result !== "object" || Array.isArray(result)) return result;
      const r = result as Record<string, any>;
      if (/\/channels\/[^/]+\/items(?:\?|$)/i.test(targetPath) && Array.isArray(r.items)) {
        const recent = r.items.slice(-12).map((item: any) => {
          const ts =
            typeof item?.timestamp === "number"
              ? new Date(item.timestamp).toLocaleTimeString("zh-CN", { hour12: false })
              : undefined;
          const sender = item?.sender?.name || item?.author || item?.sender?.id || undefined;
          const content = String(item?.content ?? item?.text ?? item?.name ?? "").slice(0, 240);
          const bvid = item?.metadata?.bvid;
          const url = item?.url || item?.metadata?.url;
          return {
            ...(ts ? { time: ts } : {}),
            ...(sender ? { sender } : {}),
            ...(bvid ? { bvid } : {}),
            ...(url ? { url } : {}),
            content,
            ...(Array.isArray(item?.attachments) && item.attachments.length > 0
              ? { attachmentsCount: item.attachments.length }
              : {}),
          };
        });
        return {
          ...(r.world ? { world: r.world } : {}),
          ...(r.channelId ? { channelId: r.channelId } : {}),
          total: r.items.length,
          showing: recent.length,
          items: recent,
        };
      }
      if (/\/world\/bilibili\/actions\/browse(?:\?|$)/i.test(targetPath) && r.result && typeof r.result === "object") {
        const br = r.result as Record<string, any>;
        return {
          success: Boolean(r.success),
          authenticated: Boolean(br.authenticated),
          source: br.source,
          ...(br.keyword ? { keyword: br.keyword } : {}),
          items: Array.isArray(br.items)
            ? br.items.map((it: any) => ({
                bvid: it.bvid,
                title: it.title,
                author: it.author,
                ...(it.stats ? { stats: it.stats } : {}),
              }))
            : [],
        };
      }
      if (/\/world\/bilibili\/actions\/(?:inspect|watch|listen)(?:\?|$)/i.test(targetPath) && r.result && typeof r.result === "object") {
        const sr = r.result as Record<string, any>;
        const meta = sr.metadata && typeof sr.metadata === "object" ? sr.metadata : null;
        return {
          success: Boolean(r.success),
          action: r.action,
          modality: sr.modality,
          bvid: sr.bvid,
          ...(sr.cached ? { cached: true } : {}),
          ...(sr.model ? { model: sr.model } : {}),
          ...(sr.audioSeconds ? { audioSeconds: sr.audioSeconds } : {}),
          ...(sr.frameCount ? { frameCount: sr.frameCount } : {}),
          ...(typeof sr.costUsd === "number" ? { costUsd: sr.costUsd } : {}),
          ...(meta
            ? {
                title: meta.title,
                author: meta.author,
                durationSec: meta.durationSec,
                ...(meta.desc ? { desc: String(meta.desc).slice(0, 200) } : {}),
                ...(Array.isArray(meta.tags) && meta.tags.length > 0 ? { tags: meta.tags.slice(0, 6) } : {}),
                ...(Array.isArray(meta.topComments) && meta.topComments.length > 0
                  ? { topComments: meta.topComments.slice(0, 4) }
                  : {}),
              }
            : {}),
          ...(sr.observation ? { observation: sr.observation } : {}),
          ...(sr.honestyHint ? { honestyHint: sr.honestyHint } : {}),
          ...(sr.approvalRequestId ? { approvalRequestId: sr.approvalRequestId } : {}),
          ...(sr.budgetDecision ? { budgetReason: sr.budgetDecision.reason } : {}),
        };
      }
      if (/\/actions\/message\.post(?:\?|$)/i.test(targetPath)) {
        const out: Record<string, unknown> = {
          ok: r.ok ?? r.success ?? true,
          ...(r.mode ? { mode: r.mode } : {}),
          ...(r.result?.id ? { messageId: r.result.id } : r.messageId ? { messageId: r.messageId } : {}),
          ...(r.error ? { error: r.error } : {}),
        };
        if (Array.isArray(r.pendingInbound) && r.pendingInbound.length > 0) {
          out.pendingInbound = r.pendingInbound;
        }
        return out;
      }
      return result;
    };

    const printWorldCliJson = (targetPath: string, result: unknown) => {
      const rawFlag = args.includes("--raw");
      const payload = rawFlag ? result : formatWorldCliResultCompact(targetPath, result);
      console.log(rawFlag ? JSON.stringify(payload, null, 2) : JSON.stringify(payload));
    };

    if (sub === "ls") {
      const data = await requestWorldOverHttp("/world/routes");
      if (!data || !Array.isArray(data.routes)) {
        throw new Error(`[EMA World Panic] Invalid response from /world/routes`);
      }
      for (const r of data.routes) {
        console.log(`${r.worldName} ${r.prefix}`);
      }
      return;
    }

    if (sub === "get") {
      const targetPath = positional[0];
      if (!targetPath) {
        throw new Error(
          "Missing path argument for 'world get'. Example: ema world get /world/web/channels/web:chatroom:default/items",
        );
      }
      const result = await requestWorldOverHttp(targetPath, { method: "GET" });
      printWorldCliJson(targetPath, result);
      return;
    }

    if (sub === "post") {
      const targetPath = positional[0];
      if (!targetPath) {
        throw new Error(
          "Missing path argument for 'world post'. Example: ema world post /world/web/actions/message.post '{\"channelId\":\"web:chatroom:default\",\"message\":\"Hello\"}'",
        );
      }
      let payloadObj: Record<string, unknown> = {};
      const rawJsonArg = flagBody !== undefined ? flagBody : positional[1];
      if (rawJsonArg !== undefined) {
        payloadObj = JSON.parse(rawJsonArg);
      }
      if (flagChannel !== undefined) payloadObj.channelId = flagChannel;
      if (flagMessage !== undefined) payloadObj.message = flagMessage;
      if (flagParent !== undefined) payloadObj.parentItemId = flagParent;
      if (flagProactive) payloadObj.proactive = true;
      if (flagMessageId !== undefined) payloadObj.messageId = flagMessageId;
      if (flagReplyToMsgId !== undefined) payloadObj.replyToMsgId = flagReplyToMsgId;

      const mediaSpecs: Array<{ kind: "image" | "audio" | "video" | "file"; filePath: string }> = [];
      if (flagImage !== undefined) mediaSpecs.push({ kind: "image", filePath: flagImage });
      if (flagAudio !== undefined) mediaSpecs.push({ kind: "audio", filePath: flagAudio });
      if (flagVideo !== undefined) mediaSpecs.push({ kind: "video", filePath: flagVideo });
      if (flagFile !== undefined) mediaSpecs.push({ kind: "file", filePath: flagFile });

      // Validate merged flags + JSON body BEFORE opening any local file!
      const hasJsonAttachment = payloadObj.attachment !== undefined;
      const hasJsonVoice =
        typeof payloadObj.voiceText === "string" && payloadObj.voiceText.trim().length > 0;
      const totalMediaAndVoice =
        mediaSpecs.length +
        (flagVoice !== undefined ? 1 : 0) +
        (hasJsonAttachment ? 1 : 0) +
        (hasJsonVoice ? 1 : 0);
      if (totalMediaAndVoice > 1) {
        throw new Error(
          "[EMA World CLI Panic] Specify at most one media attachment or voice payload per post (cannot combine flags with JSON attachment/voiceText).",
        );
      }
      const effectiveVoiceText =
        flagVoice !== undefined
          ? flagVoice.trim()
          : hasJsonVoice
            ? String(payloadObj.voiceText).trim()
            : "";
      if (flagEmotion !== undefined && !effectiveVoiceText) {
        throw new Error("[EMA World CLI Panic] --emotion requires --voice (or JSON voiceText).");
      }
      const hasTextMessage =
        (typeof payloadObj.message === "string" && payloadObj.message.trim().length > 0) ||
        (typeof payloadObj.content === "string" && payloadObj.content.trim().length > 0);
      if ((effectiveVoiceText || flagAudio !== undefined) && hasTextMessage) {
        throw new Error(
          "[EMA World CLI Panic] QQ voice/audio bubbles cannot carry text content simultaneously; send text in a separate post.",
        );
      }

      if (mediaSpecs.length === 1) {
        const spec = mediaSpecs[0];
        const resolvedMediaPath = path.resolve(spec.filePath);
        const ext = path.extname(resolvedMediaPath).toLowerCase();
        if (spec.kind === "audio" && ext !== ".silk" && ext !== ".slk") {
          throw new Error(
            `[EMA World CLI Panic] --audio only supports verified Tencent .silk/.slk files (got '${ext || "none"}'). Use --voice "<text>" for TTS voice bubbles.`,
          );
        }
        const MAX_MEDIA_BYTES = 5 * 1024 * 1024;
        const openFlags =
          fs.constants.O_RDONLY |
          ((fs.constants as Record<string, number>).O_NOFOLLOW ?? 0) |
          ((fs.constants as Record<string, number>).O_NONBLOCK ?? 0);
        let fd: number | null = null;
        let buf: Buffer;
        try {
          fd = fs.openSync(resolvedMediaPath, openFlags);
          const stat = fs.fstatSync(fd);
          if (!stat.isFile()) {
            throw new Error(
              `[EMA World CLI Panic] Media path is not a regular file: ${resolvedMediaPath}`,
            );
          }
          const chunks: Buffer[] = [];
          let totalRead = 0;
          const chunk = Buffer.alloc(64 * 1024);
          while (true) {
            const bytesRead = fs.readSync(fd, chunk, 0, chunk.length, null);
            if (bytesRead === 0) break;
            totalRead += bytesRead;
            if (totalRead > MAX_MEDIA_BYTES) {
              throw new Error(
                `[EMA World CLI Panic] Media file exceeds QQ Bot 5 MiB limit (> ${MAX_MEDIA_BYTES} bytes).`,
              );
            }
            chunks.push(Buffer.from(chunk.subarray(0, bytesRead)));
          }
          if (totalRead === 0) {
            throw new Error(
              `[EMA World CLI Panic] Media file is empty: ${resolvedMediaPath}`,
            );
          }
          buf = Buffer.concat(chunks, totalRead);
        } catch (err: any) {
          if (err instanceof Error && err.message.startsWith("[EMA World CLI Panic]")) {
            throw err;
          }
          if (err?.code === "ELOOP") {
            throw new Error(
              `[EMA World CLI Panic] Refusing symlink media path: ${resolvedMediaPath}`,
            );
          }
          throw new Error(
            `[EMA World CLI Panic] Failed to read media file '${resolvedMediaPath}': ${err?.code || err?.message || err}`,
          );
        } finally {
          if (fd !== null) {
            try {
              fs.closeSync(fd);
            } catch {
              // Ignore close error
            }
          }
        }
        const mimeByExt: Record<string, string> = {
          ".png": "image/png",
          ".jpg": "image/jpeg",
          ".jpeg": "image/jpeg",
          ".gif": "image/gif",
          ".webp": "image/webp",
          ".silk": "audio/silk",
          ".slk": "audio/silk",
          ".mp4": "video/mp4",
          ".pdf": "application/pdf",
          ".txt": "text/plain",
        };
        payloadObj.attachment = {
          kind: spec.kind,
          fileName: path.basename(resolvedMediaPath),
          mimeType: mimeByExt[ext] ?? "application/octet-stream",
          size: buf.byteLength,
          fileDataBase64: buf.toString("base64"),
        };
      }
      if (flagVoice !== undefined) {
        payloadObj.voiceText = flagVoice;
      }
      if (flagEmotion !== undefined) {
        payloadObj.voiceEmotion = flagEmotion;
      }
      if (flagSender !== undefined) {
        payloadObj.sender = flagSender;
        payloadObj.actorId = `actor:${flagSender.replace(/^actor:/, "")}`;
      }
      if (flagSenderName !== undefined) {
        payloadObj.senderName = flagSenderName;
        payloadObj.actorName = flagSenderName;
      }
      if (agentCfg) {
        if (!payloadObj.sender) payloadObj.sender = agentCfg.agent.id;
        if (!payloadObj.senderName) payloadObj.senderName = agentCfg.agent.name;
        if (!payloadObj.actorId) payloadObj.actorId = `actor:${agentCfg.agent.id}`;
        if (!payloadObj.actorName) payloadObj.actorName = agentCfg.agent.name;
        if (!payloadObj.channelId && agentCfg.world.web.channelId) {
          payloadObj.channelId = agentCfg.world.web.channelId;
        }
      }

      const result = await requestWorldOverHttp(targetPath, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payloadObj),
      });

      // Best-effort factual check: clear any pending defer on this channel and surface any
      // newly arrived unread messages that came in while the Agent was composing this reply.
      const postedChannelId =
        typeof payloadObj.channelId === "string" ? payloadObj.channelId.trim() : "";
      if (postedChannelId && result && typeof result === "object") {
        try {
          const pendingRes = await requestWorldOverHttp(
            `/world/pending?channel=${encodeURIComponent(postedChannelId)}&clearDefer=1`,
            { method: "GET" },
          );
          if (
            pendingRes &&
            Array.isArray(pendingRes.pendingInbound) &&
            pendingRes.pendingInbound.length > 0
          ) {
            (result as Record<string, unknown>).pendingInbound = pendingRes.pendingInbound;
          }
        } catch {
          // Older hubs without /world/pending simply skip this optional enrichment
        }
      }

      printWorldCliJson(targetPath, result);
      return;
    }

    if (sub === "defer") {
      if (flagList || (!flagChannel && !positional[0] && !flagCancel)) {
        const result = await requestWorldOverHttp("/world/defer", { method: "GET" });
        console.log(JSON.stringify(result, null, 2));
        return;
      }
      const channelId = (flagChannel || positional[0] || "").trim();
      if (!channelId) {
        throw new Error(
          "Missing --channel for 'ema world defer'. Example: ema world defer --channel \"qqbot:c2c:...\" --seconds 6 --reason \"等待对方补完文字\"",
        );
      }
      const payloadObj: Record<string, unknown> = {
        channelId,
        ...(flagWorld ? { world: flagWorld } : {}),
        ...(flagSeconds !== undefined ? { seconds: flagSeconds } : {}),
        ...(flagReason ? { reason: flagReason } : {}),
        ...(flagCancel ? { cancel: true } : {}),
      };
      const result = await requestWorldOverHttp("/world/defer", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payloadObj),
      });
      console.log(JSON.stringify(result, null, 2));
      return;
    }

    printEmaCliUsage();
    process.exitCode = 1;
    return;
  }

  if (command === "memory") {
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
          if (fs.existsSync(path.join(pDir, "cold-archive.sqlite")) || fs.existsSync(path.join(pDir, "cognitive-state.json"))) {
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
        const base = new URL(`${conn.url}/`);
        const target = new URL(routePath.replace(/^\/+/, ""), base);
        const expectedWorldPrefix = `${base.pathname}world`;
        if (
          target.origin !== base.origin ||
          (target.pathname !== expectedWorldPrefix &&
            !target.pathname.startsWith(`${expectedWorldPrefix}/`))
        ) {
          throw new Error(`[EMA Memory Route Panic] Refusing route outside /world/ boundary: ${routePath}`);
        }
        const headers: Record<string, string> = {};
        if (conn.token) headers.Authorization = `Bearer ${conn.token}`;
        const res = await fetch(target.toString(), {
          method: "GET",
          headers,
          signal: AbortSignal.timeout(5000),
        });
        if (!res.ok) return null;
        return await res.json();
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
            console.log(`[L1 ${ep.epochId}] ${ep.title} (${ep.timeSpan}) -> scenes: ${(ep.sourceSceneIds || []).join(", ")}`);
          }
          for (const sc of hubData.scenes || []) {
            console.log(`[L0 ${sc.sceneId}] ${sc.title} (${sc.setting})`);
          }
        }
        return;
      }
      const localDir = resolveLocalPersonaDir();
      if (!localDir) {
        throw new Error("[EMA Memory CLI] Unable to locate World Hub or local persona directory. Pass --persona <id> or --url <hubUrl>.");
      }
      const statePath = path.join(localDir, "cognitive-state.json");
      const state = fs.existsSync(statePath) ? JSON.parse(fs.readFileSync(statePath, "utf8")) : { memoryIndex: [], l1MemoryIndex: [] };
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
          console.log(`[L1 ${ep.epochId}] ${ep.title} (${ep.timeSpan}) -> scenes: ${(ep.sourceSceneIds || []).join(", ")}`);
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
        throw new Error("[EMA Memory CLI] Usage: ema memory read <sceneId> [--persona <id>] [--url <hubUrl>]");
      }
      const sep = personaQuery ? "&" : "?";
      const hubData = await tryHubGet(`/world/memory/scene${personaQuery}${sep}sceneId=${encodeURIComponent(sceneId)}`);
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
        throw new Error("[EMA Memory CLI] Usage: ema memory epoch <epochId> [--persona <id>] [--url <hubUrl>]");
      }
      const sep = personaQuery ? "&" : "?";
      const hubData = await tryHubGet(`/world/memory/epoch${personaQuery}${sep}epochId=${encodeURIComponent(epochId)}`);
      let resolved = hubData?.epoch ? { epoch: hubData.epoch, childScenes: hubData.childScenes || [] } : null;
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
        console.log(`=== L1 Epoch: ${resolved.epoch.epochId} | ${resolved.epoch.title} (${resolved.epoch.timeSpan}) ===`);
        console.log(`Summary: ${resolved.epoch.summary}`);
        for (const sc of resolved.childScenes) {
          console.log(`- [${sc.sceneId} | ${sc.title} (${sc.setting})]: ${sc.summary}`);
        }
      }
      return;
    }

    throw new Error(`[EMA Memory CLI] Unknown subcommand "${sub}". Use: ls | read <sceneId> | epoch <epochId>.`);
  }

  if (command === "memo") {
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
      else if ((a === "--q" || a === "--query" || a === "-q") && i + 1 < args.length) flagQuery = args[++i];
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

    const requestMemoHub = async (routePath: string, init: RequestInit = {}): Promise<any> => {
      const normalizedPath = routePath.startsWith("/") ? routePath : `/${routePath}`;
      const base = new URL(`${conn.url}/`);
      const target = new URL(normalizedPath.replace(/^\/+/, ""), base);
      const expectedWorldPrefix = `${base.pathname}world`;
      if (
        target.origin !== base.origin ||
        (target.pathname !== expectedWorldPrefix &&
          !target.pathname.startsWith(`${expectedWorldPrefix}/`))
      ) {
        throw new Error(`[EMA Memo Route Panic] Refusing route outside /world/ boundary: ${routePath}`);
      }
      const headers = new Headers(init.headers);
      if (conn.token && !headers.has("Authorization")) {
        headers.set("Authorization", `Bearer ${conn.token}`);
      }
      const res = await fetch(target.toString(), {
        ...init,
        headers,
        redirect: conn.token ? "error" : init.redirect,
      });
      if (!res.ok) {
        const errText = await res.text().catch(() => "");
        throw new Error(`Memo route error (${res.status}): ${errText || normalizedPath}`);
      }
      return await res.json();
    };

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
      const result = await requestMemoHub(`/world/personal/memos?${qs.toString()}`, { method: "GET" });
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

    if (sub === "done" || sub === "reopen" || sub === "archive" || sub === "rm" || sub === "delete" || sub === "update") {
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
      const result = await requestMemoHub(`/world/personal/memos/${encodeURIComponent(id)}/action`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      console.log(JSON.stringify(result, null, 2));
      return;
    }

    throw new Error(
      `Unknown 'memo' subcommand: '${sub}'. Use add, ls, done, reopen, archive, update, or rm.`,
    );
  }

  if (command === "qqbot" || command === "qq") {
    const sub = args[1];
    const rest = args.slice(2);
    let qqbotMod: { runQQBotCli?: (sub?: string, argv?: string[]) => Promise<void> } | null = null;
    try {
      const pkgName = "@penguinharness/ema-world-qqbot";
      qqbotMod = await import(pkgName);
    } catch {
      try {
        const siblingEntry = new URL("../../ema-world-qqbot/dist/index.js", import.meta.url).href;
        qqbotMod = await import(siblingEntry);
      } catch {
        qqbotMod = null;
      }
    }
    if (!qqbotMod?.runQQBotCli) {
      throw new Error(
        "Official QQ Bot plugin (@penguinharness/ema-world-qqbot) is not installed. Install it via `penguin plugin install` or run `ema-qqbot`.",
      );
    }
    await qqbotMod.runQQBotCli(sub, rest);
    return;
  }

  if (command === "bilibili") {
    const sub = args[1];
    if (sub === "login") {
      let qrPath = path.resolve(process.cwd(), ".bilibili-login-qrcode.png");
      let cookiePath = path.resolve(process.cwd(), "bilibili-cookies.json");
      let storageStatePath = path.resolve(process.cwd(), "bilibili-storage-state.json");
      let profileDir = path.resolve(process.cwd(), ".bilibili-profile");
      for (let i = 2; i < args.length; i++) {
        if (args[i] === "--qr-path") qrPath = path.resolve(args[++i]);
        else if (args[i] === "--cookie-path") cookiePath = path.resolve(args[++i]);
        else if (args[i] === "--state-path") storageStatePath = path.resolve(args[++i]);
        else if (args[i] === "--profile") profileDir = path.resolve(args[++i]);
      }
      const mgr = new BilibiliLoginManager({
        outputQrPath: qrPath,
        cookieSavePath: cookiePath,
        storageStatePath,
        userDataDir: profileDir,
      });
      const result = await mgr.login();
      if (result.success) {
        console.log(`\nLogin successful! Welcome, ${result.uname} (UID: ${result.uid})`);
        console.log(`Session saved to: ${storageStatePath}`);
        console.log(`Cookies saved to: ${cookiePath}`);
      } else {
        console.error(`\nLogin failed: ${result.message}`);
        process.exitCode = 1;
      }
      return;
    }

    if (sub === "post-dynamic" || sub === "publish-dynamic") {
      let text = args[2];
      let storageStatePath = "bilibili-storage-state.json";
      let profileDir = ".bilibili-profile";
      for (let i = 2; i < args.length; i++) {
        if (args[i] === "--text") text = args[++i];
        else if (args[i] === "--state-path") storageStatePath = args[++i];
        else if (args[i] === "--profile") profileDir = args[++i];
      }
      if (!text) {
        console.error("Error: Missing text for dynamic post. Example: ema bilibili post-dynamic 'Hello from Ema'");
        process.exitCode = 1;
        return;
      }
      console.log(`Publishing Bilibili dynamic via Playwright browser automation...`);
      const res = await publishBilibiliDynamic(text, {
        userDataDir: profileDir,
        storageStatePath,
      });
      if (res.success) {
        console.log(`\nDynamic published successfully!`);
        if (res.dynamicId) console.log(`Dynamic ID:  ${res.dynamicId}`);
        if (res.url) console.log(`Dynamic URL: ${res.url}`);
      } else {
        console.error(`\nFailed to publish dynamic: ${res.message}`);
        process.exitCode = 1;
      }
      return;
    }

    printEmaCliUsage();
    process.exitCode = 1;
    return;
  }

  if (command === "run") {
    let channel = "ch_ema_minimal_test";
    let session = "session-2026-11-05-10-19-24-d6815237";
    let watch = false;
    let watchFor = "12h";
    let pollInterval = 5000;
    let stateFile = "/tmp/ema-minimal-workspace/seen-messages.json";

    for (let i = 1; i < args.length; i++) {
      const arg = args[i];
      if (arg === "--channel") channel = args[++i];
      else if (arg === "--session") session = args[++i];
      else if (arg === "--watch") watch = true;
      else if (arg === "--watch-for") watchFor = args[++i];
      else if (arg === "--poll-interval") pollInterval = parseInt(args[++i], 10);
      else if (arg === "--state-file") stateFile = args[++i];
    }

    const agentId = assertAgentIdentity(process.env);
    const durationMs = parseWatchDuration(watchFor);
    const endTime = Date.now() + durationMs;

    console.log("=== Minimal EMA Prototype Runner (RFC-0001) ===");
    console.log(`World:           PenguinChannelWorld (/world/channel)`);
    console.log(`Target Part:     ${channel}`);
    console.log(`Persistent Sess: ${session}`);
    console.log(`Operating Agent: ${agentId}`);
    console.log(`Watch Mode:      ${watch}`);
    console.log(`Watch Duration:  ${watchFor} (until ${new Date(endTime).toISOString()})`);
    console.log(`Poll Interval:   ${pollInterval} ms`);
    console.log(`State File:      ${stateFile}`);
    console.log("-----------------------------------------------");

    const proto = createMinimalPrototype({
      channels: [channel],
      pollInterval,
      stateFile,
      systemPrompt: DEFAULT_MINIMAL_SYSTEM_PROMPT,
      batcherOptions: { debounceMs: 400, maxWaitMs: 1500 },
      actor: {
        id: "actor-ema-minimal",
        name: "Ema Minimal",
        session,
        agentId,
      },
      llmInvoker: async (xmlPayload) => {
        console.log(`\n[Input Pusher -> session ${session}]:\n${xmlPayload}`);

        const stdout = execFileSync(
          "penguin",
          ["run", "--session", session, "-m", xmlPayload, "--approve", "deny-all"],
          { encoding: "utf8", env: process.env },
        );

        return stdout.trim();
      },
    });

    if (!watch) {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      proto.dispose();
      return;
    }

    const shutdown = () => {
      console.log("\n[Runner] Shutting down Minimal Prototype...");
      proto.dispose();
      process.exit(0);
    };

    process.on("SIGINT", shutdown);
    process.on("SIGTERM", shutdown);

    const waitInterval = setInterval(() => {
      if (Date.now() >= endTime) {
        clearInterval(waitInterval);
        console.log(`\n[Runner] Watch duration (${watchFor}) completed. Exiting.`);
        proto.dispose();
        process.exit(0);
      }
    }, 10000);
    return;
  }

  if (command === "wash" || command === "dataset") {
    let configPath = "";
    let promptText = "";
    let outPath = "";
    const positional: string[] = [];

    for (let i = 1; i < args.length; i++) {
      if ((args[i] === "--config" || args[i] === "-c") && i + 1 < args.length) {
        configPath = args[++i];
      } else if ((args[i] === "--prompt" || args[i] === "-p") && i + 1 < args.length) {
        promptText = args[++i];
      } else if (args[i] === "--out" && i + 1 < args.length) {
        outPath = args[++i];
      } else if (!args[i].startsWith("-")) {
        positional.push(args[i]);
      }
    }

    if (!configPath && positional.length > 0) configPath = positional[0];
    if (!promptText && positional.length > 1) promptText = positional.slice(1).join(" ");

    if (!configPath) {
      console.error(
        'Error: Missing --config <persona.toml>. Example: ema wash --config personas/sakana-kawaii/persona.toml --prompt "清洗日常与自主意识剧本"',
      );
      process.exitCode = 1;
      return;
    }

    const res = washDatasetFromConfig({
      configPath,
      prompt: promptText,
      outPath: outPath || undefined,
    });

    console.log(`=== EMA Dataset Washer (Single-TOML) ===`);
    console.log(`Config File:       ${res.configFile}`);
    console.log(`Persona ID:        ${res.personaId} (${res.targetCharacter} <-> ${res.protagonistCharacter})`);
    console.log(`Wash Prompt:       ${res.washPrompt || "(default causal alignment & golden exemplars)"}`);
    console.log(`Washed Scenes:     ${res.totalScenes}`);
    console.log(`Washed Turns:      ${res.totalTurns} (explicit <OS>: ${res.turnsWithExplicitOS})`);
    console.log(`Golden Exemplars:  ${res.goldenExemplarCount}`);
    console.log(`Washed Output:     ${res.washedDatasetPath}`);
    return;
  }

  if (command === "persona") {
    let configPath = "";
    let action: "show" | "sync" | "init" | undefined;
    let promptText = "";
    let appDataDir: string | undefined;
    const positional: string[] = [];

    for (let i = 1; i < args.length; i++) {
      if ((args[i] === "--config" || args[i] === "-c") && i + 1 < args.length) {
        configPath = args[++i];
      } else if ((args[i] === "--prompt" || args[i] === "-p") && i + 1 < args.length) {
        promptText = args[++i];
      } else if (args[i] === "--app-data-dir" && i + 1 < args.length) {
        appDataDir = args[++i];
      } else if (!args[i].startsWith("-")) {
        positional.push(args[i]);
      }
    }

    if (
      positional.length > 0 &&
      (positional[0] === "show" || positional[0] === "sync" || positional[0] === "init")
    ) {
      action = positional.shift() as "show" | "sync" | "init";
    }
    if (!configPath && positional.length > 0) configPath = positional.shift()!;
    if (!promptText && positional.length > 0) promptText = positional.join(" ");

    if (!configPath) {
      console.error(
        "Error: Missing --config <persona.toml>. Example: ema persona --config personas/sakana-kawaii/persona.toml",
      );
      process.exitCode = 1;
      return;
    }

    const res = managePersonaFromConfig({
      configPath,
      action,
      prompt: promptText || undefined,
      appDataDir,
    });

    console.log(`=== EMA Persona Manager (${res.action.toUpperCase()}) ===`);
    console.log(`Config File:       ${res.configFile}`);
    console.log(`Persona ID:        ${res.personaId} (Agent: ${res.agentId})`);
    console.log(`Display Name:      ${res.displayName}`);
    console.log(`Traits / Rules:    ${res.traitCount} traits, ${res.invariantCount} hard invariants`);
    console.log(`Script Chapters:   ${res.chaptersCount} daily + ${res.autonomyChaptersCount} autonomy`);
    console.log(
      `Checkpoint:        ${res.checkpointExists ? `Yes (${res.checkpointVersion || "P_0_0"})` : "Not trained yet"}`,
    );
    console.log(`AGENTS.md Path:    ${res.agentsMdPath}`);
    if (res.syncedAgentPath) {
      console.log(`Synced Agent:      ${res.syncedAgentPath}`);
    }
    return;
  }

  if (command === "train") {
    let configPath = "";
    let promptText = "";
    let scriptPath = "";
    let seedPath = "";
    let outPath = "./ema-persona-checkpoint.json";
    let agentId = "";
    let targetCharacter = "";
    let protagonistCharacter = "";
    let maxScenes: number | undefined;
    let studentModelId = "gemini-3.8-flash";
    let teacherModelId = "gemini-3.8-flash";
    let thinkingLevel: "low" | "medium" | "high" = "medium";
    let noSync = false;
    let appDataDir: string | undefined;
    const positional: string[] = [];

    for (let i = 1; i < args.length; i++) {
      if ((args[i] === "--config" || args[i] === "-c") && i + 1 < args.length)
        configPath = args[++i];
      else if ((args[i] === "--prompt" || args[i] === "-p") && i + 1 < args.length)
        promptText = args[++i];
      else if (args[i] === "--script" && i + 1 < args.length) scriptPath = args[++i];
      else if (args[i] === "--seed" && i + 1 < args.length) seedPath = args[++i];
      else if (args[i] === "--out" && i + 1 < args.length) outPath = args[++i];
      else if (args[i] === "--agent-id" && i + 1 < args.length) agentId = args[++i];
      else if (args[i] === "--target" && i + 1 < args.length) targetCharacter = args[++i];
      else if (args[i] === "--protagonist" && i + 1 < args.length) protagonistCharacter = args[++i];
      else if (args[i] === "--scenes" && i + 1 < args.length) maxScenes = Number(args[++i]);
      else if (args[i] === "--student-model" && i + 1 < args.length) studentModelId = args[++i];
      else if (args[i] === "--teacher-model" && i + 1 < args.length) teacherModelId = args[++i];
      else if (args[i] === "--thinking" && i + 1 < args.length)
        thinkingLevel = args[++i] as "low" | "medium" | "high";
      else if (args[i] === "--no-sync") noSync = true;
      else if (args[i] === "--app-data-dir" && i + 1 < args.length) appDataDir = args[++i];
      else if (!args[i].startsWith("-")) positional.push(args[i]);
    }

    if (!configPath && !scriptPath && positional.length > 0) {
      configPath = positional[0];
    }
    if (!promptText && positional.length > 1) {
      promptText = positional.slice(1).join(" ");
    }

    if (configPath) {
      console.log(`=== EMA Persona Trainer (Single-TOML) ===`);
      console.log(`Config File: ${path.resolve(configPath)}`);
      if (promptText) {
        console.log(`Prompt:      ${promptText}`);
      }
      const res = await trainFromConfig({
        configPath,
        prompt: promptText || undefined,
        maxScenes,
        syncAgent: noSync ? false : undefined,
        appDataDir,
        onSceneProgress: (r, idx, total) => {
          console.log(
            `[Train ${idx}/${total}] ${r.sceneId} (${r.title}) | ${r.initialMeanScore} -> ${r.finalMeanScore} | P=${r.personalityMutatedTo || r.personalityVersionUsed} | cost=$${r.metrics.costUsd}`,
          );
        },
      });
      console.log(`-----------------------------------------`);
      console.log(
        `Completed ${res.trainedSceneCount} scene(s) | Mean Score: ${res.initialMeanScore} -> ${res.finalMeanScore} | Final P: ${res.finalPersonalityVersion}`,
      );
      console.log(
        `Memory Policy: retained ${res.retainedMemoryCount} peer scene(s), pruned ${res.prunedMemoryCount} rehearsal scene(s)`,
      );
      console.log(`Checkpoint:    ${res.checkpointPath}`);
      console.log(`AGENTS.md:     ${res.agentsMdPath}`);
      if (res.syncedAgentPath) {
        console.log(`Synced Agent:  ${res.syncedAgentPath}`);
      }
      return;
    }

    if (!scriptPath) {
      console.error(
        'Error: --config <persona.toml> is required for `ema train`. Example: ema train --config personas/sakana-kawaii/persona.toml --prompt "强化类人口语自然度"',
      );
      process.exitCode = 1;
      return;
    }

    const effectiveMaxScenes = maxScenes ?? 10;

    const seed = seedPath ? loadExternalPersonaSeed(seedPath) : null;
    const ds = loadGalgameDataset(scriptPath, {
      targetCharacter: targetCharacter || seed?.targetCharacter,
      protagonistCharacter: protagonistCharacter || seed?.protagonistCharacter,
      speakerAliases: seed?.speakerAliases,
      sceneSpeakerOverrides: seed?.sceneSpeakerOverrides,
    });

    const selected = ds.scenes.slice(0, effectiveMaxScenes);
    const trainer = new EmaPersonaTrainer(
      {
        targetCharacter: ds.targetCharacter,
        protagonistCharacter: ds.protagonistCharacter,
        companionAgentId: agentId || "ema_minimal",
        studentModel: { provider: "penguin-go", modelId: studentModelId, thinkingLevel },
        teacherModel: { provider: "penguin-go", modelId: teacherModelId, thinkingLevel: "medium" },
        rsiScoreThreshold: 85,
        maxWindowAttempts: 2,
        studentBatchSize: 12,
        enableReflectionCheck: true,
        syncAgentOnDisk: Boolean(agentId),
      },
      {
        initialPersonality: seed?.personality,
      },
    );

    if (!seed?.personality && selected.length > 0) {
      console.log(`[Warmup] Distilling initial P_0_0 for ${ds.targetCharacter}...`);
      await trainer.distillInitialPersonalityFromWarmup(selected.slice(0, 3));
    }

    const counter = { count: 0 };
    const results = [];
    for (const s of selected) {
      const r = await trainer.trainSceneWindow(s, counter);
      results.push(r);
      console.log(
        `[Train] ${s.sceneId} (${s.title}) | ${r.initialMeanScore} -> ${r.finalMeanScore} | P=${trainer.personality.version} | cost=$${r.metrics.costUsd}`,
      );
    }

    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(
      outPath,
      JSON.stringify(
        {
          personality: trainer.personality,
          memoryIndex: trainer.memoryIndex,
          results,
        },
        null,
        2,
      ),
      "utf8",
    );
    console.log(`Saved checkpoint to ${outPath}`);
    return;
  }

  if (command === "eval") {
    let configPath = "";
    let baselinePath = "";
    let candidatePath = "";
    let baselineLabel = "baseline (v1)";
    let candidateLabel = "candidate (v2)";
    let modelId = "";
    let provider = "";
    let thinkingLevel = "";
    let workerAgentId = "";
    let outMd = "";
    let outJson = "";
    let runPairwiseJudge = false;

    for (let i = 1; i < args.length; i++) {
      if ((args[i] === "--config" || args[i] === "-c") && i + 1 < args.length)
        configPath = args[++i];
      else if (args[i] === "--baseline" && i + 1 < args.length) baselinePath = args[++i];
      else if (args[i] === "--candidate" && i + 1 < args.length) candidatePath = args[++i];
      else if (args[i] === "--baseline-label" && i + 1 < args.length) baselineLabel = args[++i];
      else if (args[i] === "--candidate-label" && i + 1 < args.length) candidateLabel = args[++i];
      else if (args[i] === "--model" && i + 1 < args.length) modelId = args[++i];
      else if (args[i] === "--provider" && i + 1 < args.length) provider = args[++i];
      else if (args[i] === "--thinking" && i + 1 < args.length) thinkingLevel = args[++i];
      else if (args[i] === "--worker-agent" && i + 1 < args.length) workerAgentId = args[++i];
      else if (args[i] === "--out-md" && i + 1 < args.length) outMd = args[++i];
      else if (args[i] === "--out-json" && i + 1 < args.length) outJson = args[++i];
      else if (args[i] === "--judge") runPairwiseJudge = true;
    }

    const cfg = configPath ? loadUnifiedTomlConfig(configPath) : null;
    if (!candidatePath && cfg) {
      candidatePath = cfg.agentsMdPath;
    }
    if (!baselinePath || !candidatePath) {
      console.error(
        "Error: --baseline <v1/AGENTS.md> and --candidate <v2/AGENTS.md> (or --config <persona.toml>) are required.",
      );
      process.exitCode = 1;
      return;
    }

    const resolvedProvider = provider || cfg?.training.provider || "penguin-go";
    const resolvedModelId = modelId || cfg?.training.studentModel || "gemini-4-hydrogen";
    const resolvedThinking =
      (thinkingLevel || cfg?.training.studentThinkingLevel || "medium") as "low" | "medium" | "high";
    const resolvedWorker = workerAgentId || cfg?.training.workerAgentId || "default_agent";

    console.log(`=== EMA Held-Out Multi-Turn IM A/B Eval ===`);
    console.log(`Model:     ${resolvedProvider}/${resolvedModelId}@${resolvedThinking}`);
    console.log(`Worker:    ${resolvedWorker}`);
    console.log(`Baseline:  ${path.resolve(baselinePath)}`);
    console.log(`Candidate: ${path.resolve(candidatePath)}`);

    const res = await runHeldOutImComparison({
      baselinePath,
      candidatePath,
      baselineLabel,
      candidateLabel,
      objectiveEvalConfig: {
        targetCharacter: cfg?.targetCharacter || "大肥鱼",
        protagonistCharacter: cfg?.protagonistCharacter || "主人",
      },
      workerAgentId: resolvedWorker,
      provider: resolvedProvider,
      modelId: resolvedModelId,
      thinkingLevel: resolvedThinking,
      teacherModelId: cfg?.training.teacherModel,
      teacherThinkingLevel: cfg?.training.teacherThinkingLevel,
      runPairwiseJudge,
    });

    if (outMd) {
      fs.mkdirSync(path.dirname(path.resolve(outMd)), { recursive: true });
      fs.writeFileSync(path.resolve(outMd), res.blindTranscriptMarkdown, "utf8");
      console.log(`Saved Markdown report: ${path.resolve(outMd)}`);
    }
    if (outJson) {
      fs.mkdirSync(path.dirname(path.resolve(outJson)), { recursive: true });
      fs.writeFileSync(path.resolve(outJson), JSON.stringify(res, null, 2), "utf8");
      console.log(`Saved JSON report:     ${path.resolve(outJson)}`);
    }
    if (!outMd) {
      console.log("\n" + res.blindTranscriptMarkdown);
    }
    return;
  }

  if (command === "compact") {
    let agentId = "aoi_rei";
    let routeSessionId = "";
    let statePath = "";
    let archivePath = "";
    let targetCharacter = "";
    let protagonistCharacter = "Owner";
    let rollupThreshold = 40;
    let modelId = "gemini-3.8-flash";

    for (let i = 1; i < args.length; i++) {
      if ((args[i] === "--agent-id" || args[i] === "--agent") && i + 1 < args.length)
        agentId = args[++i];
      else if ((args[i] === "--route-session" || args[i] === "--session") && i + 1 < args.length)
        routeSessionId = args[++i];
      else if (args[i] === "--state" && i + 1 < args.length) statePath = args[++i];
      else if (args[i] === "--archive" && i + 1 < args.length) archivePath = args[++i];
      else if (args[i] === "--target" && i + 1 < args.length) targetCharacter = args[++i];
      else if (args[i] === "--protagonist" && i + 1 < args.length) protagonistCharacter = args[++i];
      else if (args[i] === "--rollup-threshold" && i + 1 < args.length)
        rollupThreshold = Number(args[++i]);
      else if (args[i] === "--model" && i + 1 < args.length) modelId = args[++i];
    }

    if (!statePath) {
      statePath = path.resolve(process.cwd(), "data", `${agentId}-ema-state.json`);
    }
    if (!archivePath) {
      archivePath = path.resolve(path.dirname(statePath), `${agentId}-memory-archive.sqlite`);
    }

    const state = loadOrCreateCognitiveState({
      statePath,
      agentId,
      companionName: targetCharacter || agentId,
      protagonistName: protagonistCharacter,
    });

    const compactor = new EmaMemoryCompactor({
      targetCharacter: state.personality.name,
      protagonistCharacter: state.protagonistName,
      model: { provider: "penguin-go", modelId, thinkingLevel: "medium" },
      companionAgentId: agentId,
      l0RollupThreshold: rollupThreshold,
      archiveDbPath: archivePath,
      statePath,
      syncAgentOnDisk: true,
    });

    if (!routeSessionId) {
      console.error("Error: --route-session <id> is required for `ema compact`.");
      process.exitCode = 1;
      return;
    }

    const res = await compactor.compactRouteSession(routeSessionId, state);
    console.log(
      `[Compact] Agent=${agentId} Session=${routeSessionId} | CompactedTurns=${res.compactedTurnCount} (${res.previousCursor}->${res.newCursor}) | +${res.newL0Items.length} L0, +${res.newL1Items.length} L1 | cost=$${res.metrics.costUsd}`,
    );
    return;
  }

  if (command === "dream") {
    let agentId = "aoi_rei";
    let routeSessionId = "";
    let statePath = "";
    let archivePath = "";
    let outPath = "";
    let watch = false;
    let pollIntervalMs = 10_000;
    let forceRefine = false;
    let modelId = "gemini-3.8-flash";

    for (let i = 1; i < args.length; i++) {
      if ((args[i] === "--agent-id" || args[i] === "--agent") && i + 1 < args.length)
        agentId = args[++i];
      else if ((args[i] === "--route-session" || args[i] === "--session") && i + 1 < args.length)
        routeSessionId = args[++i];
      else if (args[i] === "--state" && i + 1 < args.length) statePath = args[++i];
      else if (args[i] === "--archive" && i + 1 < args.length) archivePath = args[++i];
      else if (args[i] === "--out" && i + 1 < args.length) outPath = args[++i];
      else if (args[i] === "--watch") watch = true;
      else if (args[i] === "--poll-interval" && i + 1 < args.length)
        pollIntervalMs = Number(args[++i]);
      else if (args[i] === "--force-refine") forceRefine = true;
      else if (args[i] === "--model" && i + 1 < args.length) modelId = args[++i];
    }

    if (!statePath) {
      statePath = path.resolve(process.cwd(), "data", `${agentId}-ema-state.json`);
    }
    if (!archivePath) {
      archivePath = path.resolve(path.dirname(statePath), `${agentId}-memory-archive.sqlite`);
    }

    const state = loadOrCreateCognitiveState({
      statePath,
      agentId,
    });

    const dreamer = new EmaDreamEngine({
      targetCharacter: state.personality.name,
      protagonistCharacter: state.protagonistName,
      companionAgentId: agentId,
      studentModel: { provider: "penguin-go", modelId, thinkingLevel: "medium" },
      teacherModel: { provider: "penguin-go", modelId, thinkingLevel: "medium" },
      forcePersonaRefinement: forceRefine,
      archiveDbPath: archivePath,
      statePath,
      syncAgentOnDisk: true,
    });

    if (watch && routeSessionId) {
      console.log(
        `[Dream Daemon] Attached in parallel to Route Session ${routeSessionId} (agent=${agentId}, poll=${pollIntervalMs}ms)...`,
      );
      const handle = startParallelRouteSessionConsolidator({
        dreamer,
        state,
        routeSessionId,
        pollIntervalMs,
        onCompact: (c) => {
          if (c) {
            console.log(
              `[Parallel Compact] +${c.newL0Items.length} L0, +${c.newL1Items.length} L1 | cursor=${c.newCursor} | cost=$${c.metrics.costUsd}`,
            );
          }
        },
        onDream: (d) => {
          console.log(
            `[Parallel Dream] Scenes=${d.evaluatedSceneCount} Score=${d.meanDaytimeScore} | P: ${d.personalityVersionBefore}->${d.personalityVersionAfter} (gate=${d.gatePassed}) | cost=$${d.metrics.costUsd}`,
          );
        },
      });
      await handle.tickNow();
      process.on("SIGINT", () => {
        handle.dispose();
        process.exit(0);
      });
      return;
    }

    const res = await dreamer.runDreamCycle(state, {
      routeSessionId: routeSessionId || undefined,
    });
    console.log(
      `[Dream] Agent=${agentId} | Scenes=${res.evaluatedSceneCount} Turns=${res.evaluatedTurnCount} MeanScore=${res.meanDaytimeScore} | P: ${res.personalityVersionBefore}->${res.personalityVersionAfter} (mutated=${res.personalityMutated}, gate=${res.gatePassed}) | cost=$${res.metrics.costUsd}`,
    );
    if (outPath) {
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      fs.writeFileSync(outPath, JSON.stringify(res, null, 2), "utf8");
    }
    return;
  }

  printEmaCliUsage();
  process.exitCode = 1;
}
