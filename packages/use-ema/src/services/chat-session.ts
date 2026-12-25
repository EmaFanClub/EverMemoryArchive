import crypto from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";
import * as fs from "node:fs";
import * as path from "node:path";
import type { ActorSession, EmaGlobalConfig } from "@prism-shadow/EverMemoryArchive";
import {
  EMA_WORLD_SKILL_NAME,
  assertSafeId,
  getAgentStateDir,
  getPersonasDir,
  toAgentId,
  warnNonFatal,
  type UseEmaRuntimeOptions,
} from "../shared.js";
import { compileAndSyncPersona, getPersona, readActorProfile } from "./persona-store.js";
import { patchCompanionSystemConfigYaml, refreshDialoguePrefix, syncCompanionWorldSkill } from "./persona-sync.js";
import { resolvePenguinServerConnection } from "./model-catalog.js";

const companionTurnChains = new Map<string, Promise<unknown>>();
const inFlightAgentRegistrations = new Map<string, Promise<void>>();

/**
 * Serializes all foreground actor-session mutations (World inbound batches, defer wakeups,
 * Studio web chat turns/resets, and autonomous idle wakeups) per companion persona so they
 * never race on Penguin's single persistent `actor.session` or `chat-session.json`.
 */
export function enqueueCompanionTurn<T>(
  personaId: string, fn: () => Promise<T>, personasDir?: string, signal?: AbortSignal,
): Promise<T> {
  const key = (personaId || "").trim() || "__default__";
  const prev = companionTurnChains.get(key) ?? Promise.resolve();
  const next = prev.catch(() => {}).then(async () => {
    signal?.throwIfAborted();
    if (!personasDir) return fn();
    // The standalone clock lives in another process. Hold a process-owned
    // SQLite lease across read -> inference -> commit, not a second queue or
    // a pid file. The short archive write lock remains available for real ACKs.
    const file = path.join(personasDir, assertSafeId(key,"persona id"), ".actor-turn.sqlite");
    fileVersion(file);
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
  });
  const tracked = next.catch(() => {}).finally(() => {
    if (companionTurnChains.get(key) === tracked) {
      companionTurnChains.delete(key);
    }
  });
  companionTurnChains.set(key, tracked);
  return next;
}

export interface PersonaChatMessage {
  id: string;
  /** First position (one-based) of this transactional batch. Standalone ACKs have no pair. */
  actorTurn?: number;
  role: "user" | "companion";
  speaker: string;
  os?: string;
  action?: string;
  delivery?: import("./delivery.js").Delivery;
  worldReceipt?: import("@prism-shadow/EverMemoryArchive").ActionReceipt & { label?: string };
  text: string;
  at: string;
  /** Optional World origin metadata for RFC-0001 XML Input serialization. */
  world?: string;
  channel?: string;
  senderId?: string;
  senderName?: string;
}

export interface PersonaChatSession {
  personaId: string;
  /** Rotated only by an explicit reset; absent on legacy archives. */
  resetId?: string;
  agentId: string;
  /** One foreground cursor, regardless of which component opened the turn. */
  actorSession?: ActorSession;
  /** Read-only compatibility for background work on a pre-cursor archive. */
  worldRouteSessionId?: string;
  title: string;
  updatedAt: string;
  messages: PersonaChatMessage[];
}

/** Missing is the only state that may yield a greeting. Never include raw
 * parser errors (which can contain conversation fragments) in a response. */
export class ChatArchiveError extends Error {
  constructor(readonly code: "damaged" | "unavailable" | "changed") {
    super({
      damaged: "聊天存档格式异常，已保留原文件。请先检查备份。",
      unavailable: "暂时无法读取或保存聊天存档，请稍后再试。",
      changed: "本轮期间聊天存档已变化，未覆盖。请刷新查看。",
    }[code]);
  }
  get status() { return this.code === "unavailable" ? 503 : 409; }
}

function fileVersion(file: string): string | undefined {
  try {
    const s = fs.lstatSync(file, { bigint: true });
    if (!s.isFile() || s.nlink !== 1n) throw new ChatArchiveError("unavailable");
    return [s.dev, s.ino, s.size, s.mtimeNs, s.ctimeNs].join(":");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw new ChatArchiveError("unavailable");
  }
}

// An optimistic guard, not a serialized field or a replacement for the turn queue.
const revisions = new WeakMap<PersonaChatSession, string | undefined>();

// An ACK can land while the model is running. Lock only the final
// read/append/rename, and never the network call or a background dream.
function withArchiveLock<T>(dir: string, change: () => T): T {
  const gate = path.join(dir, ".chat-session.lock.sqlite");
  fileVersion(gate);
  let lock: DatabaseSync | undefined;
  try {
    lock = new DatabaseSync(gate);
    lock.exec("PRAGMA busy_timeout = 1000; BEGIN IMMEDIATE");
    return change();
  } catch (err) {
    if (err instanceof ChatArchiveError) throw err;
    throw new ChatArchiveError("unavailable");
  } finally { lock?.close(); }
}

export function writeChatSessionAtomic(personaPath: string, chat: PersonaChatSession): void {
  withArchiveLock(personaPath, () => saveChat(personaPath, chat));
}

function saveChat(personaPath: string, chat: PersonaChatSession) {
  const target = path.join(personaPath, "chat-session.json");
  const tmp = path.join(personaPath, ".chat-session." + crypto.randomUUID() + ".tmp");
  const expected = revisions.get(chat);
  if (chat.personaId !== path.basename(personaPath)) throw new ChatArchiveError("changed");
  try {
    fs.writeFileSync(tmp, JSON.stringify(chat, null, 2), {
      encoding: "utf-8", mode: 0o600, flag: "wx", flush: true,
    });
    if (fileVersion(target) !== expected) throw new ChatArchiveError("changed");
    fs.renameSync(tmp, target);
    // Reads own one write. Callers must re-read before another mutation.
    revisions.delete(chat);
  } catch (err) {
    if (err instanceof ChatArchiveError) throw err;
    throw new ChatArchiveError("unavailable");
  } finally {
    try { fs.unlinkSync(tmp); } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") warnNonFatal("chat-session", err);
    }
  }
}

function emptyArchive(id: string, displayName: string): PersonaChatSession {
  return {
    personaId:id, agentId:toAgentId(id), title:`与 ${displayName} 对话`,
    updatedAt:new Date().toISOString(), messages:[],
  };
}

function getDefaultChatSeed(
  personaId: string,
  personasDir = getPersonasDir(),
): PersonaChatSession {
  const safeId = assertSafeId(personaId, "persona id");
  const persona = getPersona(safeId, personasDir);
  const displayName =
    persona?.parsed?.persona?.persona?.display_name ||
    persona?.parsed?.persona?.persona?.name ||
    safeId;
  const firstDialogue = persona?.parsed?.chapters?.chapters?.[0]?.lines?.find(
    (l: any) => l.type === "dialogue" && l.text,
  );
  const greetingText = firstDialogue?.text
    ? String(firstDialogue.text).replace(/^[「“]+|[」”]+$/g, "")
    : `你好，我是${displayName}。`;

  return {
    ...emptyArchive(safeId, displayName),
    messages: [
      {
        id: "msg_greeting_1",
        role: "companion",
        speaker: safeId,
        text: greetingText,
        at: new Date().toISOString(),
      },
    ],
  };
}

export function readSavedChat(
  personaId: string,
  personasDir: string,
): PersonaChatSession | undefined {
  const safeId = assertSafeId(personaId, "persona id");
  const file = path.join(personasDir, safeId, "chat-session.json");
  const version = fileVersion(file);
  if (version === undefined) return;
  let raw: Buffer;
  try { raw = fs.readFileSync(file); }
  catch { throw new ChatArchiveError("unavailable"); }
  if (version !== fileVersion(file)) throw new ChatArchiveError("changed");
  let chat: PersonaChatSession;
  try { chat = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(raw)); }
  catch { throw new ChatArchiveError("damaged"); }
  if (chat?.personaId !== safeId || !Array.isArray(chat.messages) ||
      chat.messages.some(m => !m || typeof m !== "object" || Array.isArray(m))) {
    throw new ChatArchiveError("damaged");
  }
  revisions.set(chat, version);
  return chat;
}

export function getPersonaChatState(
  personaId: string,
  personasDir = getPersonasDir(),
  started?: PersonaChatSession,
): PersonaChatSession {
  const saved = readSavedChat(personaId, personasDir);
  if (started && (started.resetId !== saved?.resetId || (!saved && revisions.has(started)))) {
    throw new ChatArchiveError("changed");
  }
  return saved ?? (started ? { ...started, messages: [...started.messages] } : getDefaultChatSeed(personaId, personasDir));
}

/** The Studio greeting is a presentation default, never a Life utterance. */
export function actorArchive(id: string, personasDir: string, displayName?: string) {
  return readSavedChat(id, personasDir) ??
    emptyArchive(id, displayName ?? readActorProfile(path.join(personasDir, id)).charName);
}

export function updateChatSession(dir: string, start: PersonaChatSession,
  change: (latest: PersonaChatSession) => boolean) {
  return withArchiveLock(dir, () => {
    const latest = getPersonaChatState(start.personaId, path.dirname(dir), start);
    if (change(latest)) saveChat(dir, latest);
    return latest;
  });
}

/** Stable across retries, including when the device and a foreground
 * tool report the same World receipt. No receipt means no speech. */
export function appendConfirmedSpeech(chat: PersonaChatSession, world: string, channel: string,
  receipt: string, text: string, at: string, os?: string) {
  if (!receipt?.trim() || !text?.trim()) return false;
  const key = "msg_c_post_" + crypto.createHash("sha256").update(JSON.stringify([world,channel,receipt])).digest("hex");
  const old = world === "qqbot" ? "msg_c_life_" +
    crypto.createHash("sha256").update(JSON.stringify([channel,receipt])).digest("hex") : undefined;
  if (chat.messages.some(m => m.role === "companion" && (m.id === key || (old && m.id === old)))) return false;
  chat.messages.push({ id:key, role:"companion", speaker:chat.personaId, world, channel, text, at, ...(os ? { os } : {}) });
  return true;
}

/** Snapshot the chat generation before handing a draft to the device. This is
 * the existing conversation, not a Life transcript. Never write a user turn,
 * a draft, or an unacknowledged send; never roll back a newer chat on ACK. */
export function prepareLifeDelivery(personaDir: string, channel: string,
  offer?: (confirmed: boolean, at: number) => void) {
  const id = path.basename(personaDir), dir = path.dirname(personaDir);
  const started = actorArchive(id, dir);
  return (confirmed: boolean, at: number, receipt: string, text: string) => {
    if (!confirmed || !receipt || !text) return;
    const sent = new Date(at).toISOString();
    let added = false;
    updateChatSession(personaDir, started, chat => {
      added = appendConfirmedSpeech(chat, "qqbot", channel, receipt, text, sent);
      if (added) chat.updatedAt = sent;
      return added;
    });
    if (added) offer?.(true, at);
  };
}

export function resetPersonaChatState(
  personaId: string,
  personasDir = getPersonasDir(),
): PersonaChatSession {
  const safeId = assertSafeId(personaId, "persona id");
  const current = readSavedChat(safeId, personasDir);
  const seed = getDefaultChatSeed(safeId, personasDir);
  seed.resetId = crypto.randomUUID();
  if (current) revisions.set(seed, revisions.get(current));
  writeChatSessionAtomic(path.join(personasDir, safeId), seed);
  return seed;
}

export function parseCompanionChatReply(
  rawText: string,
  options?: { allowSilent?: boolean },
): {
  os: string;
  action: string;
  text: string;
} {
  const raw = (rawText || "").trim();
  if (!raw) {
    if (options?.allowSilent) {
      return { os: "", action: "", text: "" };
    }
    throw new Error("Empty companion chat reply");
  }
  const osMatch = raw.match(/<OS>([\s\S]*?)<\/OS>/i);
  const actionMatch = raw.match(/<Action>([\s\S]*?)<\/Action>/i);

  const osText = osMatch
    ? osMatch[1].trim().replace(/^[（(]+|[）)]+$/g, "").trim()
    : "";

  let actionBody = actionMatch
    ? actionMatch[1].trim()
    : raw.replace(/<OS>[\s\S]*?<\/OS>/gi, "").trim();

  let action = "";
  const leadingStageMatch = actionBody.match(/^[（(]([^）)]+)[）)]\s*([\s\S]*)$/);
  if (leadingStageMatch && leadingStageMatch[2].trim()) {
    action = leadingStageMatch[1].trim();
    actionBody = leadingStageMatch[2].trim();
  }

  let text = actionBody
    .replace(/^[「“]+|[」”]+$/g, "")
    .replace(/」\s*「/g, " ")
    .trim();

  if (!text && action) {
    text = `（${action}）`;
    action = "";
  }

  if (!text) {
    if (options?.allowSilent) {
      return { os: osText, action: "", text: "" };
    }
    throw new Error(`Invalid companion chat reply: missing spoken text in ${raw.slice(0, 120)}`);
  }

  return {
    os: osText,
    action,
    text,
  };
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
  const flightKey = `${projectId}::${agentId}`;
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
      const agentWorldSkill = path.join(agentStateDir, "skills", EMA_WORLD_SKILL_NAME, "SKILL.md");
      const agentSysCfg = path.join(agentStateDir, "system_config.yaml");

      if (!fs.existsSync(agentAgentsMd) || fs.statSync(agentAgentsMd).size === 0) {
        try {
          compileAndSyncPersona(safeId, personasDir, globalCfg);
        } catch (err) {
          warnNonFatal("chat-session", err);
        }
      } else {
        refreshDialoguePrefix(globalCfg, safeId, agentId, path.join(personasDir, safeId), agentAgentsMd);
      }

      // Decoupled from AGENTS.md sync so restoring/repairing SKILL.md or system_config.yaml
      // never overwrites a trained or restored AGENTS.md memory index.
      if (!fs.existsSync(agentWorldSkill)) {
        try {
          syncCompanionWorldSkill(agentStateDir);
        } catch (err) {
          warnNonFatal("chat-session", err);
        }
      }
      if (fs.existsSync(agentSysCfg)) {
        try {
          const sysCfgRaw = fs.readFileSync(agentSysCfg, "utf8");
          const needsSysPromptPatch =
            sysCfgRaw.includes("You are PenguinHarness, an agent that completes") ||
            /compaction:\s*\n(?:[ \t]+[^\n]*\n)*?[ \t]+mode:\s*summarize\b/.test(sysCfgRaw);
          if (needsSysPromptPatch) {
            patchCompanionSystemConfigYaml(agentSysCfg, charName);
          }
        } catch (err) {
          warnNonFatal("chat-session", err);
        }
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
