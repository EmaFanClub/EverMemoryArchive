import { createHash } from "node:crypto";
import {
  createPartyListener,
  type PartyAttention,
  type PartyListener,
} from "@prism-shadow/EverMemoryArchive/world-sdk";
import type { ObserverGroupContextMessage } from "./observer.js";
import type { QQBotWorldConfig } from "./world-helpers.js";

const digest = (parts: string[]) =>
  createHash("sha256").update(JSON.stringify(parts)).digest("hex");

// OneBot reply.data.id belongs to the observer's message space. Do not mix
// official open IDs, names, or strings resembling CQ tags into this index.
function reference(value: unknown): string | null {
  if (typeof value === "number" && !Number.isSafeInteger(value)) return null;
  if (typeof value !== "number" && typeof value !== "string") return null;
  const id = String(value);
  return /^-?[1-9][0-9]{0,19}$/.test(id) ? digest(["msg", id]) : null;
}

function quoted(message: unknown): string | null | undefined {
  if (!Array.isArray(message)) return undefined;
  if (message.length > 32) return null;
  const refs = message.filter((s) => s && typeof s === "object" && s.type === "reply");
  if (!refs.length) return undefined;
  return refs.length === 1 ? reference(refs[0].data?.id) : null;
}

export class QQParty {
  private readonly listener: PartyListener | false;
  private counts = { toCompanion: 0, toOthers: 0, unresolved: 0, stale: 0 };
  constructor(listener: PartyListener | false = createPartyListener()) {
    this.listener = listener;
  }
  private enabled(cfg: QQBotWorldConfig) {
    return Boolean(this.listener && cfg.observerBotUserId?.trim() && cfg.observerUserMap);
  }
  status(cfg: QQBotWorldConfig, context: boolean) {
    return { enabled: context && this.enabled(cfg), ...this.counts };
  }

  // Called only for previously authenticated, mapped group observations.
  // Resolve before indexing the current message so it cannot quote itself.
  observe(
    cfg: QQBotWorldConfig,
    channel: string,
    m: ObserverGroupContextMessage,
    body: unknown,
    now: number,
  ): PartyAttention | undefined {
    if (!this.enabled(cfg) || !this.listener) return;
    const raw = body as Record<string, unknown>;
    const room = digest([channel, m.groupId, cfg.observerBotUserId!]);
    const author = m.userId === cfg.observerBotUserId ? "companion" : "member";
    const key = reference(raw.message_id);
    const reply = quoted(raw.message);
    try {
      const decision =
        author === "member"
          ? this.listener.decide({
              room,
              at: m.eventTime,
              now,
              reply: reply && reply === key ? null : reply,
            })
          : undefined;
      if (key) this.listener.observe({ room, key, at: m.eventTime, now, author });
      return decision;
    } catch {
      // A broken extension must not swallow a genuine input.
      return undefined;
    }
  }
  count(d: PartyAttention) {
    if (d.action === "context") {
      if (d.reason === "stale") this.counts.stale++;
      else this.counts.toOthers++;
    } else if (d.audience === "companion") this.counts.toCompanion++;
    else if (d.audience === "unresolved") this.counts.unresolved++;
  }
  dispose() {
    if (this.listener) this.listener.dispose();
  }
}
