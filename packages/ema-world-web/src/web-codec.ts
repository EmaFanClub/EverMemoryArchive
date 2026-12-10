/**
 * @penguinharness/ema-world-web - Inbound Payload & Outbound Interact Argument Codecs
 */

import type {
  WebAvatarTrigger,
  WebInboundEventPayload,
  WebOutboundModality,
  WebUiCard,
} from "./types.js";

export function normalizeWebPartId(id: string): string {
  const clean = id.trim();
  if (clean.startsWith("web:session:")) return clean;
  if (clean.startsWith("web:chatroom:")) return `web:session:${clean.replace(/^web:chatroom:/, "")}`;
  if (clean.startsWith("chatroom:")) return `web:session:${clean.replace(/^chatroom:/, "")}`;
  if (clean.startsWith("web:")) return `web:session:${clean.replace(/^web:/, "")}`;
  return `web:session:${clean}`;
}

export function normalizeWebChannelId(id: string): string {
  const clean = id.trim();
  if (clean.startsWith("web:chatroom:")) return clean;
  if (clean.startsWith("web:session:")) return `web:chatroom:${clean.replace(/^web:session:/, "")}`;
  if (clean.startsWith("chatroom:")) return `web:chatroom:${clean.replace(/^chatroom:/, "")}`;
  if (clean.startsWith("web:")) return `web:chatroom:${clean.replace(/^web:/, "")}`;
  return `web:chatroom:${clean}`;
}

export function extractWebSessionId(partOrChannelId: string): string {
  return partOrChannelId
    .replace(/^web:session:/, "")
    .replace(/^web:chatroom:/, "")
    .replace(/^chatroom:/, "")
    .replace(/^web:/, "");
}

export function normalizeWebInboundContent(payload: WebInboundEventPayload): {
  content: string;
  extraMetadata: Record<string, unknown>;
} {
  let content = "";
  const extraMetadata: Record<string, unknown> = {
    modality: payload.modality,
    ...(payload.metadata || {}),
  };

  switch (payload.modality) {
    case "chat": {
      content = (payload.text || "").trim();
      if (!content) throw new Error("Empty text content for chat modality");
      break;
    }
    case "touch": {
      const touch = payload.touch;
      if (!touch || !touch.part || !touch.gesture) {
        throw new Error("Touch modality requires touch.part and touch.gesture");
      }
      content = payload.text?.trim() || `[Touch: ${touch.gesture} on ${touch.part}]`;
      extraMetadata.touch = touch;
      break;
    }
    case "telemetry": {
      const tel = payload.telemetry;
      if (!tel) throw new Error("Telemetry modality requires telemetry payload object");
      extraMetadata.telemetry = tel;
      const parts: string[] = [];
      if (tel.visibility) parts.push(`visibility=${tel.visibility}`);
      if (tel.windowFocus) parts.push(`focus=${tel.windowFocus}`);
      if (tel.idleState) {
        parts.push(
          `idle=${tel.idleState}${tel.idleDurationMs ? ` (${tel.idleDurationMs}ms)` : ""}`,
        );
      }
      if (tel.activeTab) parts.push(`tab=${tel.activeTab}`);
      content = payload.text?.trim() || `[Telemetry: ${parts.join(", ") || "heartbeat"}]`;
      break;
    }
    default:
      throw new Error(`Unsupported web inbound modality: ${String(payload.modality)}`);
  }

  return { content, extraMetadata };
}

export interface ParsedWebInteractCall {
  targetSessionOrPart: string;
  eventType: WebOutboundModality;
  token?: string;
  fullText?: string;
  expression?: WebAvatarTrigger;
  card?: WebUiCard;
  parentItemId?: string;
  data?: unknown;
}

export function parseWebInteractArgs(id: string, args: unknown[]): ParsedWebInteractCall {
  let targetSessionOrPart = id;
  let eventType: WebOutboundModality = "reply";
  let token: string | undefined;
  let fullText: string | undefined;
  let expression: WebAvatarTrigger | undefined;
  let card: WebUiCard | undefined;
  let parentItemId: string | undefined;
  let data: unknown;

  const normAction = id.trim().toLowerCase();
  if (normAction === "message.post" || normAction === "message.reply") {
    const payload = (args[0] && typeof args[0] === "object" ? args[0] : {}) as Record<
      string,
      unknown
    >;
    targetSessionOrPart = String(payload.channelId ?? payload.sessionId ?? "default");
    fullText = String(payload.message ?? payload.content ?? payload.text ?? "");
    if (typeof payload.parentItemId === "string") parentItemId = payload.parentItemId;
    eventType = "reply";
  } else if (args.length > 0) {
    const first = args[0];
    if (typeof first === "string") {
      switch (first) {
        case "stream_start":
          eventType = "stream_start";
          break;
        case "token":
        case "stream_token":
          eventType = "token";
          token = typeof args[1] === "string" ? args[1] : String(args[1] ?? "");
          break;
        case "stream_end":
          eventType = "stream_end";
          if (typeof args[1] === "string") fullText = args[1];
          break;
        case "reply":
        case "message.post":
        case "message.reply":
          eventType = "reply";
          if (typeof args[1] === "string") {
            fullText = args[1];
          } else if (typeof args[1] === "object" && args[1] !== null) {
            const p = args[1] as Record<string, unknown>;
            fullText = String(p.message ?? p.content ?? p.text ?? "");
            if (typeof p.parentItemId === "string") parentItemId = p.parentItemId;
          } else {
            fullText = String(args[1] ?? "");
          }
          break;
        case "expression":
          eventType = "expression";
          if (typeof args[1] === "object" && args[1] !== null) {
            expression = args[1] as WebAvatarTrigger;
          }
          break;
        case "card":
          eventType = "card";
          if (typeof args[1] === "object" && args[1] !== null) {
            card = args[1] as WebUiCard;
          }
          break;
        default:
          eventType = "reply";
          fullText = first;
          break;
      }
    } else if (typeof first === "object" && first !== null) {
      const obj = first as Record<string, unknown>;
      const ALLOWED_MODALITIES = new Set<WebOutboundModality>([
        "stream_start",
        "token",
        "stream_end",
        "reply",
        "expression",
        "card",
        "system",
      ]);
      if (typeof obj.type === "string" && ALLOWED_MODALITIES.has(obj.type as WebOutboundModality)) {
        eventType = obj.type as WebOutboundModality;
      }
      if (typeof obj.token === "string") token = obj.token;
      if (typeof obj.fullText === "string") fullText = obj.fullText;
      else if (typeof obj.text === "string") fullText = obj.text;
      else if (typeof obj.message === "string") fullText = obj.message;
      else if (typeof obj.content === "string") fullText = obj.content;
      if (typeof obj.parentItemId === "string") parentItemId = obj.parentItemId;
      if (obj.expression && typeof obj.expression === "object") {
        expression = obj.expression as WebAvatarTrigger;
      }
      if (obj.card && typeof obj.card === "object") {
        card = obj.card as WebUiCard;
      }
      data = obj.data;
    }
  }

  return {
    targetSessionOrPart,
    eventType,
    token,
    fullText,
    expression,
    card,
    parentItemId,
    data,
  };
}
