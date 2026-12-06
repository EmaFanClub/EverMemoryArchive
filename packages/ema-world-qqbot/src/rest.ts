/**
 * @penguinharness/ema-world-qqbot - Official QQ Bot REST Client
 *
 * Supports official v2 C2C and Group endpoints (`/v2/users/{openid}/messages`,
 * `/v2/groups/{group_openid}/messages`, `/files` media upload, and `/gateway`).
 */

import type { EmaAttachment, StoredReplyWindow } from "@prism-shadow/EverMemoryArchive";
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
    if (!attachment.url) {
      throw new Error("[EMA QQBot REST] Attachment upload requires a reachable attachment.url.");
    }
    const encodedId = encodeURIComponent(targetOpenId);
    const data = await this.requestJson<QQBotUploadedMedia>(
      "POST",
      `/v2/${scope}/${encodedId}/files`,
      {
        file_type: mapAttachmentToFileType(attachment.kind),
        url: attachment.url,
        srv_send_msg: false,
      },
    );
    if (!data.file_info) {
      throw new Error("[EMA QQBot REST] /files upload succeeded without file_info.");
    }
    return data;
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
    const encodedId = encodeURIComponent(targetOpenId);
    const body: Record<string, unknown> = {
      content,
      msg_type: 0,
    };

    if (attachment) {
      const uploaded = await this.uploadMedia(scope, targetOpenId, attachment);
      body.msg_type = 7;
      body.media = { file_info: uploaded.file_info };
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
    return {
      id: typeof raw.id === "string" ? raw.id : undefined,
      timestamp:
        typeof raw.timestamp === "string" || typeof raw.timestamp === "number"
          ? raw.timestamp
          : undefined,
      raw,
    };
  }

  private async requestJson<T>(
    method: "GET" | "POST",
    routePath: string,
    body?: Record<string, unknown>,
    retriedAuth = false,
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
        return await this.requestJson<T>(method, routePath, body, true);
      }

      if (!res.ok) {
        const errText = await res.text().catch(() => "");
        throw new Error(
          `[EMA QQBot REST] ${method} ${routePath} failed (HTTP ${res.status}): ${errText || res.statusText}`,
        );
      }

      return (await res.json()) as T;
    } finally {
      clearTimeout(timer);
    }
  }
}

export function createQQBotRestClient(options: QQBotRestClientOptions): QQBotRestClient {
  return new QQBotRestClient(options);
}
