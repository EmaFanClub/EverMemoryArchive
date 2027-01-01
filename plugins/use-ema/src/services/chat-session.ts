import crypto from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";
import * as fs from "node:fs";
import * as path from "node:path";
import type { ActorAudience } from "@prism-shadow/ema-cognition/evidence.js";
import { ActorStore } from "@prism-shadow/ema-transcript/store.js";
import { ActorStoreError as ChatArchiveError, type ActorMessage, type ActorStoreChat } from "@prism-shadow/ema-transcript/reader.js";
import { privateOrigin } from "@prism-shadow/ema-world/settings.js";
import { worldSpeaker } from "@prism-shadow/ema-cognition/speaker.js";
import { inActorTurn } from "@prism-shadow/ema-actor";
import { recordWorldPost } from "@prism-shadow/ema-actor/actions.js";
import { actorQueueKey, assertSafeId, getPersonasDir, toAgentId } from "../shared.js";
import { readActorProfile } from "./persona-store.js";

/**
 * Serializes all foreground actor-session mutations (World inbound batches, defer wakeups,
 * Studio web chat turns/resets, and autonomous idle wakeups) per companion persona so they
 * never race on the same model handle. Device receipts never take this lease.
 */
export function enqueueCompanionTurn<T>(
  personaId: string, fn: () => Promise<T>, personasDir: string, signal?: AbortSignal,
): Promise<T> {
  const directory = path.join(personasDir, assertSafeId(personaId, "persona id"));
  return inActorTurn(actorQueueKey(directory), async () => {
    // Autonomous turns and chat share this queue. The lease also covers overlapping plugin
    // instances during reload; short archive writes remain available for ACKs.
    const file = path.join(directory, ".actor-turn.sqlite");
    const stat = fs.lstatSync(file, { throwIfNoEntry:false });
    if (stat && (!stat.isFile() || stat.nlink !== 1)) throw new ChatArchiveError("unavailable");
    const lease = new DatabaseSync(file);
    try {
      for (;;) {
        try { lease.exec("BEGIN IMMEDIATE"); break; }
        catch (err) {
          if ((err as {errcode?:number}).errcode !== 5) throw err; // SQLITE_BUSY
          await delay(40, undefined, { signal });
        }
      }
      signal?.throwIfAborted();
      return await fn();
    } finally { lease.close(); }
  }, signal);
}

export interface PersonaChatMessage extends ActorMessage {
  id: string;
  action?: string;
  delivery?: import("../companion-contract.js").Delivery;
  worldReceipt?: import("@prism-shadow/ema-world/scene").ActionReceipt & { label?: string };
}

export { ChatArchiveError };
export type PersonaChatSession = ActorStoreChat<PersonaChatMessage>;

export function chatStore(directory: string) {
  return new ActorStore<PersonaChatMessage>(directory);
}

function emptyArchive(id: string, displayName: string): PersonaChatSession {
  return {
    personaId:id, agentId:toAgentId(id), title:`与 ${displayName} 对话`,
    updatedAt:new Date().toISOString(), messages:[],
  };
}

function emptyChat(personaId: string, personasDir: string) {
  const id = assertSafeId(personaId, "persona id");
  return emptyArchive(id, readActorProfile(path.join(personasDir, id)).charName);
}

export function readSavedChat(
  personaId: string,
  personasDir: string,
): PersonaChatSession | undefined {
  const safeId = assertSafeId(personaId, "persona id");
  return chatStore(path.join(personasDir, safeId)).read();
}

export function getPersonaChatState(
  personaId: string,
  personasDir = getPersonasDir(),
): PersonaChatSession {
  return readSavedChat(personaId, personasDir) ?? emptyChat(personaId, personasDir);
}

// A display label is not proof of identity. Never write it into the actor's log.
function studioChannel(world: string, channel: string) {
  if (world === "qqbot")
    return channel.startsWith("qqbot:group:") ? "QQ 群聊" : channel.startsWith("qqbot:c2c:") ? "QQ 私聊" : "QQ";
  return world === "web" ? "网页" : world === "bilibili" ? "哔哩哔哩" : world === "channel" ? "频道" : "外部";
}

export function studioSource(m: PersonaChatMessage) {
  const world = typeof m.world === "string" ? m.world : "";
  const channel = typeof m.channel === "string" ? m.channel : "";
  const origin = privateOrigin(world, channel);
  if (origin || (!world && !channel && m.speaker === "player" && (!m.senderId || m.senderId === "player"))) {
    return { source: origin === "hd0" ? "Room" : origin === "webui" ? "工坊" : "本地对话" };
  }
  const sender = typeof m.senderId === "string" ? m.senderId : undefined;
  const name = worldSpeaker(world, channel, sender, m.senderName);
  const source = studioChannel(channel.startsWith("qqbot:") ? "qqbot" : world, channel);
  return { name, source };
}

export function studioChat(chat: PersonaChatSession) {
  const messages = chat.messages.map(m => {
    if (m.role === "companion") {
      // A confirmed post carries both fields. Never infer its audience from a nearby letter.
      const { world, channel } = m;
      const destination = m.speaker === chat.personaId && typeof world === "string" && world &&
        typeof channel === "string" && channel && !privateOrigin(world, channel)
        ? studioChannel(world, channel) : undefined;
      return { ...m, destination };
    }
    if (m.role !== "user") return m;
    const byline = studioSource(m);
    return byline.name ? { ...m, byline } : m;
  });
  const { personaId, agentId, title, updatedAt } = chat;
  return { personaId, agentId, title, updatedAt, messages };
}

export function readStudioChat(id: string, personasDir: string, previous?: string) {
  const store = chatStore(path.join(personasDir, id));
  const headers = { "Cache-Control": "private, no-store", ETag: "" };
  const unchanged = (version: string) => {
    headers.ETag = 'W/"' + crypto.hash("sha256", version) + '"';
    return headers.ETag === previous;
  };
  let chat = store.read(unchanged);
  if (!chat && !headers.ETag) {
    chat = emptyChat(id, personasDir);
    if (unchanged(JSON.stringify([store.instance, id, chat.title]))) chat = undefined;
  }
  return chat ? { status: 200, headers, body: { success: true, chat: studioChat(chat) } } : { status: 304, headers };
}

export function actorArchive(id: string, personasDir: string, displayName?: string) {
  const directory = path.join(personasDir, assertSafeId(id, "persona id"));
  return chatStore(directory).recover().read() ?? emptyArchive(id, displayName ?? readActorProfile(directory).charName);
}

/** Snapshot the chat generation before handing a draft to the device. This is
 * the existing conversation, not a second transcript. Never write a user turn,
 * a draft, or an unacknowledged send; never roll back a newer chat on ACK. */
export function prepareWorldDelivery(personaDir: string, { world, channel }: ActorAudience) {
  const store = chatStore(personaDir).recover();
  const id = assertSafeId(path.basename(personaDir), "persona id");
  const started = store.head() ?? emptyArchive(id, readActorProfile(personaDir).charName);
  return (confirmed: boolean, at: number, receipt: string, text: string) => {
    if (confirmed) recordWorldPost(store, started, { world, channel, messageId:receipt, text, sentAtMs:at });
  };
}

export function resetPersonaChatState(
  personaId: string,
  personasDir = getPersonasDir(),
): PersonaChatSession {
  const safeId = assertSafeId(personaId, "persona id");
  const store = chatStore(path.join(personasDir, safeId));
  const seed = emptyChat(safeId, personasDir);
  seed.resetId = crypto.randomUUID();
  store.reset(seed);
  return seed;
}
