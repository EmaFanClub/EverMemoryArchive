import crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import {
  actorBinding, actorDigest, actorFrame, actorProjection, buildPersonaStyleAnchorBlock,
  renderCompanionAgentsMd, PenguinServerLLMClient, loadEmaGlobalConfig,
  type ActorEvent, type EmaGlobalConfig,
} from "@prism-shadow/EverMemoryArchive";
import { assertSafeId, type UseEmaRuntimeOptions } from "../shared.js";
import { ensureRegisteredPenguinAgent, getPersonaChatState } from "./chat-session.js";
import { listAvailableChatModels, resolvePenguinServerConnection } from "./model-catalog.js";
import { getPersona } from "./persona-store.js";
import { withOrigin } from "./origin-store.js";

/** One actor, independent transports. Permission comes from the installed
 * binding, never a client-provided room flag, message or model output. */
export function assembleActorTurn(
  directory: string, project: string, event: ActorEvent, now = Date.now(),
  options: { root?: string; ceiling?: number; deferMemory?: boolean; offline?: boolean } = {},
) {
  const binding = actorBinding(directory, project, "studio:chat", options.root);
  if (!binding) return;
  // A newly published companion already has a compiled identity, not necessarily training.
  const checkpoint = path.join(directory, "trained-checkpoint.json");
  const anchor = buildPersonaStyleAnchorBlock(path.join(directory, "persona.toml"), "native");
  const profile = fs.existsSync(checkpoint)
    ? renderCompanionAgentsMd(JSON.parse(fs.readFileSync(checkpoint, "utf8")).personality, undefined, {
        dialogue: "native", preservedProtocolBlocks: anchor ? [anchor] : [],
      }).split("## 7. 情景记忆索引")[0].trimEnd()
    : fs.readFileSync(path.join(directory, "AGENTS.md"), "utf8");
  const identity = withOrigin(directory, profile);
  const frame = actorFrame(binding, now);
  if (options.offline) delete frame.current;
  const projectView = (room: number) => actorProjection(frame, event, Math.min(8200, room), options.deferMemory);
  const view = projectView((options.ceiling ?? 24000) - Buffer.byteLength(identity));
  const fence = actorDigest([binding.key, binding.project, binding.space, binding.source, identity].join(":"));
  // Refit the same observation. A slow lens or a tight transport must not read a later turn.
  const refit = (room: number) => {
    const grant = actorBinding(directory, project, binding.space, options.root);
    return grant?.source === binding.source && grant.key === binding.key ? projectView(room) : undefined;
  };
  return { identity, ...view, fence, refit };
}

export function computeAgentsStylePrefixHash(agentsMdPath: string): string | undefined {
  if (!agentsMdPath || !fs.existsSync(agentsMdPath)) return undefined;
  try {
    const raw = fs.readFileSync(agentsMdPath, "utf8");
    const memIdx = raw.indexOf("## 7.");
    const stylePrefix = (memIdx >= 0 ? raw.slice(0, memIdx) : raw).trim();
    if (!stylePrefix) return undefined;
    return crypto.createHash("sha256").update(stylePrefix, "utf8").digest("hex").slice(0, 16);
  } catch {
    return undefined;
  }
}

export interface ActorOptions {
  provider?: string;
  modelId?: string;
  projectId?: string;
  runtime?: UseEmaRuntimeOptions;
  globalCfg?: EmaGlobalConfig;
  /** A resident already has a published agent. A tick must not provision or edit one. */
  registered?: boolean;
}

export interface ActorContext {
  safeId: string;
  chat: ReturnType<typeof getPersonaChatState>;
  charName: string;
  protagonistName: string;
  projectId: string;
  provider: string;
  modelId: string;
  thinkingLevel: "low" | "medium" | "high" | "xhigh" | "max";
  client: PenguinServerLLMClient;
  currentStyleHash: string | undefined;
  targetSessionId: string | undefined;
}

export async function resolveActorContext(
  personaId: string,
  personasDir: string,
  options?: ActorOptions,
): Promise<ActorContext> {
  const safeId = assertSafeId(personaId, "persona id");
  const chat = getPersonaChatState(safeId, personasDir);
  const persona = getPersona(safeId, personasDir, options?.globalCfg);
  const charName =
    persona?.parsed?.persona?.persona?.display_name ||
    persona?.parsed?.persona?.persona?.name ||
    safeId;
  const protagonistName =
    persona?.profile?.owner ||
    (persona?.parsed?.persona as any)?.dataset?.protagonist_character ||
    "主人";
  const projectId = options?.projectId || "default_project";
  const { baseUrl, token } = resolvePenguinServerConnection(options?.runtime?.dataRoot);

  if (!options?.registered) await ensureRegisteredPenguinAgent(
    safeId,
    charName,
    personasDir,
    options?.globalCfg,
    options?.runtime,
    projectId,
  );

  const cfgModelPersona = options?.globalCfg?.model?.personas?.[safeId];
  const cfgModelGlobal = options?.globalCfg?.model;
  let provider =
    options?.provider?.trim() ||
    cfgModelPersona?.provider?.trim() ||
    cfgModelGlobal?.provider?.trim();
  let modelId =
    options?.modelId?.trim() ||
    cfgModelPersona?.modelId?.trim() ||
    cfgModelGlobal?.modelId?.trim();
  const thinkingLevel =
    cfgModelPersona?.thinkingLevel || cfgModelGlobal?.thinkingLevel || "low";
  if (!provider || !modelId) {
    const available = await listAvailableChatModels(options?.runtime, projectId);
    provider = provider || available.recommended?.provider || "penguin-go";
    modelId = modelId || available.recommended?.modelId || "gemini-4-argon";
  }

  const effectiveAppDataDir =
    options?.globalCfg?.appDataDir ||
    (options?.runtime?.dataRoot
      ? path.join(options.runtime.dataRoot, "projects", projectId)
      : loadEmaGlobalConfig().appDataDir);
  const agentsMdPath = path.join(
    effectiveAppDataDir,
    "agents",
    chat.agentId,
    "agent_state",
    "AGENTS.md",
  );
  const rawStyleHash = computeAgentsStylePrefixHash(agentsMdPath);
  // Include resolved `provider/modelId` in style hash so switching the companion's main model
  // smoothly rotates to a fresh session (with RecentTurns recap) instead of sticking to the old model.
  const currentStyleHash = rawStyleHash
    ? `${rawStyleHash}:${provider}/${modelId}`
    : `${provider}/${modelId}`;

  // Unified single-stream foreground route session (`actor.session`) per companion (RFC-0001 / RFC-0007).
  // Automatically rotates when AGENTS.md style/persona sections or main model change.
  const targetSessionId =
    chat.worldRouteSessionId &&
    currentStyleHash &&
    chat.worldRouteStyleHash &&
    chat.worldRouteStyleHash !== currentStyleHash
      ? undefined
      : chat.worldRouteSessionId;

  return {
    safeId,
    chat,
    charName,
    protagonistName,
    projectId,
    provider,
    modelId,
    thinkingLevel,
    client: new PenguinServerLLMClient({ baseUrl, token, projectId }),
    currentStyleHash,
    targetSessionId,
  };
}
