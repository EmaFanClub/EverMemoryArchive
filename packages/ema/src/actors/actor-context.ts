import * as path from "node:path";
import { ACTOR_TOOLS } from "@prism-shadow/ema-persona";
import { hash } from "node:crypto";
import type { ActorBinding } from "@prism-shadow/ema-penguin/observation.js";
import type { WorldObservation } from "@prism-shadow/ema-actor/observation.js";
import type { ActorEvent } from "@prism-shadow/ema-cognition/context-perception.js";
import type { ActorAudience } from "@prism-shadow/ema-cognition/evidence.js";
import { prepareActorTurn, previewActorTurn } from "@prism-shadow/ema-actor/context.js";
import { actorBinding, currentBinding } from "./actor-binding.js";
import { readActorProfile } from "@prism-shadow/ema-persona/card.js";
import { PenguinServerLLMClient } from "@prism-shadow/ema-penguin/llm-client.js";
import { loadEmaGlobalConfig, type EmaGlobalConfig } from "@prism-shadow/ema-penguin/project.js";
import { DEFAULT_PENGUIN_PROJECT_ID } from "@prism-shadow/ema-penguin/paths.js";
import { assertSafeId } from "../shared.js";
import { chatStore, emptyChat, type PersonaChatSession } from "./chat-session.js";
import { actorModelPreference, listAvailableChatModels, projectChatModel, resolvePenguinServerConnection } from "../model-catalog.js";
import { readActorIdentity } from "@prism-shadow/ema-persona/sync.js";
import { readInstalledIdentity, refreshDialoguePrefix } from "../personas/persona-sync.js";
import { publishedInstance } from "../personas/persona-store.js";
import { presentOrigin } from "@prism-shadow/ema-persona/origin.js";
import { currentOrigin, withOrigin } from "@prism-shadow/ema-persona/origin-store.js";
import { existingActorConfig } from "./tools.js";
import { installMemory, unmountedMemory, type Connection, type Memory } from "./session-memory.js";
import type { Actors } from "./actor-host.js";
import type { ActorConnection } from "@prism-shadow/ema-actor";
import type { EmaInput } from "@prism-shadow/ema-world/interfaces.js";
import type { Worlds } from "@prism-shadow/ema-action";
import type { PersistentSessionResponse } from "@prism-shadow/ema-penguin/sse-stream.js";
import { emptyMetrics } from "@prism-shadow/ema-penguin/pricing.js";
import { mediaWorlds } from "./media-worlds.js";

const toolContract = hash("sha256", JSON.stringify(ACTOR_TOOLS));

type TurnOptions = {
  ceiling?: number; offline?: boolean; log?: PersonaChatSession; audience?: ActorAudience;
  snapshot?: Actors["snapshot"]; memory?: Memory; connection?: Connection; instance?: string;
};

/** The public entry accepts a location, never a caller-asserted grant. */
export function assembleActorTurn(
  directory: string, project: string, event: ActorEvent, now = Date.now(),
  options: TurnOptions & { root?: string } = {},
) {
  const binding = actorBinding(directory, project, "studio:chat", options.root);
  if (!binding) return;
  const frame = prepareActorTurn({
    directory:binding.directory, actor:binding.persona, projectId:project, binding, event, now,
    log:options.log, audience:options.audience, instance:options.instance, connection:options.connection,
  }, installMemory(options.memory), {
    identity:withOrigin(binding.directory, readActorIdentity(binding.directory)), ceiling:options.ceiling,
    snapshot:options.snapshot?.(binding, now), offline:options.offline,
  });
  return { fence:binding.source, ...previewActorTurn(frame, () => currentBinding(binding)) };
}

export interface ActorOptions {
  provider?: string;
  modelId?: string;
  projectId?: string;
  runtime?: { dataRoot?: string; actors?: Actors };
  globalCfg?: EmaGlobalConfig;
}

export interface SessionHost {
  createSession(options?: {agentId?: string}): Promise<{sessionId: string}>;
  run(sessionId: string, inputs: Array<{text: string}>): Promise<{sessionId: string; queued: boolean}>;
  sessionResult(sessionId: string): Promise<{status: "running" | "completed" | "failed"; text: string; error: string | null}>;
}

export type ActorContext = Awaited<ReturnType<typeof resolveActorContext>>;

export async function resolveActorContext(
  personaId: string,
  personasDir: string,
  options: ActorOptions = {},
  workbench?: Partial<SessionHost>,
) {
  const safeId = assertSafeId(personaId, "persona id");
  const directory = path.join(personasDir, safeId);
  const profile = readActorProfile(directory);
  const store = chatStore(directory).recover();
  const chat = store.read() ?? emptyChat(directory, profile.charName);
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
  const instance = store.instance || undefined;
  if (publishedInstance(personasDir, safeId) !== instance) throw Error("invalid_binding");
  const existing = existingActorConfig(runtime, config, directory, projectId, chat.agentId, instance);
  const actors = runtime?.actors;
  const memory = actors?.memory?.(safeId) ?? unmountedMemory;
  const { archive } = memory;
  const prefix = config && existing?.prefix
    ? refreshDialoguePrefix(config, safeId, chat.agentId, directory, existing.prefix, profile.charName, archive?.readPersonaCognition ?? null)
    : readInstalledIdentity(agentsMdPath);
  const origin = currentOrigin(directory);
  const mcpUrl = existing?.mcpUrl;
  const connection = !host && runtime?.dataRoot && config && projectId===DEFAULT_PENGUIN_PROJECT_ID
    ? {dataRoot:runtime.dataRoot,config,provider,modelId} : undefined;
  // Penguin discovers tools at handle creation. A new signature changes the
  // binding, not the actor's history; changing scenes does neither.
  const identity = JSON.stringify([directory, instance, prefix.hash, origin?.revision,
    provider, modelId, ...memory.identity, ...(mcpUrl ? [mcpUrl, toolContract] : [])]);
  // The installation owns the actor's experience, not a particular audience.
  // A revoked managed grant must not fall through to a standalone installation.
  function installation() {
    if (actors !== runtime?.actors || publishedInstance(personasDir, safeId) !== instance) throw Error("invalid_binding");
    const managed = actors?.managed(directory, projectId);
    if (!managed?.binding) return;
    return { binding:managed.binding, offline:managed.offline, snapshot:actors?.snapshot };
  }
  const transport = host
    ? { kind: "host" as const, client: host }
    : {
        kind: "penguin" as const,
        client: new PenguinServerLLMClient({ ...resolvePenguinServerConnection(runtime?.dataRoot), projectId }),
      };
  return {
    safeId, directory, origin, config, store, chat, identity, installation, ...profile,
    profileIdentity:prefix.identity,
    memory, encounter:archive?.encounter, connection, instance, projectId, provider, modelId, thinkingLevel,
    transport, actors, mcpUrl,
  };
}

type TaskResult = Pick<PersistentSessionResponse, "sessionId" | "metrics" | "toolCallsCount" | "toolCalls">;
type Session = ActorConnection<TaskResult>;

type Observation = Omit<Session["turn"], "validate"> & {
  scene?: WorldObservation;
  nowMs?: number;
  worlds?: Worlds;
  discover?: boolean;
  batch?: readonly EmaInput[];
  images?: string[];
  validate?(): void;
  audience?: ActorAudience;
  ceiling?: number;
};

// Workbench is an alternate transport, not a second session owner.
async function runWorkbench(host: SessionHost, agentId: string, text: string,
  options: Parameters<Session["run"]>[1]): Promise<TaskResult> {
  const sessionId = options.sessionId || (await host.createSession({agentId})).sessionId;
  options.beforeSubmit(sessionId);
  await host.run(sessionId, [{text}]);
  options.onSubmitted();
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    await new Promise(r => setTimeout(r, 350));
    const reply = await host.sessionResult(sessionId);
    if (reply.status === "failed") throw Error(reply.error || "Session task failed");
    if (reply.status === "completed") return { sessionId, toolCallsCount: 0, metrics: emptyMetrics() };
  }
  throw Error("Host session timed out waiting for completion");
}

// A queued association keeps the grant, not the chat or observation.
function grantCheck(installation: ActorContext["installation"], binding?: ActorBinding) {
  return () => {
    const live = installation()?.binding;
    if (live?.source !== binding?.source || live?.privateDir !== binding?.privateDir) throw Error("invalid_binding");
  };
}

/** Bind the installation's resources and live permissions. The actor owns the turn. */
export function actorConnection(ctx: ActorContext, view: Observation): Session {
  const { directory, safeId, store, chat, transport, projectId, identity } = ctx;
  const { audience, scene, signal, images } = view;
  const now = view.nowMs ?? Date.now(), installed = ctx.installation();
  const binding = installed?.binding;
  const event: ActorEvent = scene?.event ?? "message";
  if (scene && !binding) throw Error("invalid_binding");
  const { memory, current } = prepareActorTurn({
    directory, actor:safeId, projectId, binding, event, now,
    instance:ctx.instance, connection:ctx.connection, log:chat, audience,
  }, ctx.memory, {
    identity:binding ? presentOrigin(ctx.origin, ctx.profileIdentity ?? readActorIdentity(directory)) : undefined,
    snapshot:installed?.snapshot?.(installed.binding, now), offline:installed?.offline, ceiling:view.ceiling,
  });
  const checkGrant = grantCheck(ctx.installation, binding);
  if (scene) checkGrant();
  function validate() {
    signal?.throwIfAborted();
    checkGrant();
    view.validate?.();
  }

  const actors = ctx.mcpUrl ? ctx.actors : undefined;
  const online = installed?.offline === false;
  const facts: string[] | undefined = scene?.event === "clock" && !scene.addressed && view.discover &&
    actors?.mcp && actors.requestWorld && ctx.instance && online ? [] : undefined;
  if (actors?.mcp && view.discover) validate();
  const tools: Session["actions"] = actors?.mcp && {
    mcp: actors.mcp, validate, now,
    worlds: view.worlds,
    media: mediaWorlds(safeId, actors, view, { instance:ctx.instance, online, signal, facts }),
    recall: memory.recall,
  };
  // Keep original messages for recall; attached images are one-use model input.
  const batch = images?.length ? undefined : view.batch ?? [];
  const transient = view.transient || images?.some(image => !!image.trim());
  return {
    transport:transport.kind, identity, project:projectId, grant:binding?.source, store,
    checkGrant, actions:tools, memory,
    perception: { origin:presentOrigin(ctx.origin, ""), current, hints:facts, now, batch, cue:scene?.association },
    turn: { transient, signal, validate, reserve:view.reserve, finish:view.finish },
    async run(prompt, options) {
      if (transport.kind === "host") {
        const text = typeof prompt === "function" ? await prompt(options.sessionId) : prompt;
        return runWorkbench(transport.client, chat.agentId, text, options);
      }
      const { sessionId:id, metrics, toolCallsCount, toolCalls } = await transport.client.runInPersistentSession(prompt, {
        ...options, images, projectId, agentId:chat.agentId,
        provider:ctx.provider, modelId:ctx.modelId, thinkingLevel:ctx.thinkingLevel,
        title: ctx.charName + " · 常驻会话",
      });
      // Model prose is private. Only an actual post can reach the conversation.
      return { sessionId:id, metrics, toolCallsCount, toolCalls };
    },
  };
}
