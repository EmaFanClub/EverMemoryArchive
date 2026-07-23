import type { ActorChatResponse } from "../actor";
import type { Channel } from "./base";
import { resolveSession } from "./utils";

export interface WechatHttpChannelOptions {
  baseUrl: string;
  token: string;
}

interface WechatSendTextResponse {
  ok?: boolean;
  data?: unknown;
  error?: unknown;
  msgId?: string | number;
}

/**
 * HTTP-based personal WeChat bridge channel.
 *
 * The bridge is expected to expose a POST /message/send-text endpoint accepting:
 * { to, type, text, token? }.
 */
function normalizeWechatReplyText(reply: ActorChatResponse["ema_reply"]): string {
  if (reply.kind === "text") {
    return reply.content.trim();
  }
  if (reply.kind === "sticker") {
    return "[表情]";
  }
  if (reply.kind === "image") {
    return "[图片]";
  }
  return "";
}

export class WechatHttpChannel implements Channel {
  readonly name = "wechat";

  constructor(private readonly options: WechatHttpChannelOptions) {}

  async send(response: ActorChatResponse): Promise<void> {
    const sessionInfo = resolveSession(response.session);
    if (!sessionInfo || sessionInfo.channel !== this.name) {
      return;
    }
    const text = normalizeWechatReplyText(response.ema_reply);
    if (!text) {
      return;
    }

    const endpoint = `${this.options.baseUrl.replace(/\/+$/u, "")}/message/send-text`;
    console.info("[wechat-channel] send text", {
      actorId: response.actorId,
      conversationId: response.conversationId,
      session: response.session,
      to: sessionInfo.uid,
      type: sessionInfo.type,
    });
    const res = await fetch(endpoint, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(this.options.token ? { authorization: `Bearer ${this.options.token}` } : {}),
      },
      body: JSON.stringify({
        to: sessionInfo.uid,
        type: sessionInfo.type,
        text,
        ...(this.options.token ? { token: this.options.token } : {}),
      }),
    });

    if (!res.ok) {
      throw new Error(`WeChat bridge send failed: HTTP ${res.status}`);
    }

    const payload = (await res.json().catch(() => ({}))) as WechatSendTextResponse;
    if (payload.ok === false) {
      throw new Error(
        `WeChat bridge send failed: ${JSON.stringify(payload.error ?? payload)}`,
      );
    }
    console.info("[wechat-channel] send accepted", {
      actorId: response.actorId,
      conversationId: response.conversationId,
      session: response.session,
    });
  }
}
