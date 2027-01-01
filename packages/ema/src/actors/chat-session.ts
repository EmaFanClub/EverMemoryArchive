import crypto from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";
import * as fs from "node:fs";
import * as path from "node:path";
import type { ActorAudience } from "@prism-shadow/ema-cognition/evidence.js";
import { ActorStore } from "@prism-shadow/ema-transcript/store.js";
import { ActorStoreError as ChatArchiveError, type ActorMessage, type ActorStoreChat } from "@prism-shadow/ema-transcript/reader.js";
import { inActorTurn } from "@prism-shadow/ema-actor";
import { recordWorldPost } from "@prism-shadow/ema-actor/actions.js";
import { readActorProfile } from "@prism-shadow/ema-persona/card.js";
import { getPersonasDir } from "../environment.js";
import { actorQueueKey, assertSafeId, toAgentId } from "../shared.js";

export function chatDirectory(personaId: string, personasDir: string) {
  return path.join(personasDir, assertSafeId(personaId, "persona id"));
}

/**
 * Serializes all foreground actor-session mutations (World inbound batches, defer wakeups,
 * Studio web chat turns/resets, and autonomous idle wakeups) per companion persona so they
 * never race on the same model handle. Device receipts never take this lease.
 */
export function enqueueCompanionTurn<T>(
  personaId: string, fn: () => Promise<T>, personasDir: string, signal?: AbortSignal,
): Promise<T> {
  const directory = chatDirectory(personaId, personasDir);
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
  delivery?: import("../management/companion.js").Delivery;
  worldReceipt?: import("@prism-shadow/ema-world/scene").ActionReceipt & { label?: string };
}

export { ChatArchiveError };
export type PersonaChatSession = ActorStoreChat<PersonaChatMessage>;

export function chatStore(directory: string) {
  return new ActorStore<PersonaChatMessage>(directory);
}

export function emptyChat(directory: string, displayName = readActorProfile(directory).charName): PersonaChatSession {
  const id = path.basename(directory);
  return {
    personaId:id, agentId:toAgentId(id), title:`与 ${displayName} 对话`,
    updatedAt:new Date().toISOString(), messages:[],
  };
}

export function getPersonaChatState(
  personaId: string,
  personasDir = getPersonasDir(),
): PersonaChatSession {
  const directory = chatDirectory(personaId, personasDir);
  return chatStore(directory).read() ?? emptyChat(directory);
}

/** Snapshot the chat generation before handing a draft to the device. This is
 * the existing conversation, not a second transcript. Never write a user turn,
 * a draft, or an unacknowledged send; never roll back a newer chat on ACK. */
export function prepareWorldDelivery(personaDir: string, { world, channel }: ActorAudience) {
  const store = chatStore(personaDir).recover();
  assertSafeId(path.basename(personaDir), "persona id");
  const started = store.head() ?? emptyChat(personaDir);
  return (confirmed: boolean, at: number, receipt: string, text: string) => {
    if (confirmed) recordWorldPost(store, started, { world, channel, messageId:receipt, text, sentAtMs:at });
  };
}

export function resetPersonaChatState(
  personaId: string,
  personasDir = getPersonasDir(),
): PersonaChatSession {
  const store = chatStore(chatDirectory(personaId, personasDir));
  const seed = emptyChat(store.directory);
  seed.resetId = crypto.randomUUID();
  store.reset(seed);
  return seed;
}
