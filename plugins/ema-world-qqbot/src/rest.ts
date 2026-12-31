/**
 * @penguinharness/ema-world-qqbot - Official QQ Bot REST Client
 *
 * Supports official v2 C2C and Group endpoints (`/v2/users/{openid}/messages`,
 * `/v2/groups/{group_openid}/messages`, `/files` media upload, and `/gateway`).
 */

import type { EmaAttachment, StoredReplyWindow } from "@prism-shadow/EverMemoryArchive/world-sdk";
import {
  QQBOT_PROD_API_BASE,
  QQBOT_SANDBOX_API_BASE,
  type QQBotTokenManager,
} from "./auth.js";

export interface QQBotRestClientOptions {
  auth: QQBotTokenManager;
  sandbox?: boolean;
  apiBaseUrl?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export interface QQBotSendResult {
  id?: string;
  timestamp?: string | number;
  raw: Record<string, unknown>;
}

export interface QQBotUploadedMedia {
  file_uuid?: string;
  file_info: string;
  ttl?: number;
}

export const QQBOT_MAX_MEDIA_BYTES = 5 * 1024 * 1024;
const QQBOT_MAX_BASE64_CHARS = Math.ceil(QQBOT_MAX_MEDIA_BYTES / 3) * 4;
const BASE64_STRICT_RE = /^[A-Za-z0-9+/]+={0,2}$/;
export const QQ_ID_SEGMENT_RE = /^[A-Za-z0-9_.:-]{1,128}$/;

export function assertValidQQPathSegment(value: string, label: string): string {
  const trimmed = value.trim();
  if (
    !trimmed ||
    trimmed === "." ||
    trimmed === ".." ||
    !QQ_ID_SEGMENT_RE.test(trimmed)
  ) {
    throw new Error(`[EMA QQBot REST] Invalid ${label} path segment.`);
  }
  return trimmed;
}

export function validateAttachmentFileName(raw?: unknown): string | undefined {
  if (raw === undefined) return undefined;
  if (typeof raw !== "string") {
    throw new Error("[EMA QQBot REST] attachment.fileName must be a string.");
  }
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (
    trimmed.length > 255 ||
    /[\\/\x00-\x1f\x7f]/.test(trimmed) ||
    trimmed === "." ||
    trimmed === ".."
  ) {
    throw new Error("[EMA QQBot REST] Invalid attachment.fileName.");
  }
  return trimmed;
}

/**
 * Validates standard Base64 strictly without allocating a Buffer or running unbounded regex/trim.
 */
export function validateBase64MediaStrict(raw: unknown): { base64: string; byteLength: number } {
  if (typeof raw !== "string" || raw.length === 0) {
    throw new Error("[EMA QQBot REST] attachment.fileDataBase64 must be a non-empty Base64 string.");
  }
  if (raw.length > QQBOT_MAX_BASE64_CHARS) {
    throw new Error("[EMA QQBot REST] Attachment payload exceeds QQ Bot 5 MiB limit.");
  }
  if (raw.length % 4 !== 0 || !BASE64_STRICT_RE.test(raw)) {
    throw new Error("[EMA QQBot REST] attachment.fileDataBase64 is not valid strict Base64.");
  }
  const padding = raw.endsWith("==") ? 2 : raw.endsWith("=") ? 1 : 0;
  const byteLength = (raw.length / 4) * 3 - padding;
  if (byteLength <= 0) {
    throw new Error("[EMA QQBot REST] attachment.fileDataBase64 decoded to empty payload.");
  }
  if (byteLength > QQBOT_MAX_MEDIA_BYTES) {
    throw new Error("[EMA QQBot REST] Attachment payload exceeds QQ Bot 5 MiB limit.");
  }
  return { base64: raw, byteLength };
}

export interface ValidatedQQBotAttachment {
  readonly kind: EmaAttachment["kind"];
  readonly fileType: number;
  readonly source: "file_data" | "url";
  readonly fileDataBase64?: string;
  readonly url?: string;
  readonly fileName?: string;
  readonly mimeType?: string;
  readonly verifiedByteLength?: number;
}

const VALID_ATTACHMENT_KINDS = new Set(["image", "audio", "video", "file", "sticker"]);

/**
 * Pure local validation of an outbound attachment BEFORE reserving reply windows or calling network.
 * Enforces strict XOR between `fileDataBase64` and `url`, safe `fileName`, and <= 5 MiB size.
 */
export function validateQQBotAttachmentUpload(attachment: EmaAttachment): ValidatedQQBotAttachment {
  if (!attachment || typeof attachment !== "object" || Array.isArray(attachment)) {
    throw new Error("[EMA QQBot REST] Attachment must be an object.");
  }
  if (!VALID_ATTACHMENT_KINDS.has(attachment.kind)) {
    throw new Error("[EMA QQBot REST] Invalid attachment.kind.");
  }
  const hasB64 = attachment.fileDataBase64 !== undefined && attachment.fileDataBase64 !== "";
  const hasUrl = typeof attachment.url === "string" && attachment.url.trim().length > 0;
  if (hasB64 && hasUrl) {
    throw new Error(
      "[EMA QQBot REST] Attachment must specify exactly one of fileDataBase64 or url (not both).",
    );
  }
  if (!hasB64 && !hasUrl) {
    throw new Error(
      "[EMA QQBot REST] Attachment upload requires attachment.fileDataBase64 (<= 5 MiB) or a reachable attachment.url.",
    );
  }
  const fileName = validateAttachmentFileName(attachment.fileName);
  const mimeType =
    typeof attachment.mimeType === "string" &&
    attachment.mimeType.trim().length > 0 &&
    attachment.mimeType.trim().length <= 128
      ? attachment.mimeType.trim()
      : undefined;

  if (hasB64) {
    const { base64, byteLength } = validateBase64MediaStrict(attachment.fileDataBase64);
    return {
      kind: attachment.kind,
      fileType: mapAttachmentToFileType(attachment.kind),
      source: "file_data",
      fileDataBase64: base64,
      ...(fileName ? { fileName } : {}),
      ...(mimeType ? { mimeType } : {}),
      verifiedByteLength: byteLength,
    };
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(attachment.url!.trim());
  } catch {
    throw new Error("[EMA QQBot REST] attachment.url must be a valid URL.");
  }
  if (parsedUrl.protocol !== "https:" && parsedUrl.protocol !== "http:") {
    throw new Error("[EMA QQBot REST] attachment.url must use http:// or https://.");
  }
  return {
    kind: attachment.kind,
    fileType: mapAttachmentToFileType(attachment.kind),
    source: "url",
    url: parsedUrl.toString(),
    ...(fileName ? { fileName } : {}),
    ...(mimeType ? { mimeType } : {}),
  };
}

function mapAttachmentToFileType(kind: EmaAttachment["kind"]): number {
  if (kind === "image" || kind === "sticker") return 1;
  if (kind === "video") return 2;
  if (kind === "audio") return 3;
  return 4;
}

export class QQBotRestClient {
  private readonly auth: QQBotTokenManager;
  private readonly apiBaseUrl: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(options: QQBotRestClientOptions) {
    this.auth = options.auth;
    this.apiBaseUrl = (
      options.apiBaseUrl || (options.sandbox ? QQBOT_SANDBOX_API_BASE : QQBOT_PROD_API_BASE)
    ).replace(/\/+$/, "");
    this.timeoutMs = options.timeoutMs ?? 15_000;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  async getGatewayUrl(): Promise<string> {
    const res = await this.requestJson<{ url?: string }>("GET", "/gateway");
    if (!res.url || typeof res.url !== "string") {
      throw new Error("[EMA QQBot REST] /gateway did not return a WebSocket url.");
    }
    return res.url;
  }

  async uploadMedia(
    scope: "users" | "groups",
    targetOpenId: string,
    attachment: EmaAttachment,
  ): Promise<QQBotUploadedMedia> {
    const safeTarget = assertValidQQPathSegment(targetOpenId, "targetOpenId");
    const validated = validateQQBotAttachmentUpload(attachment);
    const encodedId = encodeURIComponent(safeTarget);
    const payload: Record<string, unknown> = {
      file_type: validated.fileType,
      srv_send_msg: false,
    };

    if (validated.source === "file_data") {
      payload.file_data = validated.fileDataBase64;
    } else {
      payload.url = validated.url;
    }
    if (validated.fileName) {
      payload.file_name = validated.fileName;
    }

    const data = await this.requestJson<QQBotUploadedMedia>(
      "POST",
      `/v2/${scope}/${encodedId}/files`,
      payload,
    );
    if (!data || typeof data.file_info !== "string" || !data.file_info.trim()) {
      throw new Error("[EMA QQBot REST] /files upload succeeded without file_info.");
    }
    return data;
  }

  async recallC2CMessage(openid: string, messageId: string): Promise<void> {
    const encodedId = encodeURIComponent(assertValidQQPathSegment(openid, "openid"));
    const encodedMsgId = encodeURIComponent(assertValidQQPathSegment(messageId, "messageId"));
    await this.requestJson<Record<string, unknown>>(
      "DELETE",
      `/v2/users/${encodedId}/messages/${encodedMsgId}`,
      undefined,
      false,
      { allowEmptyBody: true },
    );
  }

  async recallGroupMessage(groupOpenid: string, messageId: string): Promise<void> {
    const encodedId = encodeURIComponent(assertValidQQPathSegment(groupOpenid, "groupOpenid"));
    const encodedMsgId = encodeURIComponent(assertValidQQPathSegment(messageId, "messageId"));
    await this.requestJson<Record<string, unknown>>(
      "DELETE",
      `/v2/groups/${encodedId}/messages/${encodedMsgId}`,
      undefined,
      false,
      { allowEmptyBody: true },
    );
  }

  async sendC2CMessage(
    openid: string,
    content: string,
    replyWindow?: StoredReplyWindow | null,
    attachment?: EmaAttachment | null,
  ): Promise<QQBotSendResult> {
    return await this.sendScopedMessage("users", openid, content, replyWindow, attachment);
  }

  async sendGroupMessage(
    groupOpenid: string,
    content: string,
    replyWindow?: StoredReplyWindow | null,
    attachment?: EmaAttachment | null,
  ): Promise<QQBotSendResult> {
    return await this.sendScopedMessage("groups", groupOpenid, content, replyWindow, attachment);
  }

  private async sendScopedMessage(
    scope: "users" | "groups",
    targetOpenId: string,
    content: string,
    replyWindow?: StoredReplyWindow | null,
    attachment?: EmaAttachment | null,
  ): Promise<QQBotSendResult> {
    const safeTarget = assertValidQQPathSegment(targetOpenId, "targetOpenId");
    const encodedId = encodeURIComponent(safeTarget);
    const body: Record<string, unknown> = {
      content,
      msg_type: 0,
    };

    if (attachment) {
      const uploaded = await this.uploadMedia(scope, safeTarget, attachment);
      body.msg_type = 7;
      body.media = { file_info: uploaded.file_info };
      // Tencent QQ Bot API forbids non-empty text content on native SILK voice bubbles (file_type=3).
      if (attachment.kind === "audio") {
        body.content = "";
      }
    }

    if (replyWindow) {
      body.msg_id = replyWindow.msgId;
      body.msg_seq = replyWindow.msgSeq;
    }

    const raw = await this.requestJson<Record<string, unknown>>(
      "POST",
      `/v2/${scope}/${encodedId}/messages`,
      body,
    );
    const platformId = typeof raw?.id === "string" ? raw.id.trim() : "";
    if (!platformId) {
      throw new Error("[EMA QQBot REST] /messages response missing positive platform message id.");
    }
    return {
      id: platformId,
      timestamp:
        typeof raw.timestamp === "string" || typeof raw.timestamp === "number"
          ? raw.timestamp
          : undefined,
      raw,
    };
  }

  private async requestJson<T>(
    method: "GET" | "POST" | "DELETE",
    routePath: string,
    body?: Record<string, unknown>,
    retriedAuth = false,
    options: { allowEmptyBody?: boolean } = {},
  ): Promise<T> {
    const { accessToken } = await this.auth.getAccessToken();
    const url = `${this.apiBaseUrl}${routePath}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const headers: Record<string, string> = {
        Authorization: `QQBot ${accessToken}`,
      };
      if (body !== undefined) {
        headers["Content-Type"] = "application/json";
      }

      const res = await this.fetchImpl(url, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });

      if (res.status === 401 && !retriedAuth) {
        res.body?.cancel().catch(() => {});
        this.auth.invalidate(accessToken);
        return await this.requestJson<T>(method, routePath, body, true, options);
      }

      if (!res.ok) {
        const errText = await res.text().catch(() => "");
        throw new Error(
          `[EMA QQBot REST] ${method} ${routePath} failed (HTTP ${res.status}): ${errText || res.statusText}`,
        );
      }

      if (res.status === 204) {
        if (options.allowEmptyBody) {
          return {} as T;
        }
        throw new Error(`[EMA QQBot REST] ${method} ${routePath} returned unexpected HTTP 204.`);
      }
      const rawText = await res.text();
      if (!rawText.trim()) {
        if (options.allowEmptyBody) {
          return {} as T;
        }
        throw new Error(`[EMA QQBot REST] ${method} ${routePath} returned empty response body.`);
      }
      return JSON.parse(rawText) as T;
    } finally {
      clearTimeout(timer);
    }
  }
}

export function createQQBotRestClient(options: QQBotRestClientOptions): QQBotRestClient {
  return new QQBotRestClient(options);
}
