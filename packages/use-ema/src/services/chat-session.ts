import crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import type { EmaGlobalConfig } from "@prism-shadow/EverMemoryArchive";
import {
  EMA_WORLD_SKILL_NAME,
  assertSafeId,
  getAgentStateDir,
  getPersonasDir,
  toAgentId,
  warnNonFatal,
  type UseEmaRuntimeOptions,
} from "../shared.js";
import { compileAndSyncPersona, getPersona } from "./persona-store.js";
import { patchCompanionSystemConfigYaml, refreshDialoguePrefix, syncCompanionWorldSkill } from "./persona-sync.js";
import { resolvePenguinServerConnection } from "./model-catalog.js";

const companionTurnChains = new Map<string, Promise<unknown>>();
const inFlightAgentRegistrations = new Map<string, Promise<void>>();

/**
 * Serializes all foreground actor-session mutations (World inbound batches, defer wakeups,
 * Studio web chat turns/resets, and autonomous idle wakeups) per companion persona so they
 * never race on Penguin's single persistent `actor.session` or `chat-session.json`.
 */
export function enqueueCompanionTurn<T>(personaId: string, fn: () => Promise<T>): Promise<T> {
  const key = (personaId || "").trim() || "__default__";
  const prev = companionTurnChains.get(key) ?? Promise.resolve();
  const next = prev.catch(() => {}).then(fn);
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
  agentId: string;
  sessionId?: string;
  hostSessionId?: string;
  /** Persistent Penguin Agent Session ID for this companion's unified foreground route session (`actor.session`). */
  worldRouteSessionId?: string;
  /** SHA-256 hash of `AGENTS.md` personality/style sections (before `## 7.`); triggers session rotation when style changes. */
  worldRouteStyleHash?: string;
  title: string;
  updatedAt: string;
  messages: PersonaChatMessage[];
}

export function writeChatSessionAtomic(personaPath: string, chat: PersonaChatSession): void {
  if (!fs.existsSync(personaPath)) return;
  const target = path.join(personaPath, "chat-session.json");
  const tmp = path.join(
    personaPath,
    `.chat-session.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`,
  );
  try {
    fs.writeFileSync(tmp, JSON.stringify(chat, null, 2), { encoding: "utf-8", mode: 0o600 });
    fs.renameSync(tmp, target);
  } catch (err) {
    try {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    } catch (err) {
    warnNonFatal("chat-session", err);
  }
    throw err;
  }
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
    personaId: safeId,
    agentId: toAgentId(safeId),
    title: `与 ${displayName} 对话`,
    updatedAt: new Date().toISOString(),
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
  const personaPath = path.join(personasDir, safeId);
  const chatPath = path.join(personaPath, "chat-session.json");
  if (fs.existsSync(chatPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(chatPath, "utf-8")) as PersonaChatSession;
      if (parsed && Array.isArray(parsed.messages)) {
        return parsed;
      }
    } catch (err) {
      warnNonFatal("chat-session", err);
    }
  }
  return undefined;
}

export function getPersonaChatState(
  personaId: string,
  personasDir = getPersonasDir(),
): PersonaChatSession {
  const safeId = assertSafeId(personaId, "persona id");
  const saved = readSavedChat(safeId, personasDir);
  if (saved) return saved;
  const personaPath = path.join(personasDir, safeId);
  const seed = getDefaultChatSeed(safeId, personasDir);
  if (fs.existsSync(personaPath)) {
    writeChatSessionAtomic(personaPath, seed);
  }
  return seed;
}

export function resetPersonaChatState(
  personaId: string,
  personasDir = getPersonasDir(),
): PersonaChatSession {
  const safeId = assertSafeId(personaId, "persona id");
  const personaPath = path.join(personasDir, safeId);
  const seed = getDefaultChatSeed(safeId, personasDir);
  if (fs.existsSync(personaPath)) {
    writeChatSessionAtomic(personaPath, seed);
  }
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
    const { baseUrl, token } = resolvePenguinServerConnection(runtime?.dataRoot);
    const agentRootDir = globalCfg ? path.join(globalCfg.appDataDir, "agents", agentId) : null;
    const agentSystemConfigFile = agentRootDir
      ? path.join(agentRootDir, "agent_state", "system_config.yaml")
      : null;
    const agentAlreadyValid = Boolean(agentSystemConfigFile && fs.existsSync(agentSystemConfigFile));

    if (!agentAlreadyValid) {
      // Never delete an existing agentRootDir (it may contain user memories / AGENTS.md);
      // treat HTTP 409 as already registered instead of deleting an online agent.
      try {
        const createRes = await fetch(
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

      const needsAgentsSync =
        !fs.existsSync(agentAgentsMd) || fs.statSync(agentAgentsMd).size === 0;
      if (needsAgentsSync) {
        try {
          compileAndSyncPersona(safeId, personasDir, globalCfg);
        } catch (err) {
          warnNonFatal("chat-session", err);
        }
      }

      if (!needsAgentsSync) {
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

/**
 * Computes a deterministic SHA-256 hash of the personality & style sections of `AGENTS.md`
 * (everything before `## 7.`). Normal memory index updates in Section 7 do not change this hash
 * (preserving KV cache), while edits to `persona.toml`, speech style rules, or `EMA_PERSONA_STYLE_ANCHOR`
 * change it and automatically rotate the persistent World session so new style rules take effect immediately.
 */
