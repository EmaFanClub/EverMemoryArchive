/**
 * @prism-shadow/EverMemoryArchive - `ema world` CLI Subcommands
 */

import fs from "node:fs";
import path from "node:path";
import { acknowledgedMessageIds } from "../cognition/world-posts.js";
import { loadEmaAgentConfig } from "../config.js";
import {
  ensureSharedWorldServer,
  resolveEffectiveWorldConfigPath,
  resolveWorldHubConnection,
} from "../world-server.js";
import { requestWorldHubEndpoint } from "./hub-http.js";

function formatWorldCliResultCompact(targetPath: string, result: unknown): unknown {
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
  if (
    /\/world\/bilibili\/actions\/browse(?:\?|$)/i.test(targetPath) &&
    r.result &&
    typeof r.result === "object"
  ) {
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
  if (
    /\/world\/bilibili\/actions\/(?:inspect|watch|listen)(?:\?|$)/i.test(targetPath) &&
    r.result &&
    typeof r.result === "object"
  ) {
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
            ...(meta.coverUrl ? { coverUrl: meta.coverUrl } : {}),
            ...(Array.isArray(meta.tags) && meta.tags.length > 0
              ? { tags: meta.tags.slice(0, 6) }
              : {}),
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
    const messageId = r.result?.id ?? r.messageId ?? r.item?.id;
    const out: Record<string, unknown> = {
      ok: (r.ok ?? r.success) === true && r.success !== false,
      ...(r.world !== undefined ? { world: r.world } : {}),
      ...(typeof r.channelId === "string" ? { channelId: r.channelId } : {}),
      ...(r.mode ? { mode: r.mode } : {}),
      ...(messageId ? { messageId } : {}),
      ...(typeof r.sentCount === "number" ? { sentCount: r.sentCount } : {}),
      ...(typeof r.totalCount === "number" ? { totalCount: r.totalCount } : {}),
      ...(Array.isArray(r.messageIds) && r.messageIds.length > 0 ? { messageIds: r.messageIds } : {}),
      ...(r.partial === true ? { partial: true } : {}),
      ...(r.interruptedByInbound === true ? { interruptedByInbound: true } : {}),
      ...(Array.isArray(r.remainingMessages) && r.remainingMessages.length > 0
        ? { remainingMessages: r.remainingMessages }
        : {}),
      ...(r.error ? { error: r.error } : {}),
    };
    if (Array.isArray(r.pendingInbound) && r.pendingInbound.length > 0) {
      out.pendingInbound = r.pendingInbound;
    }
    return out;
  }
  return result;
}

function readLocalMediaAttachment(spec: {
  kind: "image" | "audio" | "video" | "file";
  filePath: string;
}): Record<string, unknown> {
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
      throw new Error(`[EMA World CLI Panic] Media file is empty: ${resolvedMediaPath}`);
    }
    buf = Buffer.concat(chunks, totalRead);
  } catch (err: any) {
    if (err instanceof Error && err.message.startsWith("[EMA World CLI Panic]")) {
      throw err;
    }
    if (err?.code === "ELOOP") {
      throw new Error(`[EMA World CLI Panic] Refusing symlink media path: ${resolvedMediaPath}`);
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
  return {
    kind: spec.kind,
    fileName: path.basename(resolvedMediaPath),
    mimeType: mimeByExt[ext] ?? "application/octet-stream",
    size: buf.byteLength,
    fileDataBase64: buf.toString("base64"),
  };
}

export async function runWorldCliCommand(
  args: string[],
  printUsage: () => void,
): Promise<void> {
  const sub = args[1];

  let configPath: string | undefined;
  let agentId: string | undefined;
  let explicitWorldUrl: string | undefined;
  let flagChannel: string | undefined;
  const flagMessages: string[] = [];
  let flagDelayMs: number | undefined;
  let flagParent: string | undefined;
  let flagSender: string | undefined;
  let flagSenderName: string | undefined;
  let flagBody: string | undefined;
  let flagProactive = false;
  let flagImage: string | undefined;
  let flagAudio: string | undefined;
  let flagVideo: string | undefined;
  let flagFile: string | undefined;
  let via: "phone" | "computer" | undefined;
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
    } else if (
      (args[i] === "--message" || args[i] === "--text" || args[i] === "-m") &&
      i + 1 < args.length
    ) {
      flagMessages.push(args[++i]);
    } else if (args[i] === "--delay-ms" && i + 1 < args.length) {
      const parsedDelay = Number(args[++i]);
      if (!Number.isFinite(parsedDelay) || parsedDelay < 0) {
        throw new Error("[EMA World CLI Panic] --delay-ms must be a non-negative number.");
      }
      flagDelayMs = Math.min(5000, Math.round(parsedDelay));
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
      if (i + 1 >= args.length) {
        throw new Error("[EMA World CLI Panic] --audio requires a .silk file path.");
      }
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
    } else if (args[i] === "--via") {
      const value=args[++i];
      if (via || (value!=="phone" && value!=="computer")) throw Error("Choose one --via phone or computer.");
      via=value;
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
      if (i + 1 >= args.length) {
        throw new Error("[EMA World CLI Panic] --reply-to-msg-id requires a value.");
      }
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
    if (hub.webWorld) console.log(`Web DB:     ${hub.webDbPath}`);
    if (hub.bilibiliWorld) console.log(`Bili DB:    ${hub.bilibiliDbPath}`);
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

  const requestWorldOverHttp = (routePath: string, init: RequestInit = {}) =>
    requestWorldHubEndpoint(conn, routePath, init, {
      panicTag: "EMA World",
      parseTextOnNonJson: true,
    });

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
    if (via) {
      if (payloadObj.via !== undefined) throw Error("Duplicate device.");
      payloadObj.via=via;
    }
    if (flagChannel !== undefined) payloadObj.channelId = flagChannel;
    const jsonMessages = Array.isArray(payloadObj.messages)
      ? payloadObj.messages.map((m) => String(m ?? "").trim()).filter((m) => m.length > 0)
      : [];
    const cliMessages = flagMessages.map((m) => m.trim()).filter((m) => m.length > 0);
    const burstMessages = cliMessages.length > 0 ? cliMessages : jsonMessages;
    if (burstMessages.length === 1 && cliMessages.length === 1) {
      payloadObj.message = burstMessages[0];
    } else if (burstMessages.length > 1) {
      payloadObj.message = burstMessages[0];
      delete payloadObj.messages;
    }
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
    if (burstMessages.length > 1 && totalMediaAndVoice > 0) {
      throw new Error(
        "[EMA World CLI Panic] Multi-bubble --message posts only support text bubbles (cannot combine multiple --message flags with media or --voice).",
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
      payloadObj.attachment = readLocalMediaAttachment(mediaSpecs[0]);
    }
    if (flagVoice !== undefined) payloadObj.voiceText = flagVoice;
    if (flagEmotion !== undefined) payloadObj.voiceEmotion = flagEmotion;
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

    const postedChannelId =
      typeof payloadObj.channelId === "string" ? payloadObj.channelId.trim() : "";

    if (burstMessages.length > 1 && /\/actions\/message\.post(?:\?|$)/i.test(targetPath)) {
      const jsonDelay =
        typeof payloadObj.delayMs === "number" && Number.isFinite(payloadObj.delayMs)
          ? Math.max(0, Math.min(5000, Math.round(payloadObj.delayMs)))
          : undefined;
      const delayMs = flagDelayMs ?? jsonDelay ?? 600;
      delete payloadObj.delayMs;

      let partial = false;
      const world = targetPath.match(/\/world\/([^/]+)\//)?.[1] ?? "";
      const messageIds: string[] = [];
      let lastMode: string | undefined;
      let interruptedByInbound = false;
      let pendingInbound: unknown[] = [];

      for (let idx = 0; idx < burstMessages.length; idx++) {
        if (idx > 0) {
          if (delayMs > 0) {
            await new Promise((resolve) => setTimeout(resolve, delayMs));
          }
          if (postedChannelId) {
            try {
              const pendingRes = await requestWorldOverHttp(
                `/world/pending?channel=${encodeURIComponent(postedChannelId)}`,
                { method: "GET" },
              );
              if (
                pendingRes &&
                Array.isArray(pendingRes.pendingInbound) &&
                pendingRes.pendingInbound.length > 0
              ) {
                interruptedByInbound = true;
                pendingInbound = pendingRes.pendingInbound;
                break;
              }
            } catch {
              // Hubs without /world/pending continue sending cleanly
            }
          }
        }
        const bubblePayload = { ...payloadObj, message: burstMessages[idx] };
        try {
          const res = await requestWorldOverHttp(targetPath, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(bubblePayload),
          });
          const ids = acknowledgedMessageIds(res, world, postedChannelId);
          if (ids.length !== 1 || messageIds.includes(ids[0])) throw Error("Unconfirmed message");
          messageIds.push(ids[0]);
          if (typeof res.mode === "string") lastMode = res.mode;
        } catch (err) {
          if (!messageIds.length) throw err;
          // Do not lose the confirmed prefix or retry an uncertain suffix.
          partial = true;
          break;
        }
      }

      if (!partial && !interruptedByInbound && postedChannelId) {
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
            pendingInbound = pendingRes.pendingInbound;
          }
        } catch {
          // Optional enrichment
        }
      }

      const sentMessages = burstMessages.slice(0, messageIds.length);
      const summary: Record<string, unknown> = {
        ok: true,
        ...(postedChannelId ? { channelId: postedChannelId } : {}),
        ...(lastMode ? { mode: lastMode } : {}),
        sentCount: sentMessages.length,
        totalCount: burstMessages.length,
        sentMessages,
        messageIds,
        ...(messageIds.length > 0 ? { messageId: messageIds[messageIds.length - 1] } : {}),
        interruptedByInbound,
        ...(partial ? { partial: true } : {}),
        ...(interruptedByInbound ? { remainingMessages: burstMessages.slice(messageIds.length) } : {}),
        ...(pendingInbound.length > 0 ? { pendingInbound } : {}),
      };
      printWorldCliJson(targetPath, summary);
      return;
    }

    const result = await requestWorldOverHttp(targetPath, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payloadObj),
    });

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
        'Missing --channel for \'ema world defer\'. Example: ema world defer --channel "qqbot:c2c:..." --seconds 6 --reason "等待对方补完文字"',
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

  printUsage();
  process.exitCode = 1;
}
