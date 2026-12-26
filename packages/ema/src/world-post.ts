import { acknowledgedMessageIds } from "./cognition/world-posts.js";

type RequestWorld = (route: string, init: RequestInit) => Promise<unknown>;
type Confirm = (post: { world: string; channel: string; messageId: string; text: string }) => void | Promise<void>;
type TextPost = { world: string; channel: string; messages: readonly string[]; delayMs?: number };

function confirmedId(ack: unknown, world: string, channel: string, previous: readonly string[] = []) {
  const ids = acknowledgedMessageIds(ack, world, channel);
  if (ids.length !== 1 || previous.includes(ids[0])) throw Error("Unconfirmed message");
  return ids[0];
}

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
  let interruptedByInbound = false, uncertain = false, blocked = false;
  for (const text of messages) {
    if (messageIds.length) {
      if (delay) await new Promise(resolve => setTimeout(resolve, delay));
      if (await target.interrupted()) {
        interruptedByInbound = true;
        break;
      }
    }
    let messageId: string;
    try {
      const ack = await target.send(text) as Record<string, unknown>;
      blocked = ack?.ok === false && ack.blocked === true;
      messageId = confirmedId(ack, world, channel, messageIds);
      if (typeof ack.mode === "string") mode = ack.mode;
    } catch (err) {
      if (target.throwFirst && !messageIds.length) throw err;
      uncertain = !blocked;
      break;
    }
    messageIds.push(messageId);
    await target.onConfirmed?.({ world, channel, messageId, text });
  }
  const sentCount = messageIds.length;
  return {
    ok: sentCount > 0, channelId: channel, mode,
    sentCount, totalCount: messages.length, sentMessages: messages.slice(0, sentCount),
    messageIds, messageId: messageIds.at(-1), interruptedByInbound,
    ...(blocked ? { blocked } : {}),
    ...(uncertain ? { uncertain } : {}),
    ...(sentCount && (blocked || uncertain) ? { partial: true } : {}),
    ...(interruptedByInbound ? { remainingMessages: messages.slice(sentCount) } : {}),
  };
}

function post(request: RequestWorld, path: string, body: Record<string, unknown>) {
  return request(path, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
}

// A channel name alone can belong to several Worlds. Never clear another route's defer.
async function pending(request: RequestWorld, world: string, channel: string, clear: boolean) {
  if (!world || !channel) return [];
  const query = new URLSearchParams({ world, channel });
  if (clear) query.set("clearDefer", "1");
  try {
    const data = await request(`/world/pending?${query}`, { method: "GET" }) as { pendingInbound?: unknown[] };
    return Array.isArray(data?.pendingInbound) ? data.pendingInbound : [];
  } catch {
    return []; // Older hubs may not offer /world/pending.
  }
}

async function send(request: RequestWorld, target: TextPost & {
  path: string; body: Record<string, unknown>; throwFirst?: boolean; onConfirmed?: Confirm;
}) {
  const { world, channel, path, body } = target;
  let pendingInbound: unknown[] = [];
  const result = await sendWorldMessages({
    ...target,
    send: message => post(request, path, { ...body, message }),
    async interrupted() {
      pendingInbound = await pending(request, world, channel, false);
      return pendingInbound.length > 0;
    },
  });
  if (result.sentCount === result.totalCount) pendingInbound = await pending(request, world, channel, true);
  return { ...result, ...(pendingInbound.length ? { pendingInbound } : {}) };
}

/** Only the host selects the route and any device or proactive permission. */
export async function postWorldMessages(request: RequestWorld, target: TextPost & {
  proactive?: boolean; via?: "phone" | "computer"; replyToMsgId?: string;
}, onConfirmed?: Confirm) {
  const { world, channel, delayMs, proactive, via, replyToMsgId } = target;
  const messages = target.messages.map(text => text.trim());
  if (!/^[\w-][\w.-]*$/.test(world) || !channel.trim() || channel.trim() !== channel ||
      !messages.length || messages.some(text => !text)) throw Error("Invalid World post");
  const result = await send(request, {
    world, channel, path: `/world/${world}/actions/message.post`, messages, delayMs, onConfirmed,
    body: { channelId: channel, proactive, via, replyToMsgId },
  });
  return { ...result, world, uncertain: !!result.uncertain };
}

/** Keep the original HTTP shape for CLI single posts (including media/voice) and other actions. */
export async function postWorldAction(request: RequestWorld, path: string, payload: Record<string, unknown>,
  messages: readonly string[], delayMs?: number) {
  const world = path.match(/^\/*world\/([^/?#]+)\//)?.[1] ?? "";
  const channel = typeof payload.channelId === "string" ? payload.channelId.trim() : "";
  const messagePost = /\/actions\/message\.post(?:\?|$)/i.test(path);
  if (messagePost && messages.length > 1) {
    const { delayMs: delay, ...body } = payload;
    return send(request, { world, channel, path, body, messages, throwFirst: true,
      delayMs: delayMs ?? (typeof delay === "number" ? delay : undefined) });
  }
  const result = await post(request, path, payload);
  // Some human CLI actions (e.g. Web) let the adapter select a default channel.
  if (messagePost) confirmedId(result, world, channel || (result as { channelId?: string })?.channelId || "");
  if (result && typeof result === "object") {
    const pendingInbound = await pending(request, world, channel, true);
    if (pendingInbound.length) Object.assign(result, { pendingInbound });
  }
  return result;
}
