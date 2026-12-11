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
  toErrorMessage,
  warnNonFatal,
  type UseEmaRuntimeOptions,
} from "../shared.js";
import {
  compileAndSyncPersona,
  getPersona,
  patchCompanionSystemConfigYaml,
} from "./persona-store.js";
import { resolvePenguinServerConnection } from "./model-catalog.js";

export interface PersonaChatMessage {
  id: string;
  role: "user" | "companion";
  speaker: string;
  os?: string;
  action?: string;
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

export function getPersonaChatState(
  personaId: string,
  personasDir = getPersonasDir(),
): PersonaChatSession {
  const safeId = assertSafeId(personaId, "persona id");
  const personaPath = path.join(personasDir, safeId);
  const chatPath = path.join(personaPath, "chat-session.json");
  if (fs.existsSync(chatPath)) {
    const parsed = JSON.parse(fs.readFileSync(chatPath, "utf-8")) as PersonaChatSession;
    if (parsed && Array.isArray(parsed.messages)) {
      return parsed;
    }
  }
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

function cleanBubbleText(rawBubble: string): string {
  let s = rawBubble.trim();
  while (
    (s.startsWith("「") && s.endsWith("」")) ||
    (s.startsWith("“") && s.endsWith("”")) ||
    (s.startsWith('"') && s.endsWith('"'))
  ) {
    const inner = s.slice(1, -1).trim();
    if (!inner) {
      s = "";
      break;
    }
    s = inner;
  }
  return s.replace(/」\s*「/g, " ").trim();
}

export function parseCompanionChatReply(
  rawText: string,
  options?: { allowSilent?: boolean },
): {
  os: string;
  action: string;
  text: string;
  bubbles: string[];
} {
  const raw = (rawText || "").trim();
  if (!raw) {
    if (options?.allowSilent) {
      return { os: "", action: "", text: "", bubbles: [] };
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
  let bubbles: string[] = [];

  const bubbleMatches = Array.from(actionBody.matchAll(/<Bubble>([\s\S]*?)<\/Bubble>/gi));
  if (bubbleMatches.length > 0) {
    const firstBubbleIdx = actionBody.search(/<Bubble>/i);
    if (firstBubbleIdx > 0) {
      const prefixStage = actionBody.slice(0, firstBubbleIdx).trim().match(/^[（(]([^）)]+)[）)]$/);
      if (prefixStage) {
        action = prefixStage[1].trim();
      }
    }
    bubbles = bubbleMatches
      .map((m) => cleanBubbleText(m[1] || ""))
      .filter(Boolean)
      .slice(0, 3);
  } else {
    const leadingStageMatch = actionBody.match(/^[（(]([^）)]+)[）)]\s*([\s\S]*)$/);
    if (leadingStageMatch && leadingStageMatch[2].trim()) {
      action = leadingStageMatch[1].trim();
      actionBody = leadingStageMatch[2].trim();
    }

    actionBody = actionBody.replace(/<\/?Bubble>/gi, "").trim();
    const parts = actionBody.split(/\r?\n\s*\r?\n/);
    bubbles = parts
      .map((p) => cleanBubbleText(p))
      .filter(Boolean)
      .slice(0, 3);

    if (bubbles.length === 0 && action) {
      const stageOnly = `（${action}）`;
      action = "";
      bubbles = [stageOnly];
    }
  }

  const text = bubbles[0] || "";
  if (!text) {
    if (options?.allowSilent) {
      return { os: osText, action: "", text: "", bubbles: [] };
    }
    throw new Error(`Invalid companion chat reply: missing spoken text in ${raw.slice(0, 120)}`);
  }

  return {
    os: osText,
    action,
    text,
    bubbles,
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
  const { baseUrl, token } = resolvePenguinServerConnection(runtime?.dataRoot);
  const agentRootDir = globalCfg ? path.join(globalCfg.appDataDir, "agents", agentId) : null;
  const agentSystemConfigFile = agentRootDir
    ? path.join(agentRootDir, "agent_state", "system_config.yaml")
    : null;
  const agentAlreadyValid = Boolean(agentSystemConfigFile && fs.existsSync(agentSystemConfigFile));

  if (!agentAlreadyValid) {
    if (agentRootDir && fs.existsSync(agentRootDir)) {
      try {
        fs.rmSync(agentRootDir, { recursive: true, force: true });
      } catch (err) {
    warnNonFatal("chat-session", err);
  }
    }
    try {
      const createAgentReq = () =>
        fetch(`${baseUrl}/api/projects/${encodeURIComponent(projectId)}/agents`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            ...(token ? { authorization: `Bearer ${token}` } : {}),
          },
          body: JSON.stringify({ agentId, name: charName, defaultPlugins: false }),
          signal: AbortSignal.timeout(4000),
        });
      const createRes = await createAgentReq();
      if (createRes.status === 409) {
        await fetch(
          `${baseUrl}/api/projects/${encodeURIComponent(projectId)}/agents/${encodeURIComponent(agentId)}`,
          {
            method: "DELETE",
            headers: token ? { authorization: `Bearer ${token}` } : {},
            signal: AbortSignal.timeout(4000),
          },
        ).catch(() => {});
        await createAgentReq();
      }
    } catch (err) {
    warnNonFatal("chat-session", err);
  }
  }

  if (globalCfg) {
    const agentStateDir = getAgentStateDir(safeId, globalCfg);
    const agentAgentsMd = path.join(agentStateDir, "AGENTS.md");
    const agentWorldSkill = path.join(agentStateDir, "skills", EMA_WORLD_SKILL_NAME, "SKILL.md");
    const agentSysCfg = path.join(agentStateDir, "system_config.yaml");
    const needsAgentsSync =
      !fs.existsSync(agentAgentsMd) || fs.statSync(agentAgentsMd).size === 0;
    const needsSkillSync = !fs.existsSync(agentWorldSkill);
    const sysCfgText = fs.existsSync(agentSysCfg) ? fs.readFileSync(agentSysCfg, "utf8") : "";
    const needsSysPromptPatch =
      Boolean(sysCfgText) &&
      (sysCfgText.includes("You are PenguinHarness, an agent that completes") ||
        /compaction:\s*\n(?:[ \t]+[^\n]*\n)*?[ \t]+mode:\s*summarize\b/.test(sysCfgText) ||
        /^memory:\s*\n(?:[ \t]+[^\n]*\n)*?[ \t]+enabled:\s*true\b/m.test(sysCfgText));
    if (needsAgentsSync || needsSkillSync || needsSysPromptPatch) {
      try {
        compileAndSyncPersona(safeId, personasDir, globalCfg);
      } catch (err) {
    warnNonFatal("chat-session", err);
  }
    }
  }
}

/**
 * Computes a deterministic SHA-256 hash of the personality & style sections of `AGENTS.md`
 * (everything before `## 7.`). Normal memory index updates in Section 7 do not change this hash
 * (preserving KV cache), while edits to `persona.toml`, speech style rules, or `EMA_PERSONA_STYLE_ANCHOR`
 * change it and automatically rotate the persistent World session so new style rules take effect immediately.
 */
