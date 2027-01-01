import * as path from "node:path";
import { ACTOR_TOOLS } from "@prism-shadow/ema-persona";
import { hash } from "node:crypto";
import type { ActorBinding } from "./clock.js";
import type { WorldObservation } from "./observation.js";
import type { ActorEvent } from "@prism-shadow/ema-cognition/context-perception.js";
import type { ActorAudience } from "@prism-shadow/ema-cognition/evidence.js";
import { prepareActorTurn, previewActorTurn } from "./context.js";
import { actorBinding, currentBinding } from "./binding.js";
import { readActorProfile } from "@prism-shadow/ema-persona/card.js";
import { PenguinServerLLMClient } from "@prism-shadow/ema-penguin/llm-client.js";
import { loadEmaGlobalConfig, type EmaGlobalConfig } from "@prism-shadow/ema-penguin/project.js";
import { DEFAULT_PENGUIN_PROJECT_ID, publishedInstance } from "@prism-shadow/ema-penguin/paths.js";
import { assertSafeId } from "@prism-shadow/ema-core/config.js";
import { chatStore, emptyChat, type PersonaChatSession } from "./chat.js";
import { actorModelPreference, listAvailableChatModels, projectChatModel, resolvePenguinServerConnection } from "@prism-shadow/ema-penguin/model-catalog.js";
import { readActorIdentity, readInstalledIdentity, refreshDialoguePrefix } from "@prism-shadow/ema-persona/sync.js";
import { existingActorConfig } from "./tools.js";
import { installMemory, unmountedMemory, type Connection, type Memory } from "./memory.js";
import type { Actors } from "./host.js";
import type { ActorTurn } from "./session.js";
import type { encounter } from "./shared-turn.js";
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
    identity:readActorIdentity(binding.directory), ceiling:options.ceiling,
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

type TaskResult = Pick<PersistentSessionResponse, "sessionId" | "metrics" | "toolCallsCount" | "toolCalls">;
type Turn = ActorTurn<TaskResult>;
type View = Partial<Pick<Turn, "signal" | "transient" | "reserve" | "finish" | "validate">> & {
  scene?: WorldObservation;
  nowMs?: number;
  worlds?: Worlds;
  discover?: boolean;
  batch?: readonly EmaInput[];
  images?: string[];
  audience?: ActorAudience;
  ceiling?: number;
};

async function chatModel(preferred: ReturnType<typeof actorModelPreference>, project: string, runtime?: ActorOptions["runtime"]) {
  const { provider, modelId } = preferred;
  if (provider && modelId) return { provider, modelId };
  const configured = runtime?.dataRoot && await projectChatModel(runtime.dataRoot, project, preferred).catch(() => undefined);
  if (configured) return { provider: configured.entry.provider, modelId: configured.entry.model_id };
  const { recommended } = await listAvailableChatModels(runtime, project);
  return { provider: provider || recommended?.provider || "penguin-go", modelId: modelId || recommended?.modelId || "gemini-4-argon" };
}

type Model = Awaited<ReturnType<typeof chatModel>>;
export type ActorContext = ReturnType<typeof readActorProfile> & {
  safeId: string; directory: string; projectId: string; instance?: string;
  chat: PersonaChatSession; actors?: Actors; encounter?: typeof encounter;
  model?: Model;
  installation(): { binding: ActorBinding; offline: boolean; snapshot?: Actors["snapshot"] } | undefined;
  turn(view: View): Turn;
};

// A queued association keeps the grant check, never the chat or observation.
function actorInstallation(runtime: ActorOptions["runtime"], directory: string, project: string, instance?: string) {
  const actors = runtime?.actors;
  const current = () => publishedInstance(path.dirname(directory), path.basename(directory)) === instance;
  if (!current()) throw Error("invalid_binding");
  function installation() {
    if (actors !== runtime?.actors || !current()) throw Error("invalid_binding");
    const managed = actors?.managed(directory, project);
    if (!managed?.binding) return;
    return { binding: managed.binding, offline: managed.offline, snapshot: actors?.snapshot };
  }
  const grantCheck = (binding?: ActorBinding) => () => {
    const live = installation()?.binding;
    if (live?.source !== binding?.source || live?.privateDir !== binding?.privateDir) throw Error("invalid_binding");
  };
  return { actors, installation, grantCheck };
}

/** Resolve once inside the actor lease. Only the current input supplies a scene and tools. */
export function resolveActorContext(personaId: string, personasDir: string, options?: ActorOptions):
  Promise<ActorContext & { model: Model }>;
export function resolveActorContext(personaId: string, personasDir: string, options?: ActorOptions, workbench?: Partial<SessionHost>):
  Promise<ActorContext>;
export async function resolveActorContext(
  personaId: string, personasDir: string, options: ActorOptions = {}, workbench?: Partial<SessionHost>,
): Promise<ActorContext> {
  const safeId = assertSafeId(personaId, "persona id");
  const directory = path.join(personasDir, safeId);
  const profile = readActorProfile(directory);
  const store = chatStore(directory).recover();
  const chat = store.read() ?? emptyChat(directory, profile.charName);
  const { agentId } = chat;
  const { globalCfg: config, runtime } = options;
  const projectId = options.projectId || DEFAULT_PENGUIN_PROJECT_ID;
  const host = workbench?.createSession && workbench.run && workbench.sessionResult ? workbench as SessionHost : undefined;
  const preferred = actorModelPreference(config, safeId, options);
  const model = host ? undefined : await chatModel(preferred, projectId, runtime);
  const { provider, modelId } = model ?? { provider: preferred.provider ?? "workbench", modelId: preferred.modelId ?? "default" };
  const instance = store.instance || undefined;
  const { actors, installation, grantCheck } = actorInstallation(runtime, directory, projectId, instance);
  const memory = actors?.memory?.(safeId) ?? unmountedMemory;
  const connection = model && runtime?.dataRoot && config && projectId === DEFAULT_PENGUIN_PROJECT_ID
    ? { dataRoot: runtime.dataRoot, config, ...model } : undefined;
  const existing = existingActorConfig(runtime, config, directory, projectId, agentId, instance);
  const appData = config?.appDataDir || (runtime?.dataRoot
    ? path.join(runtime.dataRoot, "projects", projectId)
    : host ? "" : loadEmaGlobalConfig().appDataDir);
  const prefix = config && existing?.prefix
    ? refreshDialoguePrefix(config, safeId, agentId, directory, existing.prefix, profile.charName, memory.archive?.readPersonaCognition ?? null)
    : readInstalledIdentity(appData && path.join(appData, "agents", agentId, "agent_state", "AGENTS.md"));
  const mcpUrl = existing?.mcpUrl;
  // Preserve the exact handle key. Penguin discovers tools at creation, not on a change of scene.
  const identity = JSON.stringify([directory, instance, prefix.hash, provider, modelId,
    ...memory.identity, ...(mcpUrl ? [mcpUrl, toolContract] : [])]);
  const transport = host
    ? { kind: "host" as const, client: host }
    : { kind: "penguin" as const, client: new PenguinServerLLMClient({ ...resolvePenguinServerConnection(runtime?.dataRoot), projectId }) };

  function turn(view: View): Turn {
    const { audience, scene, signal, images, nowMs: now = Date.now() } = view;
    const installed = installation(), binding = installed?.binding;
    if (scene && !binding) throw Error("invalid_binding");
    const frame = prepareActorTurn({
      directory, actor: safeId, projectId, binding, event: scene?.event ?? "message", now,
      instance, connection, log: chat, audience,
    }, memory, {
      identity: binding ? prefix.identity ?? readActorIdentity(directory) : undefined,
      snapshot: installed?.snapshot?.(installed.binding, now), offline: installed?.offline, ceiling: view.ceiling,
    });
    const checkGrant = grantCheck(binding);
    if (scene) checkGrant();
    function validate() {
      signal?.throwIfAborted();
      checkGrant();
      view.validate?.();
    }

    const online = installed?.offline === false;
    const tools = mcpUrl ? actors : undefined;
    const hints: string[] | undefined = scene?.event === "clock" && !scene.addressed && view.discover &&
      tools?.mcp && tools.requestWorld && instance && online ? [] : undefined;
    if (tools?.mcp && view.discover) validate();
    return {
      start: chat, store, identity, project: projectId, transport: transport.kind, grant: binding?.source,
      checkGrant, validate, signal, reserve: view.reserve, finish: view.finish,
      transient: view.transient || images?.some(image => !!image.trim()),
      memory: frame.memory,
      perception: {
        now, current: frame.current, hints, cue: scene?.association,
        // Original messages are for recall. Attached images are one-use model input.
        batch: images?.length ? undefined : view.batch ?? [],
      },
      actions: tools?.mcp && {
        mcp: tools.mcp, validate, now, worlds: view.worlds, recall: frame.memory.recall,
        media: mediaWorlds(safeId, tools, view, { instance, online, signal, facts: hints }),
      },
      async run(prompt, options) {
        if (transport.kind === "host") return runWorkbench(transport.client, agentId, prompt, options);
        const { sessionId, metrics, toolCallsCount, toolCalls } = await transport.client.runInPersistentSession(prompt, {
          ...options, images, projectId, agentId, provider, modelId, thinkingLevel: preferred.thinkingLevel,
          title: profile.charName + " · 常驻会话",
        });
        // Model prose is private. Only an actual post can reach the conversation.
        return { sessionId, metrics, toolCallsCount, toolCalls };
      },
    };
  }

  return { safeId, directory, projectId, instance, ...profile, chat, actors, model,
    encounter: memory.archive?.encounter, installation, turn };
}

// A workbench uses the same turn and callbacks, including the actual selected handle.
async function runWorkbench(host: SessionHost, agentId: string, ...[prompt, options]: Parameters<Turn["run"]>): Promise<TaskResult> {
  const sessionId = options.sessionId || (await host.createSession({ agentId })).sessionId;
  const text = await prompt(sessionId);
  options.beforeSubmit(sessionId);
  await host.run(sessionId, [{ text }]);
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
