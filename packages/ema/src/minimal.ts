/**
 * @prism-shadow/ema - Minimal EMA Prototype Variant
 *
 * Characteristics & Invariants (RFC-0001):
 * 1. Zero Personality: Purely functional, neutral system prompt without persona or emotional tone.
 * 2. Zero Memory: EverMemoryArchive retrieval, indexing, and storage bypassed.
 *    (Harness session transcript accumulates turn continuity for user visibility;
 *    EMA cognitive storage, embeddings, vector search, and consolidation remain fully bypassed).
 * 3. World Abstraction: PenguinChannelWorld implements EmaWorld (@Interface) with multi-part support.
 * 4. Internal EmaRouter: World routes mounted under `/world/channel` (parts, messages).
 * 5. Transactional Input Batching: Inbound messages coalesced into <Input> XML payloads.
 * 6. Identity Guard: Verified operating agent identity before any channel dispatch.
 */

import {
  type EmaCtx,
  type EmaActor,
  type EmaWorldRegistry,
} from "./interfaces.js";
import { SimpleEmaRouter } from "./router.js";
import {
  SimpleEmaInputBatcher,
  formatBatchToXml,
  type EmaBatcherOptions,
} from "./input-batcher.js";
import {
  PenguinChannelWorld,
  type PenguinChannelWorldOptions,
} from "./worlds/penguin-channel-world.js";

export { SimpleEmaRouter } from "./router.js";
export { SimpleEmaInputBatcher, formatBatchToXml, escapeXml } from "./input-batcher.js";
export {
  PenguinChannelWorld,
  type PenguinChannelWorldOptions,
} from "./worlds/penguin-channel-world.js";

export const DEFAULT_MINIMAL_SYSTEM_PROMPT =
  "You are a minimal assistant prototype. Answer directly, factually, and concisely. " +
  "Do not adopt a persona or emotional tone. EverMemoryArchive memory storage and retrieval are disabled.";

/**
 * Guard that verifies the calling agent's identity is present in the environment.
 * Refuses dispatch without PENGUIN_AGENT_ID.
 */
export function assertAgentIdentity(env: Record<string, string | undefined> = process.env): string {
  const agentId = env.PENGUIN_AGENT_ID?.trim();
  if (!agentId) {
    throw new Error(
      "refusing to dispatch without an agent identity; channel send would run as the server owner",
    );
  }
  return agentId;
}

/**
 * Parses duration strings (e.g. "12h", "4h", "30m", "45s") into milliseconds.
 */
export function parseWatchDuration(raw?: string | number): number {
  if (typeof raw === "number" && !isNaN(raw)) return Math.max(0, raw);
  if (!raw || typeof raw !== "string") return 4 * 60 * 60 * 1000;
  const str = raw.trim();
  const match = str.match(/^(\d+(?:\.\d+)?)\s*(ms|s|m|h|d)?$/i);
  if (!match) return 4 * 60 * 60 * 1000;
  const num = parseFloat(match[1]);
  const unit = (match[2] || "ms").toLowerCase();
  switch (unit) {
    case "ms":
      return Math.round(num);
    case "s":
      return Math.round(num * 1000);
    case "m":
      return Math.round(num * 60 * 1000);
    case "h":
      return Math.round(num * 60 * 60 * 1000);
    case "d":
      return Math.round(num * 24 * 60 * 60 * 1000);
    default:
      return Math.round(num);
  }
}

export interface MinimalPrototypeOptions {
  channels?: string[];
  pollInterval?: number;
  stateFile?: string;
  actor?: Partial<EmaActor>;
  systemPrompt?: string;
  batcherOptions?: EmaBatcherOptions;
  channelFetcher?: PenguinChannelWorldOptions["channelFetcher"];
  channelSender?: PenguinChannelWorldOptions["channelSender"];
  llmInvoker?: (xmlPayload: string, systemPrompt: string) => Promise<string>;
  env?: Record<string, string | undefined>;
}

export interface MinimalPrototypeInstance {
  ctx: EmaCtx;
  router: SimpleEmaRouter;
  inputBatcher: SimpleEmaInputBatcher;
  world: PenguinChannelWorld;
  actor: EmaActor;
  dispose: () => void;
}

/**
 * Creates and boots the Minimal Prototype instance with PenguinChannelWorld,
 * SimpleEmaRouter, and SimpleEmaInputBatcher per RFC-0001.
 */
export function createMinimalPrototype(
  options: MinimalPrototypeOptions = {},
): MinimalPrototypeInstance {
  const env = options.env ?? process.env;
  const router = new SimpleEmaRouter();
  const dbPath = options.stateFile ?? "/tmp/ema-minimal-workspace/ema-state.sqlite";
  const sqlitePath = dbPath.endsWith(".json") ? `${dbPath.replace(/\.json$/, "")}.sqlite` : dbPath;

  const inputBatcher = new SimpleEmaInputBatcher({
    dbPath: sqlitePath,
    ...options.batcherOptions,
  });

  const worldsMap = new Map<string, PenguinChannelWorld>();
  const registry: EmaWorldRegistry = {
    register: (name, world) => {
      worldsMap.set(name, world as PenguinChannelWorld);
      return {
        dispose: () => {
          worldsMap.delete(name);
        },
      };
    },
    get: (name) => worldsMap.get(name),
    list: () => [...worldsMap.entries()].map(([name, world]) => ({ name, world })),
  };

  const ctx: EmaCtx = {
    router,
    inputBatcher,
    registry,
  };

  const channelWorld = new PenguinChannelWorld({
    channels: options.channels ?? ["ch_ema_minimal_test"],
    pollInterval: options.pollInterval ?? 5000,
    stateFile: options.stateFile,
    channelFetcher: options.channelFetcher,
    channelSender: options.channelSender,
    env,
  });

  registry.register("channel", channelWorld);

  const actor: EmaActor = {
    id: options.actor?.id ?? "actor-ema-minimal",
    name: options.actor?.name ?? "Ema Minimal",
    session: options.actor?.session ?? "session-2026-11-05-10-19-24-d6815237",
    agentId: options.actor?.agentId ?? (env.PENGUIN_AGENT_ID || "emafanclub_ema_dev"),
  };

  const systemPrompt = options.systemPrompt ?? DEFAULT_MINIMAL_SYSTEM_PROMPT;

  // Sequential turn chain guaranteeing session turns are processed FIFO without overlapping collisions
  let turnChain = Promise.resolve();

  // Subscribe to coalesced input batches
  const batchSubscription = inputBatcher.onBatch((batch) => {
    if (batch.length === 0) return;

    turnChain = turnChain
      .then(async () => {
        const xmlPayload = formatBatchToXml(batch);
        const primary = batch[0];
        const targetChannel = primary.partId;

        let response = "";
        if (options.llmInvoker) {
          response = await options.llmInvoker(xmlPayload, systemPrompt);
        } else {
          response = `Acknowledged input batch of ${batch.length} message(s).`;
        }

        const mention =
          primary.sender.name && !primary.sender.name.startsWith("@")
            ? `@${primary.sender.name} `
            : "";
        const formattedReply = `${mention}${response}`.trim();

        channelWorld.interact(ctx, actor, targetChannel, "reply", formattedReply);
      })
      .catch((err) => {
        console.error("[MinimalPrototype] Turn execution error:", err);
      });
  });

  const worldHandle = channelWorld.start(ctx);

  return {
    ctx,
    router,
    inputBatcher,
    world: channelWorld,
    actor,
    dispose: () => {
      batchSubscription.dispose();
      worldHandle.dispose();
      inputBatcher.dispose();
    },
  };
}
