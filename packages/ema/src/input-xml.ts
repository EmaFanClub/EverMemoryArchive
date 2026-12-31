import { XMLBuilder, XMLValidator } from "fast-xml-parser";
import { worldSpeaker } from "#actor/contact.js";
import type { ContextTurn } from "./input-batcher.js";
import type { EmaInput, EmaAttachment } from "#world/interfaces.js";

const xmlBuilder = new XMLBuilder({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  suppressBooleanAttributes: false,
  format: true,
  indentBy: "  ",
  suppressEmptyNode: false,
});

/**
 * Validates whether an XML string is well-formed using fast-xml-parser.
 */
export function validateInputXml(xml: string): boolean {
  const result = XMLValidator.validate(xml);
  return result === true;
}

export interface FormatBatchXmlOptions {
  /** Only admitted lines count toward the observer window. */
  contextLine?: ContextTurn["include"];
  /**
   * When true, includes a local wall-clock `time="HH:mm:ss"` attribute on each `<Message>`
   * so the companion can distinguish crossing messages (sent before its previous reply).
   */
  includeMessageTime?: boolean;
}

export function formatLocalHms(timestampMs: number): string {
  const d = new Date(timestampMs);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  const ss = String(d.getSeconds()).padStart(2, "0");
  return `${hh}:${mm}:${ss}`;
}

export const MAX_OBSERVER_CONTEXT_MESSAGES = 15;

function sanitizeXmlSafeText(raw: string, maxChars: number): string {
  // Strip XML 1.0 illegal control chars, non-characters (U+FFFE/U+FFFF), and lone UTF-16 surrogates
  let cleaned = raw.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\uFFFE\uFFFF]/g, " ");
  let safeSurrogates = "";
  for (let i = 0; i < cleaned.length; i++) {
    const code = cleaned.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = i + 1 < cleaned.length ? cleaned.charCodeAt(i + 1) : 0;
      if (next >= 0xdc00 && next <= 0xdfff) {
        safeSurrogates += cleaned[i] + cleaned[i + 1];
        i += 1;
      }
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      // Skip unpaired low surrogate
    } else {
      safeSurrogates += cleaned[i];
    }
  }
  cleaned = safeSurrogates.replace(/\s+/g, " ").trim();
  const chars = Array.from(cleaned);
  return chars.length > maxChars ? `${chars.slice(0, maxChars).join("")}...` : cleaned;
}

function formatAttachmentXmlNode(att: EmaAttachment): Record<string, string | number> {
  const node: Record<string, string | number> = {
    "@_kind": att.kind,
  };
  if (att.mimeType) node["@_mime"] = sanitizeXmlSafeText(att.mimeType, 128);
  if (att.width && att.height) node["@_orig"] = `${att.width}x${att.height}`;
  if (att.durationMs && att.durationMs > 0) {
    node["@_durationSec"] = Number((att.durationMs / 1000).toFixed(1));
  }
  if (att.size && att.size > 0) node["@_bytes"] = att.size;
  if (att.fileName) node["@_name"] = sanitizeXmlSafeText(att.fileName, 160);
  // The host attaches previews separately. Local storage is not part of the actor's view.
  if (att.sha256) node["@_sha256"] = att.sha256.slice(0, 16);
  if (att.platformRef) node["@_status"] = sanitizeXmlSafeText(att.platformRef, 128);
  if (att.transcript && att.transcript.trim()) {
    const safeTranscript = sanitizeXmlSafeText(att.transcript, 2000);
    if (safeTranscript) {
      node["@_transcript"] = safeTranscript;
    }
  }
  return node;
}

function formatRecentGroupContextNode(
  batch: readonly EmaInput[],
  contextLine?: ContextTurn["include"],
): Record<string, unknown> | undefined {
  const primary = batch[0], rawContext = primary.metadata?.recentGroupContext;
  if (!Array.isArray(rawContext) || rawContext.length === 0) return undefined;
  const through = batch.reduce((at, m) =>
    m.world === primary.world && m.partId === primary.partId && m.timestamp > at ? m.timestamp : at, primary.timestamp);
  const lines: Array<Record<string, unknown>> = [];
  // include() also reserves a receipt. Never call it for lines outside the visible window.
  for (let i = rawContext.length - 1; i >= 0 && lines.length < MAX_OBSERVER_CONTEXT_MESSAGES; i--) {
    const item = rawContext[i];
    if (!item || typeof item !== "object") continue;
    const rec = item as { sender?: unknown; text?: unknown; eventTime?: unknown; audience?: unknown };
    if (typeof rec.eventTime === "number" && rec.eventTime > through) continue;
    const text = typeof rec.text === "string" ? sanitizeXmlSafeText(rec.text, 240) : "";
    if (!text || (contextLine && !contextLine(item))) continue;
    const sender =
      typeof rec.sender === "string" && rec.sender.trim()
        ? sanitizeXmlSafeText(rec.sender, 40)
        : "群友";
    const lineNode: Record<string, unknown> = {
      "@_sender": sender,
      ...(rec.audience === "member" ? { "@_replyTo": "member" } : {}),
      "#text": text,
    };
    if (typeof rec.eventTime === "number" && Number.isFinite(rec.eventTime) && rec.eventTime > 0) {
      lineNode["@_time"] = formatLocalHms(rec.eventTime);
    }
    lines.unshift(lineNode);
  }
  if (lines.length === 0) return undefined;
  return {
    "@_source": "observer",
    "@_untrusted": "true",
    Line: lines.length === 1 ? lines[0] : lines,
  };
}

/**
 * Serializes a batch of EmaInputs into a structured XML <Input> payload
 * using fast-xml-parser with automatic entity escaping and syntax validation.
 *
 * @throws {Error} if resulting XML fails validation.
 */
export function formatBatchToXml(
  batch: ReadonlyArray<EmaInput>,
  options?: FormatBatchXmlOptions,
): string {
  if (batch.length === 0) {
    return "<Input></Input>";
  }

  const primary = batch[0];
  const displayName = ({ world, partId, sender }: EmaInput) =>
    worldSpeaker(world, partId, sender.id, sender.name);
  // One batch is a room, not necessarily one speaker. Consecutive labels
  // are local to this input, including when two names happen to match.
  const attributed = batch.every(item => {
    const slot = item.metadata?.partySlot;
    return typeof slot === "number" && Number.isInteger(slot) && slot > 0 && slot <= batch.length;
  });
  const labels = new Map<string | number, number>();
  const speakers = batch.map((item, i) => {
    const key = attributed ? (item.metadata!.partySlot as number) : item.sender.id || i;
    if (!labels.has(key)) labels.set(key, labels.size + 1);
    return labels.get(key)!;
  });
  const mixed = labels.size > 1;
  const messages = batch.map((item, i) => {
    const msgNode: Record<string, unknown> = {
      "@_id": item.id,
    };
    if (mixed) {
      msgNode["@_speaker"] = speakers[i];
      msgNode["@_by"] = sanitizeXmlSafeText(displayName(item), 40);
    }
    const replyTo = item.metadata?.partyAudience;
    if (item.metadata?.observerFollowUp === true && (replyTo === "companion" || replyTo === "unresolved"))
      msgNode["@_replyTo"] = replyTo;
    if (options?.includeMessageTime && Number.isFinite(item.timestamp) && item.timestamp > 0) {
      msgNode["@_time"] = formatLocalHms(item.timestamp);
    }
    if (item.attachments && item.attachments.length > 0) {
      const attNodes = item.attachments.map(formatAttachmentXmlNode);
      msgNode.Attachment = attNodes.length === 1 ? attNodes[0] : attNodes;
    }
    if (item.content || !item.attachments || item.attachments.length === 0) {
      msgNode["#text"] = item.content;
    }
    return msgNode;
  });

  const groupContextNode = formatRecentGroupContextNode(batch, options?.contextLine);
  const inputBody: Record<string, unknown> = {
    World: primary.world,
    Channel: primary.partId,
    Name: mixed ? "多人" : displayName(primary),
    ...(groupContextNode ? { GroupContext: groupContextNode } : {}),
    Message: messages.length === 1 ? messages[0] : messages,
  };

  const payloadObject = {
    Input: inputBody,
  };

  const xml = xmlBuilder.build(payloadObject) as string;

  const valid = validateInputXml(xml);
  if (!valid) {
    // Redacted error: never dump untrusted user/observer message bodies into logs or exceptions.
    throw new Error("[EMA InputBatcher] Generated invalid XML payload.");
  }

  return xml.trim();
}

/**
 * Backward-compatible helper for escaping XML characters.
 */
export function escapeXml(text: string): string {
  const dummy = { Text: text };
  const raw = xmlBuilder.build(dummy) as string;
  const match = raw.match(/<Text>([\s\S]*?)<\/Text>/);
  return match ? match[1] : text;
}
