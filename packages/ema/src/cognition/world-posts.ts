export interface WorldPost {
  callId?: string;
  world: string;
  channel?: string;
  messageId: string;
  text: string;
}

/** Validate the IDs a World returned, never the text a caller requested. */
export function acknowledgedMessageIds(value: unknown, world: string, channel?: string, requested = Infinity): string[] {
  if (!value || typeof value !== "object") return [];
  const ack = value as Record<string, unknown>;
  if ((ack.ok ?? ack.success) !== true || ack.success === false ||
      (ack.world !== undefined && ack.world !== world) ||
      (ack.channelId !== undefined && ack.channelId !== channel)) return [];
  const idFrom = (v: unknown) => v && typeof v === "object" ? (v as { id?: unknown }).id : undefined;
  const ids = Array.isArray(ack.messageIds) ? ack.messageIds : [idFrom(ack.result) ?? ack.messageId ?? idFrom(ack.item)];
  // A batch can have a confirmed prefix and a blocked or uncertain tail. A single post cannot.
  if (ids.length > requested || requested === 1 && (ack.blocked || ack.uncertain)) return [];
  const count = ack.sentCount ?? 1;
  if (typeof count !== "number" || !Number.isSafeInteger(count) || count < 1 || count > ids.length) return [];
  const sent = ids.slice(0, count);
  return sent.every(id => typeof id === "string" && id.trim()) && new Set(sent).size === count ? sent : [];
}
