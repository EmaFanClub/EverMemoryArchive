/**
 * @penguinharness/ema-world-qqbot - Push-Only Observer Face Enricher (SnowLuma / OneBot 11)
 *
 * Official Tencent QQ Bot gateways strip `emoji_package_id`, `emoji_id`, and image URLs from
 * QQ MarketFace / super-face messages (`<faceType=4,faceId="",ext="eyJ0ZXh0IjoiW+WRhl0ifQ==">`),
 * leaving only the text label (e.g. `[呆]`).
 *
 * This module implements a zero-pull, push-only observer receiver:
 *  - External read-only observers (such as SnowLuma or NapCat OneBot 11 HTTP POST event push)
 *    push real-time `mface` / `face` / `image` events to `POST /world/qqbot/observer/push`.
 *  - Incoming official QQ Bot `<faceType=4>` messages automatically match pushed faces by
 *    summary + timestamp proximity (or wait briefly for an in-flight push, never pulling).
 *  - `GET /world/qqbot/observer/faces?afterMessageId=<msgId>` queries faces pushed after
 *    any persisted message ID.
 */

import type { StoredObserverFace } from "@prism-shadow/EverMemoryArchive/world-sdk";

export const QQBOT_OFFICIAL_FACE_LIMIT_WARNING =
  "未检测到 SnowLuma / OneBot 表情观察者 Push 监听器：受腾讯 QQ 官方 Bot 协议限制，商城大表情（faceType=4）仅下发文字标签（如 [呆]）而不含图片链接，无法直接看到表情画面。请将 SnowLuma / OneBot HTTP 上报指向 POST /world/qqbot/observer/push。";

export const QQBOT_OBSERVER_WAITING_NOTE =
  "已配置表情观察者 Token，等待 SnowLuma / OneBot 推送首条事件至 POST /world/qqbot/observer/push。";

export type ExtractedObserverFace = Omit<StoredObserverFace, "seq" | "createdAt">;

/**
 * Extracts all `<faceType=4,...>` text labels (normalized to `[...]`) from raw official QQ Bot content.
 */
export function extractOfficialMarketFaceLabels(rawContent: string): string[] {
  if (!rawContent || !rawContent.includes("<faceType=4")) return [];
  const labels: string[] = [];
  const re = /<faceType=4\b[^>]*>/g;
  for (const match of rawContent.matchAll(re)) {
    const tag = match[0];
    const extMatch = /ext=["']([^"']+)["']/.exec(tag);
    if (!extMatch?.[1]) continue;
    try {
      const decoded = Buffer.from(extMatch[1], "base64").toString("utf-8");
      const parsed = JSON.parse(decoded) as { text?: unknown };
      if (typeof parsed?.text === "string" && parsed.text.trim()) {
        labels.push(normalizeFaceSummary(parsed.text));
      }
    } catch {
      // Ignore malformed base64
    }
  }
  return labels;
}

export function normalizeFaceSummary(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "[表情]";
  return trimmed.startsWith("[") && trimmed.endsWith("]") ? trimmed : `[${trimmed}]`;
}

/**
 * Derives the public Tencent `gxh.vip.qq.com` 200x200 PNG URL from a QQ MarketFace `emoji_id` MD5.
 */
export function buildMarketFaceCdnUrl(emojiId: string): string | null {
  const clean = emojiId.trim().toLowerCase();
  if (!/^[a-f0-9]{16,64}$/.test(clean)) return null;
  return `https://gxh.vip.qq.com/club/item/parcel/item/${clean.slice(0, 2)}/${clean}/200x200.png`;
}

const MAX_FACES_PER_PUSH = 32;

function isPrivateOrLocalHostname(hostname: string): boolean {
  const h = hostname.trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (!h || h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local")) {
    return true;
  }
  // IPv4 literal checks (loopback, RFC1918, link-local, 0.0.0.0/8, CGNAT 100.64.0.0/10)
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (ipv4) {
    const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
    if (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127)
    ) {
      return true;
    }
    return false;
  }
  // IPv6 loopback / ULA / link-local / IPv4-mapped loopback or private
  if (
    h === "::1" ||
    h === "::" ||
    h.startsWith("fc") ||
    h.startsWith("fd") ||
    h.startsWith("fe80") ||
    h.startsWith("::ffff:127.") ||
    h.startsWith("::ffff:10.") ||
    h.startsWith("::ffff:192.168.") ||
    h.startsWith("::ffff:169.254.") ||
    /^::ffff:172\.(1[6-9]|2\d|3[0-1])\./.test(h)
  ) {
    return true;
  }
  return false;
}

function normalizeUrl(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const candidate = trimmed.startsWith("//") ? `https:${trimmed}` : trimmed;
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return undefined;
  }
  if (parsed.protocol !== "https:") return undefined;
  if (parsed.username || parsed.password) return undefined;
  if (isPrivateOrLocalHostname(parsed.hostname)) return undefined;
  return parsed.toString();
}

function unescapeCqParam(v: string): string {
  return v
    .replace(/&#44;/g, ",")
    .replace(/&#91;/g, "[")
    .replace(/&#93;/g, "]")
    .replace(/&amp;/g, "&");
}

function parseCqParams(paramStr: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of paramStr.split(",")) {
    const eq = part.indexOf("=");
    if (eq <= 0) continue;
    const k = part.slice(0, eq).trim();
    const v = unescapeCqParam(part.slice(eq + 1).trim());
    if (k) out[k] = v;
  }
  return out;
}

function extractFromCqString(
  rawMessage: string,
  meta: { channelId?: string; groupId?: string; userId?: string; sourceMsgId?: string; eventTime: number },
): ExtractedObserverFace[] {
  const out: ExtractedObserverFace[] = [];
  const cqRe = /\[CQ:(mface|image|face),([^\]]+)\]/g;
  for (const match of rawMessage.matchAll(cqRe)) {
    if (out.length >= MAX_FACES_PER_PUSH) break;
    const cqType = match[1];
    const params = parseCqParams(match[2]);
    if (cqType === "mface") {
      const emojiId = params.emoji_id || params.id;
      const url = normalizeUrl(params.url) || (emojiId ? buildMarketFaceCdnUrl(emojiId) ?? undefined : undefined);
      if (!url) continue;
      out.push({
        ...meta,
        kind: "mface",
        summary: normalizeFaceSummary(params.summary || params.text || "[表情]"),
        url,
        packageId: params.emoji_package_id || params.package_id || undefined,
        emojiId: emojiId || undefined,
      });
    } else if (cqType === "image") {
      const url = normalizeUrl(params.url);
      if (!url) continue;
      const summary = params.summary || params.file || "[图片]";
      out.push({
        ...meta,
        kind: params.sub_type === "1" || params.subType === "1" ? "sticker" : "image",
        summary: normalizeFaceSummary(summary),
        url,
      });
    } else if (cqType === "face") {
      const url = normalizeUrl(params.url);
      if (!url) continue;
      out.push({
        ...meta,
        kind: "face",
        summary: normalizeFaceSummary(params.summary || params.text || `QQ表情#${params.id || ""}`),
        url,
        emojiId: params.id || undefined,
      });
    }
  }
  return out;
}

function extractFromOneBotSegments(
  segments: unknown[],
  meta: { channelId?: string; groupId?: string; userId?: string; sourceMsgId?: string; eventTime: number },
): ExtractedObserverFace[] {
  const out: ExtractedObserverFace[] = [];
  for (const seg of segments) {
    if (out.length >= MAX_FACES_PER_PUSH) break;
    if (!seg || typeof seg !== "object") continue;
    const obj = seg as { type?: unknown; data?: Record<string, unknown> };
    const segType = typeof obj.type === "string" ? obj.type : "";
    const data = (obj.data && typeof obj.data === "object" ? obj.data : {}) as Record<string, unknown>;

    if (segType === "mface") {
      const emojiId =
        typeof data.emoji_id === "string"
          ? data.emoji_id
          : typeof data.id === "string"
            ? data.id
            : undefined;
      const url =
        normalizeUrl(data.url) || (emojiId ? buildMarketFaceCdnUrl(emojiId) ?? undefined : undefined);
      if (!url) continue;
      const summaryRaw =
        typeof data.summary === "string"
          ? data.summary
          : typeof data.text === "string"
            ? data.text
            : "[表情]";
      const pkgId =
        data.emoji_package_id !== undefined
          ? String(data.emoji_package_id)
          : data.package_id !== undefined
            ? String(data.package_id)
            : undefined;
      out.push({
        ...meta,
        kind: "mface",
        summary: normalizeFaceSummary(summaryRaw),
        url,
        packageId: pkgId,
        emojiId,
      });
    } else if (segType === "image") {
      const url = normalizeUrl(data.url);
      if (!url) continue;
      const summaryRaw =
        typeof data.summary === "string" && data.summary.trim()
          ? data.summary
          : typeof data.file === "string" && data.file.trim()
            ? data.file
            : "[图片]";
      const isSticker =
        String(data.sub_type ?? data.subType ?? "") === "1" ||
        summaryRaw.includes("动画表情");
      out.push({
        ...meta,
        kind: isSticker ? "sticker" : "image",
        summary: normalizeFaceSummary(summaryRaw),
        url,
      });
    } else if (segType === "face") {
      const url = normalizeUrl(data.url);
      if (!url) continue;
      const faceId = data.id !== undefined ? String(data.id) : undefined;
      const summaryRaw =
        typeof data.summary === "string"
          ? data.summary
          : typeof data.text === "string"
            ? data.text
            : faceId
              ? `QQ表情#${faceId}`
              : "[表情]";
      out.push({
        ...meta,
        kind: "face",
        summary: normalizeFaceSummary(summaryRaw),
        url,
        emojiId: faceId,
      });
    }
  }
  return out;
}

/**
 * Extracts zero or more observer face records from either:
 *  1. Standard OneBot 11 / SnowLuma HTTP POST event payloads (`post_type: "message" | "message_sent"`), or
 *  2. Direct custom JSON push (`{ summary, url, ... }` or `{ faces: [...] }`).
 */
export function extractObserverFacesFromPushPayload(
  body: unknown,
  nowMs: number = Date.now(),
): ExtractedObserverFace[] {
  if (!body || typeof body !== "object") return [];
  const obj = body as Record<string, unknown>;

  // Format 1: Standard OneBot 11 / SnowLuma event push
  if (obj.post_type === "message" || obj.post_type === "message_sent") {
    const rawTime = typeof obj.time === "number" && Number.isFinite(obj.time) ? obj.time : undefined;
    const eventTime =
      rawTime !== undefined ? (rawTime < 1e12 ? Math.round(rawTime * 1000) : Math.round(rawTime)) : nowMs;
    const groupId = obj.group_id !== undefined && obj.group_id !== null ? String(obj.group_id) : undefined;
    const userId = obj.user_id !== undefined && obj.user_id !== null ? String(obj.user_id) : undefined;
    const sourceMsgId =
      obj.message_id !== undefined && obj.message_id !== null ? String(obj.message_id) : undefined;
    const channelId =
      typeof obj.channelId === "string" && obj.channelId.trim() ? obj.channelId.trim() : undefined;
    const meta = { channelId, groupId, userId, sourceMsgId, eventTime };

    if (Array.isArray(obj.message)) {
      return extractFromOneBotSegments(obj.message, meta);
    }
    if (typeof obj.message === "string") {
      return extractFromCqString(obj.message, meta);
    }
    if (typeof obj.raw_message === "string") {
      return extractFromCqString(obj.raw_message, meta);
    }
    return [];
  }

  // Format 2: Custom JSON push (single object or `{ faces: [...] }` batch)
  const items = (Array.isArray(obj.faces) ? obj.faces : [obj]).slice(0, MAX_FACES_PER_PUSH);
  const out: ExtractedObserverFace[] = [];
  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const emojiId =
      typeof rec.emojiId === "string"
        ? rec.emojiId
        : typeof rec.emoji_id === "string"
          ? rec.emoji_id
          : undefined;
    const url =
      normalizeUrl(rec.url) || (emojiId ? buildMarketFaceCdnUrl(emojiId) ?? undefined : undefined);
    if (!url) continue;
    const rawKind = typeof rec.kind === "string" ? rec.kind : "mface";
    const kind: ExtractedObserverFace["kind"] =
      rawKind === "mface" || rawKind === "face" || rawKind === "image" || rawKind === "sticker"
        ? rawKind
        : "mface";
    const rawTs =
      typeof rec.timestamp === "number" && Number.isFinite(rec.timestamp)
        ? rec.timestamp
        : typeof rec.eventTime === "number" && Number.isFinite(rec.eventTime)
          ? rec.eventTime
          : nowMs;
    const eventTime = rawTs < 1e12 ? Math.round(rawTs * 1000) : Math.round(rawTs);
    out.push({
      channelId:
        typeof rec.channelId === "string" && rec.channelId.trim() ? rec.channelId.trim() : undefined,
      groupId:
        rec.groupId !== undefined ? String(rec.groupId) : rec.group_id !== undefined ? String(rec.group_id) : undefined,
      userId:
        rec.userId !== undefined ? String(rec.userId) : rec.user_id !== undefined ? String(rec.user_id) : undefined,
      kind,
      summary: normalizeFaceSummary(
        typeof rec.summary === "string"
          ? rec.summary
          : typeof rec.text === "string"
            ? rec.text
            : "[表情]",
      ),
      url,
      packageId:
        rec.packageId !== undefined
          ? String(rec.packageId)
          : rec.package_id !== undefined
            ? String(rec.package_id)
            : undefined,
      emojiId,
      sourceMsgId:
        rec.sourceMsgId !== undefined
          ? String(rec.sourceMsgId)
          : rec.message_id !== undefined
            ? String(rec.message_id)
            : undefined,
      eventTime,
    });
  }
  return out;
}

export interface ObserverGroupContextMessage {
  /** A quoted bystander conversation is context, not an inbound user turn. */
  partyAudience?: "member";
  groupId: string;
  messageId: string;
  userId: string;
  senderName: string;
  text: string;
  eventTime: number;
  receivedAt: number;
}

export const OBSERVER_CONTEXT_MAX_GROUPS = 64;
export const OBSERVER_CONTEXT_MAX_MESSAGES_PER_GROUP = 25;
export const OBSERVER_CONTEXT_TTL_MS = 60 * 60 * 1000;
export const OBSERVER_CONTEXT_MAX_TEXT_CHARS = 240;
export const OBSERVER_CONTEXT_MAX_ID_CHARS = 64;
export const OBSERVER_CONTEXT_MAX_SEGMENTS = 32;
export const OBSERVER_CONTEXT_MAX_FUTURE_SKEW_MS = 60_000;

function coerceBoundedScalarId(raw: unknown, maxChars: number = OBSERVER_CONTEXT_MAX_ID_CHARS): string | null {
  if (typeof raw !== "string" && typeof raw !== "number") return null;
  if (typeof raw === "number" && !Number.isFinite(raw)) return null;
  const trimmed = String(raw).trim();
  if (!trimmed || trimmed.length > maxChars || /[\x00-\x1f\s]/.test(trimmed)) return null;
  return trimmed;
}

function sanitizeObserverText(raw: string, maxChars: number): string {
  const cleaned = raw
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\uFFFE\uFFFF]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const chars = Array.from(cleaned);
  return chars.length > maxChars ? `${chars.slice(0, maxChars).join("")}...` : cleaned;
}

function summarizeOneBotSegmentsToText(segments: unknown[]): string {
  const parts: string[] = [];
  let charBudget = OBSERVER_CONTEXT_MAX_TEXT_CHARS + 32;
  const maxSegs = Math.min(segments.length, OBSERVER_CONTEXT_MAX_SEGMENTS);
  for (let i = 0; i < maxSegs && charBudget > 0; i++) {
    const seg = segments[i];
    if (!seg || typeof seg !== "object") continue;
    const obj = seg as { type?: unknown; data?: Record<string, unknown> };
    const type = typeof obj.type === "string" ? obj.type : "";
    const data = (obj.data && typeof obj.data === "object" ? obj.data : {}) as Record<string, unknown>;
    let piece = "";
    if (type === "text") {
      if (typeof data.text === "string" && data.text.trim()) {
        piece = data.text.slice(0, charBudget).trim();
      }
    } else if (type === "at") {
      const target =
        typeof data.name === "string" && data.name.trim()
          ? data.name.slice(0, 40).trim()
          : coerceBoundedScalarId(data.qq, 32) ?? "";
      if (target) piece = `@${target}`;
    } else if (type === "mface" || type === "face") {
      const summary =
        typeof data.summary === "string"
          ? data.summary.slice(0, 40)
          : typeof data.text === "string"
            ? data.text.slice(0, 40)
            : "[表情]";
      piece = normalizeFaceSummary(summary);
    } else if (type === "image") {
      piece =
        typeof data.summary === "string" && data.summary.trim()
          ? normalizeFaceSummary(data.summary.slice(0, 40))
          : "[图片]";
    } else if (type === "record") {
      piece = "[语音]";
    } else if (type === "video") {
      piece = "[视频]";
    } else if (type === "reply") {
      piece = "[回复]";
    }
    if (piece) {
      parts.push(piece);
      charBudget -= piece.length + 1;
    }
  }
  return parts.join(" ").trim();
}

function summarizeCqStringToText(raw: string): string {
  // Bound raw input slice before regex processing to avoid large allocations on giant messages
  const bounded = raw.slice(0, OBSERVER_CONTEXT_MAX_TEXT_CHARS * 6);
  const replaced = bounded.replace(/\[CQ:([a-zA-Z0-9_-]+)(?:,([^\]]*))?\]/g, (_m, type: string, paramStr?: string) => {
    const params = paramStr ? parseCqParams(paramStr.slice(0, 512)) : {};
    if (type === "at") {
      return params.name ? `@${params.name.slice(0, 40)}` : params.qq ? `@${params.qq.slice(0, 32)}` : "@某人";
    }
    if (type === "mface" || type === "face") {
      return normalizeFaceSummary((params.summary || params.text || "[表情]").slice(0, 40));
    }
    if (type === "image") {
      return params.summary ? normalizeFaceSummary(params.summary.slice(0, 40)) : "[图片]";
    }
    if (type === "record") return "[语音]";
    if (type === "video") return "[视频]";
    if (type === "reply") return "[回复]";
    return "";
  });
  return unescapeCqParam(replaced).trim();
}

/**
 * Extracts a bounded, sanitized group chat message from a OneBot 11 / SnowLuma observer event
 * for the ephemeral group context ring buffer. Ignores self-echoes (`message_sent` or `self_id === user_id`),
 * validates bounded scalar IDs, and separates receipt time from skew-clamped event time.
 */
export function extractObserverGroupMessageFromPushPayload(
  body: unknown,
  nowMs: number = Date.now(),
): ObserverGroupContextMessage | null {
  if (!body || typeof body !== "object") return null;
  const obj = body as Record<string, unknown>;
  if (obj.post_type !== "message") return null;
  const groupId = coerceBoundedScalarId(obj.group_id);
  if (!groupId) return null;
  if (obj.message_type !== undefined && obj.message_type !== "group") return null;

  const userId = coerceBoundedScalarId(obj.user_id);
  const selfId = coerceBoundedScalarId(obj.self_id);
  if (!userId || (selfId && userId === selfId)) return null;

  const rawTime = typeof obj.time === "number" && Number.isFinite(obj.time) ? obj.time : undefined;
  const parsedEventTime =
    rawTime !== undefined ? (rawTime < 1e12 ? Math.round(rawTime * 1000) : Math.round(rawTime)) : nowMs;
  // Clamp eventTime against future skew so hostile timestamps cannot manipulate ordering or retention.
  const eventTime = Math.min(
    nowMs + OBSERVER_CONTEXT_MAX_FUTURE_SKEW_MS,
    Math.max(nowMs - OBSERVER_CONTEXT_TTL_MS, parsedEventTime),
  );
  const messageId =
    coerceBoundedScalarId(obj.message_id) ??
    `obs_${groupId.slice(0, 16)}_${eventTime}_${userId.slice(0, 16)}`;

  const senderObj = (obj.sender && typeof obj.sender === "object"
    ? obj.sender
    : {}) as Record<string, unknown>;
  const rawSenderName =
    (typeof senderObj.card === "string" && senderObj.card.trim()) ||
    (typeof senderObj.nickname === "string" && senderObj.nickname.trim()) ||
    userId;
  const senderName = sanitizeObserverText(rawSenderName, 40) || userId;

  let text = "";
  if (Array.isArray(obj.message)) {
    text = summarizeOneBotSegmentsToText(obj.message);
  } else if (typeof obj.message === "string") {
    text = summarizeCqStringToText(obj.message);
  } else if (typeof obj.raw_message === "string") {
    text = summarizeCqStringToText(obj.raw_message);
  }
  const safeText = sanitizeObserverText(text, OBSERVER_CONTEXT_MAX_TEXT_CHARS);
  if (!safeText) return null;

  return {
    groupId,
    messageId,
    userId,
    senderName,
    text: safeText,
    eventTime,
    receivedAt: nowMs,
  };
}

/**
 * Bounded per-group ring buffer for SnowLuma/OneBot observed group chatter.
 * Keeps up to 25 recent messages per group (max 64 groups, 60-minute TTL enforced strictly by `receivedAt`),
 * deduplicated by `messageId`, strictly ephemeral (never written to SQLite).
 */
export class ObserverGroupContextBuffer {
  private readonly groups = new Map<string, ObserverGroupContextMessage[]>();
  private readonly maxGroups: number;
  private readonly maxPerGroup: number;
  private readonly ttlMs: number;

  constructor(options?: { maxGroups?: number; maxPerGroup?: number; ttlMs?: number },
    private readonly onDrop?: (item: ObserverGroupContextMessage) => void) {
    this.maxGroups = options?.maxGroups ?? OBSERVER_CONTEXT_MAX_GROUPS;
    this.maxPerGroup = options?.maxPerGroup ?? OBSERVER_CONTEXT_MAX_MESSAGES_PER_GROUP;
    this.ttlMs = options?.ttlMs ?? OBSERVER_CONTEXT_TTL_MS;
  }

  private pruneGroup(groupId: string, nowMs: number): ObserverGroupContextMessage[] {
    const list = this.groups.get(groupId);
    if (!list) return [];
    const cutoff = nowMs - this.ttlMs;
    // Enforce retention strictly by wall-clock receipt time (`receivedAt`) so spoofed future eventTime never pins rows.
    const kept = list.filter(m => {
      if (m.receivedAt >= cutoff && m.eventTime >= cutoff) return true;
      this.onDrop?.(m);
      return false;
    });
    if (kept.length === 0) {
      this.groups.delete(groupId);
      return [];
    }
    this.groups.set(groupId, kept);
    return kept;
  }

  clear(): void {
    if (this.onDrop) for (const list of this.groups.values()) list.forEach(this.onDrop);
    this.groups.clear();
  }

  forget(groupId: string, messageId: string): void {
    const list = this.groups.get(groupId);
    if (list) this.groups.set(groupId, list.filter(m => {
      if (m.messageId !== messageId) return true;
      this.onDrop?.(m);
      return false;
    }));
  }

  record(msg: ObserverGroupContextMessage, nowMs: number = Date.now(),
    onStored?:(item:ObserverGroupContextMessage)=>void): boolean {
    if (!msg.groupId || !msg.text) return false;
    if (msg.groupId.length > OBSERVER_CONTEXT_MAX_ID_CHARS || msg.messageId.length > OBSERVER_CONTEXT_MAX_ID_CHARS) {
      return false;
    }
    const receivedAt = Number.isFinite(msg.receivedAt) ? Math.min(msg.receivedAt, nowMs) : nowMs;
    if (receivedAt < nowMs - this.ttlMs) return false;
    const clampedEventTime = Math.min(
      nowMs + OBSERVER_CONTEXT_MAX_FUTURE_SKEW_MS,
      Math.max(nowMs - this.ttlMs, msg.eventTime),
    );
    const normalized: ObserverGroupContextMessage = {
      ...msg,
      eventTime: clampedEventTime,
      receivedAt,
    };

    let list = this.pruneGroup(normalized.groupId, nowMs);
    if (!this.groups.has(normalized.groupId)) {
      if (this.groups.size >= this.maxGroups) {
        const oldestKey = this.groups.keys().next().value;
        if (oldestKey !== undefined) {
          if (this.onDrop) this.groups.get(oldestKey)?.forEach(this.onDrop);
          this.groups.delete(oldestKey);
        }
      }
      list = [];
      this.groups.set(normalized.groupId, list);
    }

    if (list.some((existing) => existing.messageId === normalized.messageId)) {
      return false;
    }

    list.push(normalized);
    list.sort((a, b) => a.eventTime - b.eventTime);
    if (list.length > this.maxPerGroup) {
      const removed = list.splice(0, list.length - this.maxPerGroup);
      if (this.onDrop) removed.forEach(this.onDrop);
    }
    // Refresh insertion order for LRU group eviction
    this.groups.delete(normalized.groupId);
    this.groups.set(normalized.groupId, list);
    if (onStored && list.includes(normalized)) onStored(normalized);
    return true;
  }

  listGroupIds(nowMs: number = Date.now()): string[] {
    const active: string[] = [];
    for (const gid of [...this.groups.keys()]) {
      if (this.pruneGroup(gid, nowMs).length > 0) {
        active.push(gid);
      }
    }
    return active;
  }

  getRecent(options: {
    groupId: string;
    limit?: number;
    beforeMs?: number;
    nowMs?: number;
    excludeText?: string;
    /** When identity links exist, a different member can legitimately repeat this text. */
    excludeUserId?: string;
  }): ObserverGroupContextMessage[] {
    const nowMs = options.nowMs ?? Date.now();
    const limit = Math.max(0, Math.min(this.maxPerGroup, options.limit ?? 6));
    if (limit === 0) return [];
    let list = this.pruneGroup(options.groupId, nowMs);
    if (typeof options.beforeMs === "number") {
      list = list.filter((m) => m.eventTime <= options.beforeMs!);
    }
    const excludeNorm = options.excludeText?.trim();
    if (excludeNorm) {
      // Drop the immediate duplicate of the current @-triggering message if it was just pushed
      list = list.filter((m, idx) => {
        if (idx !== list.length - 1) return true;
        if (options.excludeUserId !== undefined && options.excludeUserId !== m.userId) return true;
        const mNorm = m.text.replace(/@\S+\s*/g, "").trim();
        const curNorm = excludeNorm.replace(/@\S+\s*/g, "").trim();
        // OneBot can supply both the text label and the sticker segment for a
        // single face. Drop only the redundant context copy, not the input.
        const duplicateFace = /^\[[^\[\]]+\]$/.test(curNorm) && mNorm === curNorm + " " + curNorm;
        return !(curNorm && (mNorm === curNorm || duplicateFace) && Math.abs((options.beforeMs ?? nowMs) - m.eventTime) <= 15_000);
      });
    }
    return list.slice(-limit);
  }

  getStats(nowMs: number = Date.now()): { groupCount: number; messageCount: number; groups: string[] } {
    const groups = this.listGroupIds(nowMs);
    let messageCount = 0;
    for (const gid of groups) {
      messageCount += this.groups.get(gid)?.length ?? 0;
    }
    return { groupCount: groups.length, messageCount, groups };
  }
}
