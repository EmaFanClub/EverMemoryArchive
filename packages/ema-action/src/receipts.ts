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
  // A queue may allocate a local ID before delivery. Older platform ACKs have no stage.
  if (ack.stage !== undefined && ack.stage !== "sent" && ack.stage !== "completed") return [];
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

export type Confirm = (post: { world: string; channel: string; messageId: string; text: string }) => void | Promise<void>;
export type TextPost = { world: string; channel: string; messages: readonly string[]; delayMs?: number };

/** One platform hand-off per message. A later failure must not lose or replay a confirmed prefix. */
export async function sendWorldMessages(target: TextPost & {
  send(text: string): Promise<unknown>;
  interrupted(): boolean | Promise<boolean>;
  onConfirmed?: Confirm;
  throwFirst?: boolean;
}) {
  const { world, channel, messages, delayMs = 600 } = target;
  const delay = Number.isFinite(delayMs) ? Math.max(0, Math.min(5000, Math.round(delayMs))) : 600;
  const messageIds: string[] = [];
  let mode: string | undefined;
  let interruptedByInbound = false;
  let failure: "cancelled" | "uncertain" | undefined;
  for (const text of messages) {
    if (messageIds.length) {
      if (delay) await new Promise(resolve => setTimeout(resolve, delay));
      if (await target.interrupted()) {
        interruptedByInbound = true;
        break;
      }
    }
    const throwFirst = target.throwFirst && !messageIds.length;
    let ack: { mode?: unknown } | undefined;
    try {
      ack = await target.send(text) as typeof ack;
    } catch (err) {
      if (throwFirst) throw err;
    }
    const receipt = postReceipt(ack, world, channel, { previous: messageIds });
    if (receipt.status !== "sent") {
      if (throwFirst) throw Error("Unconfirmed message");
      failure = receipt.status;
      break;
    }
    if (typeof ack?.mode === "string") mode = ack.mode;
    messageIds.push(receipt.id);
    await target.onConfirmed?.({ world, channel, messageId: receipt.id, text });
  }
  const sentCount = messageIds.length;
  return {
    ok: sentCount > 0, channelId: channel, mode,
    sentCount, totalCount: messages.length, sentMessages: messages.slice(0, sentCount),
    messageIds, messageId: messageIds.at(-1), interruptedByInbound,
    ...(failure === "cancelled" ? { blocked: true } : {}),
    ...(failure === "uncertain" ? { uncertain: true } : {}),
    ...(sentCount && failure ? { partial: true } : {}),
    ...(interruptedByInbound ? { remainingMessages: messages.slice(sentCount) } : {}),
  };
}
