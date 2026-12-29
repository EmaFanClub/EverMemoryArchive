import crypto from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";
import * as fs from "node:fs";
import * as path from "node:path";
import {
  actorDigest, ActorStore, ActorStoreError as ChatArchiveError, privateOrigin, worldSpeaker,
  type ActorAudience, type ActorMessage, type ActorStoreChat, type EmaGlobalConfig, type WorldPost,
} from "@prism-shadow/EverMemoryArchive";
import {
  assertSafeId,
  getAgentStateDir,
  getPersonasDir,
  toAgentId,
  warnNonFatal,
  type UseEmaRuntimeOptions,
} from "../shared.js";
import { compileAndSyncPersona, readActorGreeting, readActorProfile } from "./persona-store.js";
import { refreshDialoguePrefix } from "./persona-sync.js";
import { resolvePenguinServerConnection } from "./model-catalog.js";

const companionTurnChains = new Map<string, Promise<unknown>>();
const inFlightAgentRegistrations = new Map<string, Promise<void>>();

/**
 * Serializes all foreground actor-session mutations (World inbound batches, defer wakeups,
 * Studio web chat turns/resets, and autonomous idle wakeups) per companion persona so they
 * never race on the same model handle. Device receipts never take this lease.
 */
export function enqueueCompanionTurn<T>(
  personaId: string, fn: () => Promise<T>, personasDir?: string, signal?: AbortSignal,
): Promise<T> {
  const key = (personaId || "").trim() || "__default__";
  const prev = companionTurnChains.get(key) ?? Promise.resolve();
  async function run() {
    signal?.throwIfAborted();
    if (!personasDir) return fn();
    // Autonomous turns and chat share this queue. The lease also covers overlapping plugin
    // instances during reload; short archive writes remain available for ACKs.
    const file = path.join(personasDir, assertSafeId(key,"persona id"), ".actor-turn.sqlite");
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
  }
  // A queued caller may leave immediately. The queue itself always waits
  // for its predecessor, and a started turn owns its lease until it settles.
  return new Promise<T>((resolve, reject) => {
    const cancel = () => reject(signal?.reason);
    if (signal?.aborted) return cancel();
    signal?.addEventListener("abort", cancel, { once:true });
    const tracked = prev.then(async () => {
      signal?.removeEventListener("abort", cancel);
      try { resolve(await run()); }
      catch (error) { reject(error); }
      finally { if (companionTurnChains.get(key) === tracked) companionTurnChains.delete(key); }
    });
    companionTurnChains.set(key, tracked);
  });
}

// Follow the queue, never join it: new foreground work must not wait for a reader.
export async function whenCompanionIdle(id: string) {
  for (let tail = companionTurnChains.get(id); tail; tail = companionTurnChains.get(id)) await tail;
}

export interface PersonaChatMessage extends ActorMessage {
  id: string;
  action?: string;
  delivery?: import("./delivery.js").Delivery;
  worldReceipt?: import("@prism-shadow/EverMemoryArchive").ActionReceipt & { label?: string };
}

export { ChatArchiveError };
export type PersonaChatSession = ActorStoreChat<PersonaChatMessage>;
export type ReceiptLookup = (id: string, legacyId: string, world: string) => boolean;

export function chatStore(directory: string) {
  return new ActorStore<PersonaChatMessage>(directory);
}

function emptyArchive(id: string, displayName: string): PersonaChatSession {
  return {
    personaId:id, agentId:toAgentId(id), title:`与 ${displayName} 对话`,
    updatedAt:new Date().toISOString(), messages:[],
  };
}

function getDefaultChatSeed(personaId: string, personasDir: string): PersonaChatSession {
  const id = assertSafeId(personaId, "persona id");
  const { charName, text } = readActorGreeting(path.join(personasDir, id));
  const chat = emptyArchive(id, charName);
  chat.messages.push({
    id: "msg_greeting_1", role: "companion", speaker: id, text, at: chat.updatedAt,
  });
  return chat;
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
  return readSavedChat(personaId, personasDir) ?? getDefaultChatSeed(personaId, personasDir);
}

// A display label is not proof of identity. Never write it into the actor's log.
export function studioChat(chat: PersonaChatSession) {
  const messages = chat.messages.map(m => {
    if (m.role !== "user" || privateOrigin(m.world, m.channel)) return m;
    const world = typeof m.world === "string" ? m.world : "";
    const channel = typeof m.channel === "string" ? m.channel : "";
    if (!world && !channel && m.speaker === "player" && (!m.senderId || m.senderId === "player")) return m;
    const sender = typeof m.senderId === "string" ? m.senderId : undefined;
    const label = typeof m.senderName === "string" ? m.senderName.trim() : "";
    const name = worldSpeaker(world, channel, sender, /^(?:obs:|\d+$)/i.test(label) ? undefined : label);
    const source = world === "qqbot" || channel.startsWith("qqbot:")
      ? channel.startsWith("qqbot:group:") ? "QQ 群聊" : channel.startsWith("qqbot:c2c:") ? "QQ 私聊" : "QQ"
      : world === "web" ? "网页" : world === "bilibili" ? "哔哩哔哩" : world === "channel" ? "频道" : "外部";
    return { ...m, byline: { name, source } };
  });
  return { ...chat, messages };
}

export function readStudioChat(id: string, personasDir: string, previous?: string) {
  const store = chatStore(path.join(personasDir, id));
  const headers = { "Cache-Control": "private, no-store", ETag: "" };
  const unchanged = (version: string) => {
    headers.ETag = 'W/"' + actorDigest(version) + '"';
    return headers.ETag === previous;
  };
  let chat = store.read(unchanged);
  if (!chat && !headers.ETag) {
    // A synthetic greeting has no stable timestamp and must not create a store.
    chat = getDefaultChatSeed(id, personasDir);
    if (unchanged(JSON.stringify([store.instance, id, chat.title, chat.messages[0].text]))) chat = undefined;
  }
  return chat ? { status: 200, headers, body: { success: true, chat: studioChat(chat) } } : { status: 304, headers };
}

/** The Studio greeting is a presentation default, never a turn by the actor. */
export function actorArchive(id: string, personasDir: string, displayName?: string) {
  const directory = path.join(personasDir, assertSafeId(id, "persona id"));
  return chatStore(directory).recover().read() ?? emptyArchive(id, displayName ?? readActorProfile(directory).charName);
}

/** Both delivery paths use the same receipt identity. Old device IDs did
 * not include the world, so only match them against that world's rows. */
function confirmedSpeech(speaker: string, world: string, channel: string, receipt: string, text: string, at: string) {
  if (!receipt?.trim() || !text?.trim()) return;
  const id = "msg_c_post_" + actorDigest(JSON.stringify([world, channel, receipt]));
  const legacy = "msg_c_life_" + actorDigest(JSON.stringify([channel, receipt]));
  const message: PersonaChatMessage = { id, role:"companion", speaker, world, channel, text, at };
  return { message, legacy };
}

/** Commit one confirmed bubble and, on the first ACK, the incoming batch.
 * Other devices can append between ACKs. Number only this transaction's rows. */
export function recordWorldPost(store: ReturnType<typeof chatStore>, seed: PersonaChatSession,
  post: WorldPost & { channel: string; sentAtMs: number }, incoming?: (chat: PersonaChatSession) => void) {
  const { world, channel, messageId, text, sentAtMs } = post;
  const at = new Date(sentAtMs).toISOString();
  store.update(seed, (chat, confirmed) => {
    const start = chat.messages.length;
    incoming?.(chat);
    const row = confirmedSpeech(chat.personaId, world, channel, messageId, text, at);
    if (row && !confirmed(row.message.id, row.legacy, world)) chat.messages.push(row.message);
    if (chat.messages.length === start) return false;
    for (let i = start; i < chat.messages.length; i++) chat.messages[i].actorTurn = start + 1;
    chat.updatedAt = at;
    return true;
  });
}

/** Snapshot the chat generation before handing a draft to the device. This is
 * the existing conversation, not a second transcript. Never write a user turn,
 * a draft, or an unacknowledged send; never roll back a newer chat on ACK. */
export function prepareWorldDelivery(personaDir: string, { world, channel }: ActorAudience) {
  const store = chatStore(personaDir).recover();
  const id = assertSafeId(path.basename(personaDir), "persona id");
  const started = store.head() ?? emptyArchive(id, readActorProfile(personaDir).charName);
  return (confirmed: boolean, at: number, receipt: string, text: string) => {
    if (!confirmed || !receipt || !text) return;
    const row = confirmedSpeech(id, world, channel, receipt, text, new Date(at).toISOString());
    if (row) store.append(started, row.message, row.legacy);
  };
}

export function resetPersonaChatState(
  personaId: string,
  personasDir = getPersonasDir(),
): PersonaChatSession {
  const safeId = assertSafeId(personaId, "persona id");
  const store = chatStore(path.join(personasDir, safeId));
  const seed = getDefaultChatSeed(safeId, personasDir);
  seed.resetId = crypto.randomUUID();
  store.reset(seed);
  return seed;
}

export async function registerPenguinAgent(
  projectId: string, agentId: string, charName: string, runtime?: UseEmaRuntimeOptions,
) {
  const { baseUrl, token } = resolvePenguinServerConnection(runtime?.dataRoot);
  return fetch(
    `${baseUrl}/api/projects/${encodeURIComponent(projectId)}/agents`,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ agentId, name: charName, defaultPlugins: false }),
      signal: AbortSignal.timeout(4000),
    },
  );
}

export async function ensureRegisteredPenguinAgent(
  personaId: string,
  charName: string,
  personasDir: string,
  globalCfg: EmaGlobalConfig | undefined,
  runtime: UseEmaRuntimeOptions | undefined,
  projectId: string,
): Promise<void> {
  const safeId = assertSafeId(personaId, "persona id");
  const agentId = toAgentId(safeId);
  const flightKey = JSON.stringify([path.resolve(personasDir), projectId, agentId]);
  const existingFlight = inFlightAgentRegistrations.get(flightKey);
  if (existingFlight) {
    return existingFlight;
  }

  const run = (async () => {
    const agentSystemConfigFile =
      globalCfg && path.join(getAgentStateDir(safeId, globalCfg), "system_config.yaml");
    if (!agentSystemConfigFile || !fs.existsSync(agentSystemConfigFile)) {
      // Never delete an existing agent directory (it may contain user memories / AGENTS.md);
      // treat HTTP 409 as already registered instead of deleting an online agent.
      try {
        const createRes = await registerPenguinAgent(projectId, agentId, charName, runtime);
        if (!createRes.ok && createRes.status !== 409) {
          warnNonFatal(
            "chat-session",
            new Error(`Agent registration returned HTTP ${createRes.status} for ${agentId}`),
          );
        }
      } catch (err) {
        warnNonFatal("chat-session", err);
      }
    }

    if (globalCfg) {
      const agentStateDir = getAgentStateDir(safeId, globalCfg);
      fs.mkdirSync(agentStateDir, { recursive: true });
      const agentAgentsMd = path.join(agentStateDir, "AGENTS.md");
      if (!fs.existsSync(agentAgentsMd) || fs.statSync(agentAgentsMd).size === 0) {
        try {
          compileAndSyncPersona(safeId, personasDir, globalCfg);
        } catch (err) {
          warnNonFatal("chat-session", err);
        }
      } else {
        refreshDialoguePrefix(globalCfg, safeId, agentId, path.join(personasDir, safeId), agentAgentsMd, charName);
      }
    }
  })();

  const tracked = run.finally(() => {
    if (inFlightAgentRegistrations.get(flightKey) === tracked) {
      inFlightAgentRegistrations.delete(flightKey);
    }
  });
  inFlightAgentRegistrations.set(flightKey, tracked);
  return tracked;
}
