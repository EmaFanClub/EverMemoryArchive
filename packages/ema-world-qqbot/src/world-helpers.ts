/**
 * @penguinharness/ema-world-qqbot - Shared Types, Channel/Face Parsers & Error Formatting
 */

import crypto from "node:crypto";
import type { PartyListener } from "@prism-shadow/EverMemoryArchive/world-sdk";
import type {
  EmaAttachment,
  EmaInput,
  EmaTtsSynthesizer,
  EmaWorldQQBotConfig,
  SqliteWorldStore,
} from "@prism-shadow/EverMemoryArchive/world-sdk";
import type { QQBotTokenManager } from "./auth.js";
import type { QQBotEventEnvelope } from "./gateway.js";
import type { QQBotRestClient } from "./rest.js";

export type QQBotWorldConfig = EmaWorldQQBotConfig;

export interface QQBotWorldOptions {
  /** One listener per World. false disables Party; no change to official delivery. */
  party?: PartyListener | false;
  config: QQBotWorldConfig;
  store: SqliteWorldStore;
  auth?: QQBotTokenManager;
  rest?: QQBotRestClient;
  webSocketFactory?: (url: string) => WebSocket;
  /** Optional WebSocket factory override for the Forward OneBot WS observer (testing). */
  observerWebSocketFactory?: (url: string) => WebSocket;
  /**
   * Optional list of available persona IDs used by `resolveQQBotTargetPersona`
   * to annotate inbound events with `metadata.targetPersona`.
   */
  importedPersonas?: readonly string[];
  /**
   * Whether to also mount `/world/qqbot/webhook` on `ctx.router` when `transport === "webhook"`.
   */
  exposeRouterWebhook?: boolean;
  /** Optional hook fired after an official QQ event is persisted & normalized. */
  onInbound?: (input: EmaInput, envelope: QQBotEventEnvelope) => void | Promise<void>;
  /**
   * Called reactively when a SnowLuma / OneBot observer push arrives AFTER an official
   * `<faceType=4>` message was already ingested, delivering the matched sticker attachment
   * via pure Push (zero timeout / zero pull).
   */
  onObserverFaceLateMatch?: (match: {
    messageId: string;
    channelId: string;
    senderId: string;
    senderName: string;
    summary: string;
    attachment: EmaAttachment;
    timestamp: number;
    targetPersona?: string;
  }) => void | Promise<void>;
  /** Optional error callback for async webhook/gateway dispatch failures. */
  onError?: (err: Error) => void;
  /** Optional clock override for deterministic tests. */
  now?: () => number;
  /** Optional server-side TTS synthesizer (or dynamic getter) for native `.silk` voice bubbles. */
  ttsSynthesizer?: EmaTtsSynthesizer | null;
  getTtsSynthesizer?: () => EmaTtsSynthesizer | null;
}

export interface ProactiveGroupPermissionState {
  channelId: string;
  status: "allowed" | "denied";
  code: string;
  detectedAt: number;
  guidance: string;
  passiveHintSent: boolean;
}

export interface LiveFlowRecentMessage {
  normText: string;
  atMs: number;
}

export interface LiveFlowChannelState {
  channelId: string;
  groupOpenId: string;
  lastAtMs: number;
  lastBotReplyMs: number;
  lastOfficialText: string;
  lastBotReplyText: string;
  recentOfficialMessages?: LiveFlowRecentMessage[];
  recentObserverMessages?: LiveFlowRecentMessage[];
  targetPersona?: string;
  closingCueSeen: boolean;
}

/**
 * Normalizes inbound group text for bidirectional deduplication between Official QQ Gateway
 * and OneBot Observer (collapsing whitespace, repeated bracketed face tags, and `[图片]` placeholders).
 */
export function normalizeFlowDedupeText(raw: string): string {
  const collapsed = (raw || "")
    .replace(/\[图片\]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const tokens = collapsed.split(" ").filter(Boolean);
  const dedupedTokens: string[] = [];
  for (const t of tokens) {
    if (dedupedTokens.length === 0 || dedupedTokens[dedupedTokens.length - 1] !== t) {
      dedupedTokens.push(t);
    }
  }
  return dedupedTokens.join(" ").toLowerCase();
}

export function recordRecentFlowMessage(
  list: LiveFlowRecentMessage[] | undefined,
  normText: string,
  nowMs: number,
  windowMs = 10_000,
): LiveFlowRecentMessage[] {
  const cutoff = nowMs - windowMs;
  const next = (list ?? []).filter((e) => e.atMs >= cutoff).slice(-15);
  if (normText) {
    next.push({ normText, atMs: nowMs });
  }
  return next;
}

export function hasRecentFlowMessage(
  list: LiveFlowRecentMessage[] | undefined,
  normText: string,
  nowMs: number,
  windowMs: number,
): boolean {
  if (!normText || !list || list.length === 0) return false;
  const cutoff = nowMs - windowMs;
  return list.some((e) => e.atMs >= cutoff && e.normText === normText);
}

/**
 * Resolves which imported persona should handle an inbound QQ Bot channel event:
 * 1. Explicit per-openid override in `config.personaByOpenId` (matches either raw openid or full channelId).
 * 2. Explicit `config.defaultPersona`.
 * 3. Sole imported persona when `importedPersonas.length === 1`.
 * 4. Fails closed (throws) when multiple personas exist and none is explicitly selected.
 */
export function resolveQQBotTargetPersona(
  config: Pick<QQBotWorldConfig, "defaultPersona" | "personaByOpenId">,
  channelId: string,
  importedPersonas: readonly string[],
): string {
  const openId = parseQQBotChannelId(channelId)?.openId;
  if (config.personaByOpenId) {
    if (config.personaByOpenId[channelId]) {
      return config.personaByOpenId[channelId];
    }
    if (openId && config.personaByOpenId[openId]) {
      return config.personaByOpenId[openId];
    }
  }
  if (config.defaultPersona && config.defaultPersona.trim()) {
    return config.defaultPersona.trim();
  }
  if (importedPersonas.length === 1) {
    return importedPersonas[0];
  }
  if (importedPersonas.length === 0) {
    throw new Error(
      "[EMA QQBot Routing] No imported persona found. Import or create a persona before routing QQ Bot messages.",
    );
  }
  throw new Error(
    `[EMA QQBot Routing] Multiple personas exist (${importedPersonas.join(", ")}) and no default_persona or persona_by_openid mapping is configured for '${channelId}'.`,
  );
}

export function parseQQBotChannelId(
  channelId: string,
): { scope: "c2c" | "group"; openId: string } | null {
  if (channelId.startsWith("qqbot:c2c:")) {
    const openId = channelId.slice("qqbot:c2c:".length).trim();
    return openId ? { scope: "c2c", openId } : null;
  }
  if (channelId.startsWith("qqbot:group:")) {
    const openId = channelId.slice("qqbot:group:".length).trim();
    return openId ? { scope: "group", openId } : null;
  }
  return null;
}

/**
 * Decodes Tencent QQ Bot inline system-face markup such as
 * `<faceType=4,faceId="",ext="eyJ0ZXh0IjoiW+WRhl0ifQ==">` into readable text like `[呆]`.
 */
export function decodeQQFaceTags(raw: string): string {
  if (!raw || !raw.includes("<faceType=")) return raw;
  return raw.replace(/<faceType=\d+[^>]*>/g, (tag) => {
    const extMatch = /ext=["']([^"']+)["']/.exec(tag);
    if (extMatch?.[1]) {
      try {
        const decoded = Buffer.from(extMatch[1], "base64").toString("utf-8");
        const parsed = JSON.parse(decoded) as { text?: unknown };
        if (typeof parsed?.text === "string" && parsed.text.trim()) {
          const label = parsed.text.trim();
          return label.startsWith("[") && label.endsWith("]") ? label : `[${label}]`;
        }
      } catch {
        // Fall through to faceId fallback
      }
    }
    const idMatch = /faceId=["']([^"']+)["']/.exec(tag);
    if (idMatch?.[1]?.trim()) {
      return `[QQ表情#${idMatch[1].trim()}]`;
    }
    return "[表情]";
  });
}

function normalizeAttachmentUrl(rawUrl: unknown): string | undefined {
  if (typeof rawUrl !== "string") return undefined;
  const trimmed = rawUrl.trim();
  if (!trimmed) return undefined;
  if (trimmed.startsWith("//")) return `https:${trimmed}`;
  return trimmed;
}

export function normalizeAttachments(raw: unknown): EmaAttachment[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const out: EmaAttachment[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    const mime = typeof obj.content_type === "string" ? obj.content_type : undefined;
    let kind: EmaAttachment["kind"] = "file";
    if (mime?.startsWith("image/")) kind = "image";
    else if (mime?.startsWith("audio/") || mime?.includes("silk")) kind = "audio";
    else if (mime?.startsWith("video/")) kind = "video";
    const width = typeof obj.width === "number" && obj.width > 0 ? obj.width : undefined;
    const height = typeof obj.height === "number" && obj.height > 0 ? obj.height : undefined;
    out.push({
      kind,
      url: normalizeAttachmentUrl(obj.url),
      mimeType: mime,
      fileName: typeof obj.filename === "string" ? obj.filename : undefined,
      size: typeof obj.size === "number" ? obj.size : undefined,
      ...(width ? { width } : {}),
      ...(height ? { height } : {}),
    });
  }
  return out.length > 0 ? out : undefined;
}

export function verifyObserverTokenValue(
  expectedToken: string | undefined,
  headers?: Headers,
  query?: URLSearchParams,
  rawBody?: string,
): boolean {
  const expected = expectedToken?.trim();
  // Fail closed: observer HTTP push requires an explicit non-empty observerToken.
  if (!expected) return false;

  const sigHeader = headers?.get("x-signature")?.trim() || "";
  if (sigHeader.toLowerCase().startsWith("sha1=") && typeof rawBody === "string") {
    const providedHex = sigHeader.slice(5).trim().toLowerCase();
    const expectedHex = crypto
      .createHmac("sha1", expected)
      .update(rawBody, "utf8")
      .digest("hex");
    const a = Buffer.from(providedHex, "utf8");
    const b = Buffer.from(expectedHex, "utf8");
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
      return true;
    }
    return false;
  }

  const authHeader = headers?.get("authorization") || "";
  const bearer = authHeader.toLowerCase().startsWith("bearer ") ? authHeader.slice(7).trim() : "";
  const provided =
    bearer ||
    headers?.get("x-observer-token")?.trim() ||
    query?.get("access_token")?.trim() ||
    query?.get("token")?.trim() ||
    "";
  if (!provided) return false;
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function formatFriendlyQQBotError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  if (/\b4014\b/.test(raw)) {
    return "QQ 开放平台拒绝事件订阅（4014）：请到 q.qq.com -> 回调/事件配置开启群聊 @ 与单聊事件权限，或检查沙箱测试群配置。";
  }
  if (/\b4004\b/.test(raw)) {
    return "QQ 网关鉴权失败（4004）：请核对 AppID 与 AppSecret。";
  }
  if (/\b4914\b|\b4915\b/.test(raw)) {
    return "该 QQ 机器人已下架或被封禁（4914/4915），无法建立连接。";
  }
  if (/\b1006\b/.test(raw)) {
    return "与腾讯 WebSocket 网关连接中断（1006），正在自动重连…";
  }
  if (/11298|whitelist|白名单|ip.*not.*allow/i.test(raw)) {
    const ipMatch = raw.match(/\b(?:\d{1,3}\.){3}\d{1,3}\b/);
    const ipHint = ipMatch ? `（当前出口 IP: ${ipMatch[0]}）` : "";
    return `当前服务器 IP 未在 QQ 开放平台白名单中${ipHint}，请到 q.qq.com -> 开发设置 -> IP 白名单添加后重试。`;
  }
  const tokenPayloadMatch = raw.match(/Invalid token payload from QQ Open Platform:\s*(.+)$/i);
  if (tokenPayloadMatch) {
    return `QQ 开放平台校验失败：${tokenPayloadMatch[1].trim()}，请核对 AppID 与 AppSecret 后重试。`;
  }
  if (/HTTP 401|HTTP 403|invalid.*secret|invalid.*app|1129\d|appId.*invalid/i.test(raw)) {
    return "AppID 或 AppSecret 校验失败，请核对后重试。";
  }
  if (/abort|timeout|fetch failed|ENOTFOUND|ECONNREFUSED/i.test(raw)) {
    return `无法连接腾讯 QQ 开放平台接口，请检查服务器网络后重试。`;
  }
  return raw.replace(/^\[EMA QQBot [^\]]+\]\s*/i, "");
}
