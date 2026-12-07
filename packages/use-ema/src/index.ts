/**
 * @penguinharness/use-ema — Penguin Hybrid Plugin for EverMemoryArchive (EMA).
 *
 * Contributes:
 * - `PluginLibraryModule.cards` with `onboarding: "ema"` so installing onto an Agent
 *   immediately opens the Multi-Companion Studio;
 * - `PluginLibraryModule.workbenches` shipping the zero-dependency `workbenches/ema` shell;
 * - `HttpModule.routes` mounting the Studio API at `/api/plugins/@penguinharness/use-ema`;
 * - `UseEmaPlugin.personas` slot (`EmaPersonaRegistry`) accepting built-in character card
 *   contributions from separate persona plugin packages.
 */

import fs from "node:fs";
import path from "node:path";
import { Bind, Interface, Module, Provide, Use } from "@prismshadow/penguin-core/plugin";
import type { ClassCtx, Plugin } from "@prismshadow/penguin-core/plugin";
import type { Hono } from "hono";
import {
  DEFAULT_PENGUIN_PROJECT_ID,
  EMA_APP_ID,
  EmaChannelDeferManager,
  EmaMediaScratchpad,
  EmaMicroDreamCoordinator,
  SimpleEmaInputBatcher,
  createWorldHubInstance,
  ensureEmaGlobalConfig,
  loadEmaGlobalConfig,
  SqliteWorldStore,
  type EmaInput,
  type EmaWorld,
  type SharedWorldHub,
} from "@prism-shadow/EverMemoryArchive";
import {
  assertSafeId,
  createCompanionMicroDreamCoordinator,
  dispatchWorldDeferElapsedToAgentSession,
  dispatchWorldInputToAgentSession,
  getPersonaChatState,
  listPersonas,
  readCompanionDreamStatusSnapshot,
} from "./module.js";
import {
  EmaPersonaRegistry,
  type BuiltinPersonaEntry,
  type EmaPersonaCardContribution,
  type EmaPersonaCardSource,
} from "./persona-contract.js";
import {
  EmaWorldPluginRegistry,
  type EmaWorldCompanionDispatchRequest,
  type EmaWorldCompanionDispatchResult,
  type EmaWorldContribution,
  type EmaWorldFactory,
  type EmaWorldFactoryDeps,
  type EmaWorldMediaEnrichRequest,
  type RegisteredWorldPluginEntry,
} from "./world-contract.js";
import { createUseEmaRoutes } from "./routes.js";

export const USE_EMA_PACKAGE = "@penguinharness/use-ema";
export const USE_EMA_API_PREFIX = "/api/plugins/@penguinharness/use-ema";

/** Consumer-side structural interface matching Penguin Server's `Paths` capability. */
@Interface()
export abstract class PenguinPaths {
  abstract root: string;
}

/** One system app's three folders in a Penguin Project (PRFC-0036 `AppDataPaths`). */
export interface PenguinAppDataPaths {
  dataDir: string;
  cacheDir: string;
  stateDir: string;
}

/** Consumer-side structural interface matching Penguin Server's `AppData` capability (PRFC-0036). */
@Interface()
export abstract class PenguinAppData {
  abstract dataPaths(projectId: string, appId: string): Promise<PenguinAppDataPaths>;
}

@Module({
  contributes: {
    "PluginLibraryModule.cards": [
      {
        id: "use-ema.card",
        title: "EMA Studio",
        titleZh: "EMA 伴侣工坊",
        descriptionZh:
          "EverMemoryArchive 多伴侣工坊：创建与管理多个终身 AI 伴侣，支持基础设定、剧本与约束训练、实时陪伴对话（含内心独白与记忆档案）及外部世界按需接入。",
        shortDescription:
          "Multi-companion studio to create, train, chat with, and connect lifelong AI companions.",
        shortDescriptionZh: "多伴侣工坊：设定、训练、陪伴对话与外部世界按需接入。",
        category: "learning-life",
        icon: "icon.png",
        preinstall: false,
        onboarding: "ema",
      },
    ],
    "PluginLibraryModule.skills": [
      {
        id: "use-ema.skill.ema-world",
        name: "ema-world",
        path: "skills/ema-world",
      },
    ],
    "PluginLibraryModule.workbenches": [
      {
        id: "use-ema.workbench.ema",
        name: "ema",
        path: "workbenches/ema",
      },
    ],
    "HttpModule.routes": [
      {
        id: "UseEmaRoutes.routes",
        prefix: "/api/plugins/@penguinharness/use-ema",
        auth: "user",
        order: 69,
      },
    ],
  },
})
export class UseEmaPlugin {
  @Use() private readonly paths!: PenguinPaths;
  @Use() private readonly appData!: PenguinAppData;
  @Provide() personaRegistry!: EmaPersonaRegistry;
  @Provide() worldPluginRegistry!: EmaWorldPluginRegistry;
  @Bind("UseEmaRoutes.routes") routes!: Hono;
  worldHub!: SharedWorldHub;
  private mountedWorlds = new Map<string, EmaWorld>();

  /**
   * Optional HTTP Upgrade hook for worlds that accept inbound WebSocket connections
   * (e.g. Reverse OneBot 11 Universal WebSocket at `/world/qqbot/observer/ws`).
   */
  handleUpgrade(req: any, socket: any, head: Buffer): boolean {
    const pathname = (() => {
      try {
        return new URL(req.url || "/", "http://localhost").pathname;
      } catch {
        return "";
      }
    })();
    if (pathname === "/world/qqbot/observer/ws") {
      const qqbot = this.mountedWorlds.get("qqbot") as
        | (EmaWorld & { handleObserverWsUpgrade?: (r: any, s: any, h: Buffer) => boolean })
        | undefined;
      if (qqbot?.handleObserverWsUpgrade) {
        return qqbot.handleObserverWsUpgrade(req, socket, head);
      }
    }
    return false;
  }

  async setup({ contributions, effect }: ClassCtx) {
    const dataRoot = this.paths.root;
    let emaDataDir: string | undefined;
    if (this.appData && typeof this.appData.dataPaths === "function") {
      try {
        const resolved = await this.appData.dataPaths(DEFAULT_PENGUIN_PROJECT_ID, EMA_APP_ID);
        if (resolved && typeof resolved.dataDir === "string" && resolved.dataDir.trim()) {
          emaDataDir = resolved.dataDir;
        }
      } catch {
        // Brand-new server before default_project exists or system_agent held by user agent;
        // fall back cleanly to the deterministic PRFC-0032/0034 path under dataRoot.
      }
    }
    const emaConfig = ensureEmaGlobalConfig({ dataRoot, emaDataDir });

    const RESERVED_WORLD_IDS = new Set(["web", "bilibili", "channel", "routes"]);
    const worldsById = new Map<string, RegisteredWorldPluginEntry>();
    for (const entry of contributions.worlds ?? []) {
      const data = entry.data as unknown as EmaWorldContribution;
      const factory = entry.code as EmaWorldFactory | undefined;
      if (typeof data?.worldId !== "string" || typeof factory !== "function") continue;
      let safeWorldId: string;
      try {
        safeWorldId = assertSafeId(data.worldId, "worldId");
      } catch {
        continue;
      }
      if (RESERVED_WORLD_IDS.has(safeWorldId)) {
        throw new Error(
          `[use-ema] Contributed worldId '${safeWorldId}' collides with a reserved built-in world ID.`,
        );
      }
      if (worldsById.has(safeWorldId)) {
        throw new Error(
          `[use-ema] Duplicate world contribution for worldId '${safeWorldId}'.`,
        );
      }
      worldsById.set(safeWorldId, {
        contributionId: entry.id,
        worldId: safeWorldId,
        displayName:
          typeof data.displayName === "string" && data.displayName.trim()
            ? data.displayName.trim()
            : safeWorldId,
        description: typeof data.description === "string" ? data.description : undefined,
        packageName: typeof data.packageName === "string" ? data.packageName : undefined,
        capabilities: data.capabilities,
        configFields: Array.isArray(data.configFields) ? data.configFields : undefined,
        create: factory,
      });
    }

    const contributedWorldMeta: EmaWorldContribution[] = [...worldsById.values()].map(
      ({ create: _create, contributionId: _cid, ...meta }) => meta,
    );
    this.worldPluginRegistry = {
      list: () => contributedWorldMeta,
      get: (worldId: string) => {
        const found = worldsById.get(worldId);
        if (!found) return undefined;
        const { create: _create, contributionId: _cid, ...meta } = found;
        return meta;
      },
      createInstance: (worldId: string, deps: EmaWorldFactoryDeps) => {
        const found = worldsById.get(worldId);
        return found ? found.create(deps) : undefined;
      },
    };

    const closeStoresReverse = (stores: SqliteWorldStore[]) => {
      for (let i = stores.length - 1; i >= 0; i--) {
        try {
          stores[i].close();
        } catch {
          // Ignore already-closed store so every remaining store is still closed.
        }
      }
    };

    // Durable SQLite input batcher (RFC-0001): coalesces bursty World messages per (world, channel)
    // and uses deferredAck so messages survive restarts and never drop on transient delivery errors.
    const batcherDbPath = path.join(emaConfig.world.dataDir, "input-batcher.sqlite");
    const inputBatcher = new SimpleEmaInputBatcher({
      dbPath: batcherDbPath,
      debounceMs: 1200,
      maxWaitMs: 3000,
      deferredAck: true,
    });

    // Bounded content-addressed media scratchpad (SHA-256 dedup + 500 MiB / 7d LRU eviction)
    // for multimodal image/sticker perception without unbounded disk or context growth.
    const mediaScratchpad = new EmaMediaScratchpad({
      dir: path.join(emaConfig.world.dataDir, "media-scratchpad"),
    });

    // Per-persona serialized foreground queue & non-blocking D_0 / D_1 Micro-Dream coordinators
    const companionChains = new Map<string, Promise<unknown>>();
    const microDreamCoordinators = new Map<string, EmaMicroDreamCoordinator>();
    const channelLastPersona = new Map<string, string>();

    const getOrCreateMicroDreamCoordinator = (
      personaId: string,
      latestCfg: ReturnType<typeof loadEmaGlobalConfig>,
    ): EmaMicroDreamCoordinator | null => {
      const existing = microDreamCoordinators.get(personaId);
      if (existing) return existing;
      try {
        const coordinator = createCompanionMicroDreamCoordinator({
          personaId,
          personasDir: latestCfg.personasDir,
          globalCfg: latestCfg,
          runtime: { dataRoot, configPath: emaConfig.configPath, worldHub: this.worldHub },
        });
        microDreamCoordinators.set(personaId, coordinator);
        return coordinator;
      } catch {
        // Non-fatal: foreground chat continues even if background micro-dream fails to init.
        return null;
      }
    };

    const scheduleMicroDreamAfterBatch = (
      personaId: string,
      sessionId: string,
      latestCfg: ReturnType<typeof loadEmaGlobalConfig>,
    ) => {
      if (!sessionId) return;
      const coordinator = getOrCreateMicroDreamCoordinator(personaId, latestCfg);
      coordinator?.notifyBatchProcessed(sessionId);
    };

    const resolveTargetPersona = (
      worldId: string,
      preferredPersonaId?: string,
    ): { personaId: string; latestCfg: ReturnType<typeof loadEmaGlobalConfig> } | null => {
      const latestCfg = (() => {
        try {
          return loadEmaGlobalConfig(emaConfig.configPath);
        } catch {
          return emaConfig;
        }
      })();
      const personas = listPersonas(latestCfg.personasDir);
      const validIds = new Set(personas.map((p) => p.id));
      const boundInConfig =
        latestCfg.world.bindings && Object.hasOwn(latestCfg.world.bindings, worldId)
          ? latestCfg.world.bindings[worldId]
          : undefined;
      const candidates = [
        preferredPersonaId,
        boundInConfig,
        worldId === "qqbot" ? latestCfg.world.qqbot?.defaultPersona : undefined,
      ];
      const targetPersonaId = candidates.find(
        (id): id is string => typeof id === "string" && id.trim().length > 0 && validIds.has(id),
      );
      return targetPersonaId ? { personaId: targetPersonaId, latestCfg } : null;
    };

    // Non-blocking, interruptible per-channel defer manager driven by Agent's own prompt judgment
    const deferManager = new EmaChannelDeferManager({
      peekPending: (channelId) => inputBatcher.peekPending({ partId: channelId }),
      onExpire: async (entry) => {
        const preferred = entry.personaId ?? channelLastPersona.get(entry.channelId);
        const resolved = resolveTargetPersona(entry.world, preferred);
        if (!resolved) return;
        const { personaId, latestCfg } = resolved;
        const prev = companionChains.get(personaId) ?? Promise.resolve();
        const task = prev
          .catch(() => {})
          .then(async () => {
            // Re-check inside serialized chain: skip wakeup if real inbound arrived while queued.
            if (inputBatcher.peekPending({ partId: entry.channelId }).length > 0) {
              return;
            }
            const res = await dispatchWorldDeferElapsedToAgentSession(
              personaId,
              {
                world: entry.world,
                channelId: entry.channelId,
                waitedSeconds: entry.seconds,
                reason: entry.reason,
              },
              latestCfg.personasDir,
              {
                runtime: { dataRoot, configPath: emaConfig.configPath, worldHub: this.worldHub },
                globalCfg: latestCfg,
              },
            );
            if (res.sessionId) {
              scheduleMicroDreamAfterBatch(personaId, res.sessionId, latestCfg);
            }
            return res;
          });
        companionChains.set(personaId, task);
        await task;
      },
    });

    const batchSub = inputBatcher.onBatch(async (batch) => {
      if (batch.length === 0) return;
      const first = batch[0];
      const preferred =
        typeof first.metadata?.targetPersona === "string"
          ? first.metadata.targetPersona
          : undefined;
      const resolved = resolveTargetPersona(first.world, preferred);
      if (!resolved) return;

      const { personaId, latestCfg } = resolved;
      channelLastPersona.set(first.partId, personaId);
      deferManager.cancel(first.partId);
      const prev = companionChains.get(personaId) ?? Promise.resolve();
      const task = prev
        .catch(() => {})
        .then(async () => {
          // If the originating World supports pre-dispatch WS media enrichment (e.g. OneBot 11
          // Universal WebSocket `get_group_msg_history`), enrich any unattached `<faceType=4>` now.
          let enrichedBatch: ReadonlyArray<EmaInput> = batch;
          const worldInst = this.mountedWorlds.get(first.world) as
            | (EmaWorld & {
                ensureBatchFacesEnriched?: (b: ReadonlyArray<EmaInput>) => Promise<EmaInput[]>;
              })
            | undefined;
          if (worldInst?.ensureBatchFacesEnriched) {
            try {
              enrichedBatch = await worldInst.ensureBatchFacesEnriched(batch);
            } catch {
              // Non-fatal: proceed with original batch
            }
          }
          const res = await dispatchWorldInputToAgentSession(
            personaId,
            enrichedBatch,
            latestCfg.personasDir,
            {
              runtime: { dataRoot, configPath: emaConfig.configPath, worldHub: this.worldHub },
              globalCfg: latestCfg,
              mediaScratchpad,
            },
          );
          if (res.sessionId) {
            scheduleMicroDreamAfterBatch(personaId, res.sessionId, latestCfg);
          }
          return res;
        });
      companionChains.set(personaId, task);
      await task;
    });

    // Replay any pending/crashed items left in input-batcher.sqlite from a previous run.
    void inputBatcher.flush().catch(() => {});

    const dispatchToCompanion = async (
      req: EmaWorldCompanionDispatchRequest,
    ): Promise<EmaWorldCompanionDispatchResult | null> => {
      const resolved = resolveTargetPersona(req.worldId, req.preferredPersonaId);
      if (!resolved) return null;

      // Cancel any pending patience defer on this channel immediately when real inbound arrives.
      channelLastPersona.set(req.channelId, resolved.personaId);
      deferManager.cancel(req.channelId);

      const worldInput: EmaInput = {
        id: req.messageId || `msg_${req.worldId}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        world: req.worldId,
        partId: req.channelId,
        sender: {
          id: req.senderId || req.senderName,
          name: req.senderName,
        },
        content: req.content,
        timestamp: req.timestamp ?? Date.now(),
        ...(req.attachments && req.attachments.length > 0 ? { attachments: req.attachments } : {}),
        metadata: {
          ...(req.metadata ?? {}),
          targetPersona: resolved.personaId,
        },
      };
      inputBatcher.push(worldInput);
      return {
        personaId: resolved.personaId,
        replyText: "",
        handledByAgent: true,
      };
    };

    const enrichPendingMessage = async (
      req: EmaWorldMediaEnrichRequest,
    ): Promise<{ updatedInPlace: boolean } | null> => {
      // 1. Best case (0 extra turns): message is still pending in InputBatcher -> patch attachments in-place!
      if (inputBatcher.attachToPending(req.messageId, [req.attachment])) {
        return { updatedInPlace: true };
      }
      // 2. Message already flushed/started: push the late-arriving sticker image into the batcher
      // linked to the original message ID so the Agent still sees the real image via pure Push.
      const resolved = resolveTargetPersona(req.worldId, req.preferredPersonaId);
      if (!resolved) return null;
      deferManager.cancel(req.channelId);
      inputBatcher.push({
        id: `${req.messageId}:media:${Date.now().toString(36)}`,
        world: req.worldId,
        partId: req.channelId,
        sender: {
          id: req.senderId || "observer",
          name: req.senderName || "observer",
        },
        content: `[补充表情原图: ${req.summary}]`,
        timestamp: req.timestamp ?? Date.now(),
        replyTo: req.messageId,
        attachments: [req.attachment],
        metadata: { targetPersona: resolved.personaId, lateMediaEnrichFor: req.messageId },
      });
      return { updatedInPlace: false };
    };

    const extraWorlds: Array<{ worldId: string; world: EmaWorld }> = [];
    const worldStores: SqliteWorldStore[] = [];
    let hub: SharedWorldHub;
    try {
      for (const [worldId, entry] of worldsById.entries()) {
        const configuredDbPath =
          emaConfig.world.customDbPaths && Object.hasOwn(emaConfig.world.customDbPaths, worldId)
            ? emaConfig.world.customDbPaths[worldId]
            : undefined;
        const dbPath =
          typeof configuredDbPath === "string" && configuredDbPath.trim()
            ? configuredDbPath
            : path.join(emaConfig.world.dataDir, `${worldId}-world.sqlite`);
        const store = SqliteWorldStore.open(dbPath, worldId);
        worldStores.push(store);
        const world = entry.create({
          config: emaConfig,
          store,
          dbPath,
          dispatchToCompanion,
          enrichPendingMessage,
        });
        this.mountedWorlds.set(worldId, world);
        extraWorlds.push({ worldId, world });
      }

      hub = createWorldHubInstance({
        configPath: emaConfig.configPath,
        extraWorlds,
      });

      // Expose non-blocking `ema world defer` and factual `/world/pending` inbox peek on the hub.
      hub.router.serve(
        "/world/defer",
        async (ctx) => {
          if (ctx.method === "GET") {
            return { ok: true, defers: deferManager.list() };
          }
          const body = (ctx.body && typeof ctx.body === "object" ? ctx.body : {}) as {
            channelId?: string;
            world?: string;
            seconds?: number;
            reason?: string;
            personaId?: string;
            cancel?: boolean;
          };
          const channelId = typeof body.channelId === "string" ? body.channelId.trim() : "";
          if (!channelId) {
            return new Response(JSON.stringify({ error: "channelId is required." }), {
              status: 400,
              headers: { "content-type": "application/json" },
            });
          }
          if (body.cancel === true) {
            const cancelled = deferManager.cancel(channelId);
            return { ok: true, cancelled, channelId };
          }
          return deferManager.schedule({
            channelId,
            world: typeof body.world === "string" ? body.world : undefined,
            seconds: typeof body.seconds === "number" ? body.seconds : undefined,
            reason: typeof body.reason === "string" ? body.reason : undefined,
            personaId:
              typeof body.personaId === "string"
                ? body.personaId
                : channelLastPersona.get(channelId),
          });
        },
        "Non-blocking interruptible channel patience defer",
      );

      hub.router.serve(
        "/world/pending",
        (ctx) => {
          const channelId = ctx.query.get("channel")?.trim() || undefined;
          const world = ctx.query.get("world")?.trim() || undefined;
          const clearDefer = ctx.query.get("clearDefer") === "1";
          if (clearDefer && channelId) {
            deferManager.cancel(channelId);
          }
          const pendingInbound = inputBatcher.peekPending({
            ...(channelId ? { partId: channelId } : {}),
            ...(world ? { world } : {}),
          });
          return { ok: true, channelId: channelId ?? null, pendingInbound };
        },
        "Inspect unread pending inbound messages in InputBatcher",
      );

      hub.router.serve(
        "/world/dream/status",
        (ctx) => {
          if (ctx.method !== "GET") {
            return new Response(JSON.stringify({ error: "GET required." }), {
              status: 405,
              headers: { "content-type": "application/json" },
            });
          }
          const personaFilter = ctx.query.get("persona")?.trim() || undefined;
          const latestCfg = (() => {
            try {
              return loadEmaGlobalConfig(emaConfig.configPath);
            } catch {
              return emaConfig;
            }
          })();
          if (personaFilter) {
            let safeId: string;
            try {
              safeId = assertSafeId(personaFilter, "persona");
            } catch (err) {
              return new Response(
                JSON.stringify({ error: err instanceof Error ? err.message : "Invalid persona id." }),
                { status: 400, headers: { "content-type": "application/json" } },
              );
            }
            const existing = microDreamCoordinators.get(safeId);
            if (existing) {
              return { ok: true, personaId: safeId, status: existing.getStatus() };
            }
            const snapshot = readCompanionDreamStatusSnapshot({
              personaId: safeId,
              personasDir: latestCfg.personasDir,
              globalCfg: latestCfg,
            });
            if (!snapshot) {
              return new Response(JSON.stringify({ error: `Persona "${safeId}" not found.` }), {
                status: 404,
                headers: { "content-type": "application/json" },
              });
            }
            return { ok: true, personaId: safeId, status: snapshot };
          }
          const personas: Record<string, unknown> = {};
          for (const [pid, coord] of microDreamCoordinators.entries()) {
            personas[pid] = coord.getStatus();
          }
          return { ok: true, personas };
        },
        "Read-only inspection of D_0 / D_1 micro-dream status and Memory Index byte budget",
      );

      hub.router.serve(
        "/world/dream/trigger",
        async (ctx) => {
          if (ctx.method !== "POST") {
            return new Response(JSON.stringify({ error: "POST required." }), {
              status: 405,
              headers: { "content-type": "application/json" },
            });
          }
          if (ctx.body !== undefined && (typeof ctx.body !== "object" || ctx.body === null || Array.isArray(ctx.body))) {
            return new Response(JSON.stringify({ error: "JSON object body required." }), {
              status: 400,
              headers: { "content-type": "application/json" },
            });
          }
          const body = (ctx.body ?? {}) as Record<string, unknown>;
          if (body.personaId !== undefined && typeof body.personaId !== "string") {
            return new Response(JSON.stringify({ error: "personaId must be a string." }), {
              status: 400,
              headers: { "content-type": "application/json" },
            });
          }
          if (
            body.mode !== undefined &&
            body.mode !== "d0" &&
            body.mode !== "d1" &&
            body.mode !== "flush_idle"
          ) {
            return new Response(
              JSON.stringify({ error: "mode must be one of: d0, d1, flush_idle." }),
              { status: 400, headers: { "content-type": "application/json" } },
            );
          }
          if (
            body.forceSyncAgentsMd !== undefined &&
            typeof body.forceSyncAgentsMd !== "boolean"
          ) {
            return new Response(JSON.stringify({ error: "forceSyncAgentsMd must be a boolean." }), {
              status: 400,
              headers: { "content-type": "application/json" },
            });
          }
          if (body.routeSessionId !== undefined) {
            return new Response(
              JSON.stringify({ error: "routeSessionId override is not permitted on this endpoint." }),
              { status: 400, headers: { "content-type": "application/json" } },
            );
          }

          const latestCfg = (() => {
            try {
              return loadEmaGlobalConfig(emaConfig.configPath);
            } catch {
              return emaConfig;
            }
          })();
          const rawPersonaId =
            (typeof body.personaId === "string" && body.personaId.trim()) ||
            latestCfg.world.qqbot?.defaultPersona ||
            "";
          if (!rawPersonaId) {
            return new Response(JSON.stringify({ error: "personaId is required." }), {
              status: 400,
              headers: { "content-type": "application/json" },
            });
          }
          let personaId: string;
          try {
            personaId = assertSafeId(rawPersonaId, "personaId");
          } catch (err) {
            return new Response(
              JSON.stringify({ error: err instanceof Error ? err.message : "Invalid personaId." }),
              { status: 400, headers: { "content-type": "application/json" } },
            );
          }
          const validPersonaIds = new Set(listPersonas(latestCfg.personasDir).map((p) => p.id));
          if (!validPersonaIds.has(personaId)) {
            return new Response(JSON.stringify({ error: `Persona "${personaId}" not found.` }), {
              status: 404,
              headers: { "content-type": "application/json" },
            });
          }

          const coord = getOrCreateMicroDreamCoordinator(personaId, latestCfg);
          if (!coord) {
            return new Response(
              JSON.stringify({ error: `Unable to initialize coordinator for ${personaId}.` }),
              { status: 500, headers: { "content-type": "application/json" } },
            );
          }

          const mode = (body.mode as "d0" | "d1" | "flush_idle" | undefined) ?? "d0";
          if (mode === "d1") {
            const result = await coord.triggerD1({ force: true });
            if (!result) {
              return new Response(
                JSON.stringify({ ok: false, personaId, mode, error: "D_1 execution failed." }),
                { status: 500, headers: { "content-type": "application/json" } },
              );
            }
            return {
              ok: true,
              personaId,
              mode,
              summary: {
                skipped: result.skipped,
                accepted: result.accepted,
                reason: result.reason,
                rejectReason: result.rejectReason,
                bytesBefore: result.bytesBefore,
                bytesAfter: result.bytesAfter,
                attemptsRun: result.attemptsRun,
                bestForgottenCount: result.bestForgottenCount,
                bestAvgScore: result.bestAvgScore,
              },
              status: coord.getStatus(),
            };
          }
          if (mode === "flush_idle") {
            await coord.flushOnIdle();
            return { ok: true, personaId, mode, status: coord.getStatus() };
          }
          const chat = getPersonaChatState(personaId, latestCfg.personasDir);
          const sessionId = chat.worldRouteSessionId?.trim() || "";
          if (!sessionId) {
            return new Response(
              JSON.stringify({ error: `No active routeSessionId bound for ${personaId}.` }),
              { status: 400, headers: { "content-type": "application/json" } },
            );
          }
          const result = await coord.triggerD0(sessionId, {
            forceSyncAgentsMd: body.forceSyncAgentsMd === true,
          });
          if (!result) {
            return new Response(
              JSON.stringify({ ok: false, personaId, mode, error: "D_0 execution failed." }),
              { status: 500, headers: { "content-type": "application/json" } },
            );
          }
          return {
            ok: true,
            personaId,
            mode,
            summary: {
              status: result.status,
              skipped: result.skipped,
              reason: result.reason,
              usedFork: result.usedFork,
              archivedTurnsCount: result.archivedTurnsCount,
              indexBytesBefore: result.indexBytesBefore,
              indexBytesAfter: result.indexBytesAfter,
              agentsMdSynced: result.agentsMdSynced,
              d1Triggered: result.d1Triggered,
            },
            status: coord.getStatus(),
          };
        },
        "Manually trigger D_0 micro-dream, D_1 compression dream, or idle flush",
      );
    } catch (err) {
      batchSub.dispose();
      deferManager.dispose();
      inputBatcher.dispose();
      mediaScratchpad.dispose();
      closeStoresReverse(worldStores);
      throw err;
    }

    this.worldHub = hub;
    effect(() => {
      try {
        batchSub.dispose();
        deferManager.dispose();
        inputBatcher.dispose();
        mediaScratchpad.dispose();
        for (const coord of microDreamCoordinators.values()) {
          try {
            coord.dispose();
          } catch {
            // Ignore disposal error
          }
        }
        microDreamCoordinators.clear();
        hub.dispose();
      } finally {
        closeStoresReverse(worldStores);
      }
    });

    const byId = new Map<string, BuiltinPersonaEntry>();
    for (const entry of contributions.personas ?? []) {
      const data = entry.data as unknown as EmaPersonaCardContribution;
      const source = entry.code as EmaPersonaCardSource | undefined;
      if (typeof data?.personaId !== "string" || typeof source !== "function") continue;
      let safeId: string;
      try {
        safeId = assertSafeId(data.personaId, "personaId");
      } catch {
        continue;
      }
      let bundle: ReturnType<EmaPersonaCardSource>;
      try {
        bundle = source();
      } catch {
        continue;
      }
      if (!bundle || typeof bundle.personaDir !== "string") continue;
      const resolvedDir = path.resolve(bundle.personaDir);
      if (!fs.existsSync(resolvedDir)) continue;
      byId.set(safeId, {
        contributionId: entry.id,
        personaId: safeId,
        name: typeof data.name === "string" && data.name.trim() ? data.name.trim() : safeId,
        displayName:
          typeof data.displayName === "string" && data.displayName.trim()
            ? data.displayName.trim()
            : typeof data.name === "string" && data.name.trim()
              ? data.name.trim()
              : safeId,
        description: typeof data.description === "string" ? data.description : undefined,
        packageName: bundle.packageName ?? data.packageName,
        personaDir: resolvedDir,
      });
    }

    const builtinPersonas = [...byId.values()];
    this.personaRegistry = {
      list: () => builtinPersonas,
      get: (personaId: string) => byId.get(personaId),
    };
    this.routes = createUseEmaRoutes({
      dataRoot,
      configPath: emaConfig.configPath,
      builtinPersonas,
      worldPlugins: contributedWorldMeta,
      worldHub: this.worldHub,
    });
  }
}

export { EmaPersonaRegistry } from "./persona-contract.js";
export type {
  BuiltinPersonaEntry,
  EmaPersonaCardBundle,
  EmaPersonaCardContribution,
  EmaPersonaCardSource,
  EmaPersonaRegistrySlots,
} from "./persona-contract.js";
export { EmaWorldPluginRegistry } from "./world-contract.js";
export type {
  EmaWorldCompanionDispatchRequest,
  EmaWorldCompanionDispatchResult,
  EmaWorldConfigField,
  EmaWorldContribution,
  EmaWorldFactory,
  EmaWorldFactoryDeps,
  EmaWorldPluginRegistrySlots,
  RegisteredWorldPluginEntry,
} from "./world-contract.js";
export { createUseEmaRoutes } from "./routes.js";
export type { UseEmaRoutesDeps } from "./routes.js";
export * from "./module.js";

const plugin: Plugin = { modules: [UseEmaPlugin] };
export default plugin;
