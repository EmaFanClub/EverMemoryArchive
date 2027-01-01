import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";
import * as fs from "node:fs";
import * as path from "node:path";
import type { ActorAudience } from "@prism-shadow/ema-cognition/evidence.js";
import { ActorStore } from "@prism-shadow/ema-transcript/store.js";
import { ActorReader, ActorStoreError, type ActorStoreMessage, type ActorStoreChat } from "@prism-shadow/ema-transcript/reader.js";
import { inActorTurn } from "./session.js";
import { recordWorldPost } from "./actions.js";
import { readActorProfile } from "@prism-shadow/ema-persona/card.js";
import { getPersonasDir } from "@prism-shadow/ema-penguin/project.js";
import { actorQueueKey, toAgentId } from "@prism-shadow/ema-penguin/paths.js";
import { assertSafeId } from "@prism-shadow/ema-core/config.js";

function chatDirectory(personaId: string, personasDir: string) {
  return path.join(personasDir, assertSafeId(personaId, "persona id"));
}

/** All foreground turns and resets share this lease; device ACKs never wait on it. */
export function enqueueCompanionTurn<T>(
  personaId: string, fn: () => Promise<T>, personasDir: string, signal?: AbortSignal,
): Promise<T> {
  const directory = chatDirectory(personaId, personasDir);
  return inActorTurn(actorQueueKey(directory), async () => {
    // Autonomous turns and chat share this queue. The lease also covers overlapping plugin
    // instances during reload; short archive writes remain available for ACKs.
    const file = path.join(directory, ".actor-turn.sqlite");
    const stat = fs.lstatSync(file, { throwIfNoEntry:false });
    if (stat && (!stat.isFile() || stat.nlink !== 1)) throw new ActorStoreError("unavailable");
    using lease = new DatabaseSync(file);
    for (;;) {
      try { lease.exec("BEGIN IMMEDIATE"); break; }
      catch (err) {
        if (!err || typeof err !== "object" || !("errcode" in err) || err.errcode !== 5) throw err; // SQLITE_BUSY
        await delay(40, undefined, { signal });
      }
    }
    signal?.throwIfAborted();
    return await fn();
  }, signal);
}

export interface PersonaChatMessage extends ActorStoreMessage {
  action?: string;
  delivery?: import("@prism-shadow/ema-transcript/bubble.js").Delivery;
  worldReceipt?: import("@prism-shadow/ema-world/scene").ActionReceipt & { label?: string };
}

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

export function getPersonaChatState(id: string, personasDir?: string): PersonaChatSession;
export function getPersonaChatState(id: string, personasDir: string, unchanged: (version: string) => boolean): PersonaChatSession | undefined;
export function getPersonaChatState(id: string, personasDir = getPersonasDir(), unchanged?: (version: string) => boolean) {
  const reader = new ActorReader<PersonaChatMessage>(chatDirectory(id, personasDir));
  let skipped = false;
  const chat = reader.read(unchanged && (version => skipped = unchanged(version)));
  if (chat || skipped) return chat;
  const empty = emptyChat(reader.directory);
  return unchanged?.(JSON.stringify([reader.instance, empty.personaId, empty.title])) ? undefined : empty;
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

export function resetChat(id: string, personasDir: string) {
  return enqueueCompanionTurn(id, async () => resetPersonaChatState(id, personasDir), personasDir);
}

export function resetPersonaChatState(personaId: string, personasDir = getPersonasDir()): PersonaChatSession {
  const store = chatStore(chatDirectory(personaId, personasDir));
  const seed = { ...emptyChat(store.directory), resetId: randomUUID() };
  store.reset(seed);
  return seed;
}
