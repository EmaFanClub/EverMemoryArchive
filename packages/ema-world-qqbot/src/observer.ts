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

import type { StoredObserverFace } from "@prism-shadow/EverMemoryArchive";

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

function normalizeUrl(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (trimmed.startsWith("//")) return `https:${trimmed}`;
  if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) return trimmed;
  return undefined;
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
  const items = Array.isArray(obj.faces) ? obj.faces : [obj];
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
