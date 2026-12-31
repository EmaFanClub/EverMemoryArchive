export interface WorldPost {
  callId?: string;
  world: string;
  channel?: string;
  messageId: string;
  /** Local time of the World acknowledgement, absent in older traces. */
  sentAtMs?: number;
  text: string;
}

/** One hand-off. Only an explicit refusal is safe to treat as not sent.
 * A pinned device also needs the World to echo its channel and confirm ok. */
export function postReceipt(value: unknown, world: string, channel: string,
  { explicit, previous }: { explicit?: boolean; previous?: readonly string[] } = {}) {
  const ack = value as { ok?: boolean; blocked?: boolean; channelId?: string } | undefined;
  if (ack?.ok === false && ack.blocked === true) return { status: "cancelled" } as const;
  const [id] = acknowledgedMessageIds(value, world, channel, 1);
  if (!id || previous?.includes(id) || explicit && (ack?.ok !== true || ack.channelId === undefined))
    return { status: "uncertain" } as const;
  return { status: "sent", id } as const;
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
