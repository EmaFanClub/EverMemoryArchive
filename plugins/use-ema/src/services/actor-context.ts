import * as fs from "node:fs";
import * as path from "node:path";
import { ACTOR_TOOLS } from "@prism-shadow/ema-persona";
import {
  actorBinding, actorDigest, DEFAULT_ACTOR_CONTEXT_BYTES, type ActorAudience, type ActorEvent,
} from "@prism-shadow/ema-actor";
import { buildPersonaStyleAnchorBlock, renderCompanionAgentsMd } from "@prism-shadow/ema-persona/sync.js";
import { PenguinServerLLMClient } from "@prism-shadow/ema-penguin/llm-client.js";
import { loadEmaGlobalConfig, type EmaGlobalConfig } from "@prism-shadow/ema-penguin/project.js";
import { DEFAULT_PENGUIN_PROJECT_ID } from "@prism-shadow/ema-penguin/paths.js";
import { assertSafeId, type UseEmaRuntimeOptions, type WorkbenchHost } from "../shared.js";
import { actorArchive, type PersonaChatSession } from "./chat-session.js";
import { actorModelPreference, listAvailableChatModels, projectChatModel, resolvePenguinServerConnection } from "./model-catalog.js";
import { refreshDialoguePrefix } from "./persona-sync.js";
import { publishedInstance, readActorProfile } from "./persona-store.js";
import { withOrigin, currentOrigin } from "./origin-store.js";
import { existingActorConfig } from "./actor-mcp-config.js";
import { archiveFor, memoryIdentity, openMemory, unmountedMemory, type Connection, type Memory } from "./session-memory.js";
import type { Actors } from "./actor-host.js";

const toolContract = actorDigest(JSON.stringify(ACTOR_TOOLS));

/** One actor, independent transports. Permission comes from the installed
 * binding, never a client-provided room flag, message or model output. */
export function assembleActorTurn(
  directory: string, project: string, event: ActorEvent, now = Date.now(),
  options: { root?: string; ceiling?: number; offline?: boolean; log?: PersonaChatSession; audience?: ActorAudience;
    snapshot?: Actors["snapshot"]; memory?:Memory; connection?:Connection; instance?:string } = {},
) {
  const { root } = options;
  const binding = actorBinding(directory, project, "studio:chat", root);
  if (!binding) return;
  // A newly published companion already has a compiled identity, not necessarily training.
  const checkpoint = path.join(directory, "trained-checkpoint.json");
  const anchor = buildPersonaStyleAnchorBlock(path.join(directory, "persona.toml"), "native");
  const source = fs.existsSync(checkpoint)
    ? renderCompanionAgentsMd(JSON.parse(fs.readFileSync(checkpoint, "utf8")).personality, undefined, {
        dialogue: "native", preservedProtocolBlocks: anchor ? [anchor] : [],
      })
    : fs.readFileSync(path.join(directory, "AGENTS.md"), "utf8");
  const profile = source.split("## 7. 情景记忆索引")[0].trimEnd();
  const identity = withOrigin(directory, profile);
  const {log, audience} = options;
  const budget = (options.ceiling ?? DEFAULT_ACTOR_CONTEXT_BYTES) - Buffer.byteLength(identity);
  const turn = openMemory(options.memory ?? unmountedMemory, {
    directory, actor:binding.persona, projectId:project, binding, event, now, log, audience, budget,
    instance:options.instance, connection:options.connection, offline:options.offline,
    elastic:options.ceiling===undefined, snapshot:options.snapshot?.(binding,now),
  });
  const refit=turn.refit;
  const valid = () => {
    const grant = actorBinding(directory, project, binding.space, root);
    return grant?.source === binding.source && grant.key === binding.key;
  };
  return Object.assign(turn,{identity, fence:binding.source, valid,
    refit(...args:Parameters<NonNullable<typeof turn.refit>>) {
      if (!valid()) return;
      return refit ? refit(...args) : turn;
    },
  });
}

export function computeAgentsStylePrefixHash(agentsMdPath: string): string | undefined {
  if (!agentsMdPath || !fs.existsSync(agentsMdPath)) return undefined;
  try {
    const raw = fs.readFileSync(agentsMdPath, "utf8");
    const memIdx = raw.indexOf("## 7.");
    const stylePrefix = (memIdx >= 0 ? raw.slice(0, memIdx) : raw).trim();
    if (!stylePrefix) return undefined;
    return actorDigest(stylePrefix).slice(0, 16);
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
}

export type SessionHost = Required<Pick<WorkbenchHost, "createSession" | "run" | "sessionResult">>;

export type ActorContext = Awaited<ReturnType<typeof resolveActorContext>>;

export async function resolveActorContext(
  personaId: string,
  personasDir: string,
  options: ActorOptions = {},
  workbench?: WorkbenchHost,
) {
  const safeId = assertSafeId(personaId, "persona id");
  const directory = path.join(personasDir, safeId);
  const profile = readActorProfile(directory);
  const chat = actorArchive(safeId, personasDir, profile.charName);
  const host = workbench?.createSession && workbench.run && workbench.sessionResult
    ? workbench as SessionHost : undefined;
  const { globalCfg: config, runtime } = options;
  const projectId = options.projectId || DEFAULT_PENGUIN_PROJECT_ID;

  const preferred = actorModelPreference(config, safeId, options);
  const { thinkingLevel } = preferred;
  let { provider, modelId } = preferred;
  if (!host && (!provider || !modelId)) {
    const project = runtime?.dataRoot
      ? await projectChatModel(runtime.dataRoot, projectId, preferred).catch(() => undefined)
      : undefined;
    if (project) {
      provider = project.entry.provider;
      modelId = project.entry.model_id;
    } else {
      const available = await listAvailableChatModels(runtime, projectId);
      provider = provider || available.recommended?.provider || "penguin-go";
      modelId = modelId || available.recommended?.modelId || "gemini-4-argon";
    }
  }

  provider ??= "workbench";
  modelId ??= "default";
  const appData = config?.appDataDir || (runtime?.dataRoot
    ? path.join(runtime.dataRoot, "projects", projectId)
    : host ? "" : loadEmaGlobalConfig().appDataDir);
  const agentsMdPath = appData && path.join(appData, "agents", chat.agentId, "agent_state", "AGENTS.md");
  const instance = publishedInstance(personasDir, safeId);
  const existing = existingActorConfig(runtime, config, directory, projectId, chat.agentId, instance);
  if (config && existing?.prefix) {
    refreshDialoguePrefix(config, safeId, chat.agentId, directory, existing.prefix, profile.charName);
  }
  const origin = currentOrigin(directory);
  const mcpUrl = existing?.mcpUrl;
  const memory = runtime?.actors?.memory?.(safeId) ?? unmountedMemory;
  const connection = !host && runtime?.dataRoot && config && projectId===DEFAULT_PENGUIN_PROJECT_ID
    ? {dataRoot:runtime.dataRoot,config,provider,modelId} : undefined;
  // Penguin discovers tools at handle creation. A new signature changes the
  // binding, not the actor's history; changing scenes does neither.
  const identity = JSON.stringify([directory, instance, computeAgentsStylePrefixHash(agentsMdPath), origin?.revision,
    provider, modelId, ...memoryIdentity(memory), ...(mcpUrl ? [mcpUrl, toolContract] : [])]);
  // The installation owns the actor's experience, not a particular audience.
  // A revoked managed grant must not fall through to a standalone installation.
  function installation() {
    if (publishedInstance(personasDir, safeId) !== instance) throw Error("invalid_binding");
    const owner = runtime?.actors;
    if (!owner) return;
    const { state } = owner.status(safeId);
    if (state === "unmanaged") return;
    const root = owner.space(safeId);
    if (!root) return;
    const binding = actorBinding(directory, projectId, "studio:chat", root);
    return binding && { root, memory, connection, instance, source: binding.source, offline: state !== "online", snapshot: owner.snapshot };
  }
  const transport = host
    ? { kind: "host" as const, client: host }
    : {
        kind: "penguin" as const,
        client: new PenguinServerLLMClient({ ...resolvePenguinServerConnection(runtime?.dataRoot), projectId }),
      };
  return {
    safeId, directory, origin, config, chat, identity, installation, ...profile,
    memory, encounter:archiveFor(memory)?.encounter, connection, instance, projectId, provider, modelId, thinkingLevel,
    transport, actions:runtime?.actors?.actions, mcpUrl,
  };
}
