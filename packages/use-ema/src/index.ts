/**
 * @penguinharness/use-ema — Penguin Hybrid Plugin for EverMemoryArchive (EMA).
 *
 * Contributes:
 * - `PluginLibraryModule.cards` with `onboarding: "ema"` so installing onto an Agent
 *   immediately opens the Multi-Companion Studio;
 * - `PluginLibraryModule.workbenches` shipping the zero-dependency `workbenches/ema` shell;
 * - `HttpModule.routes` mounting the Studio API at `/api/plugins/@penguinharness/use-ema`;
 * - `EmaBetaPlugin.personas` slot (`EmaBetaPersonaRegistry`) accepting built-in character card
 *   contributions from separate persona plugin packages.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parse as parseToml } from "smol-toml";
import { createQQBotWorld } from "@penguinharness/ema-world-qqbot/world";
import { Bind, Interface, Module, Provide, Use } from "@prismshadow/penguin-core/plugin";
import type { ClassCtx, Plugin } from "@prismshadow/penguin-core/plugin";
import type { Hono } from "hono";
import {
  BilibiliWorld,
  DEFAULT_BUDGET_POLICY,
  DEFAULT_PENGUIN_PROJECT_ID,
  EMA_APP_ID,
  EmaActivityScheduler,
  EmaChannelDeferManager,
  EmaMediaScratchpad,
  EmaMicroDreamCoordinator,
  EmaPersonalMemoStore,
  EmaSenseRegistry,
  MiniMaxTtsSynthesizer,
  SimpleEmaInputBatcher,
  createSttTranscriber,
  createWorldHubInstance,
  ensureEmaGlobalConfig,
  loadEmaGlobalConfig,
  loadEmaGlobalConfigFromText,
  readColdArchiveSceneVerbatim,
  readPersonalMemoSnapshot,
  resolveEpochChildScenes,
  SqliteWorldStore,
  validateBudgetPolicyConfig,
  type EmaBudgetPolicyConfig,
  type EmaInput,
  type EmaSttTranscriber,
  type EmaTtsSynthesizer,
  type EmaWorld,
  type SharedWorldHub,
} from "@prism-shadow/EverMemoryArchive";
import {
  assertSafeId,
  setDataRootOverride,
  closeAllBudgetLedgers,
  closeAllKernelStores,
  createCompanionActivityScheduler,
  createCompanionMicroDreamCoordinator,
  deliverProactiveIntentToWorld,
  dispatchWorldDeferElapsedToAgentSession,
  dispatchWorldInputToAgentSession,
  getOrCreateBudgetLedgerForPersona,
  getOrCreateKernelStore,
  getPersonaChatState,
  listPersonas,
  readCompanionActivityStatusSnapshot,
  readCompanionDreamStatusSnapshot,
  registerActiveActivityScheduler,
  unregisterActiveActivityScheduler,
  executeScheduledDailyStepOrLifeStep,
  readPersonaLifeRhythmConfig,
  registerLifeRhythmRescheduler,
  unregisterLifeRhythmRescheduler,
  runAutonomousWorldCycle,
  syncActorSleepScheduleTransition,
  syncDreamTelemetryIntoBudgetLedger,
  warnNonFatal,
} from "./module.js";
import {
  EmaBetaPersonaRegistry,
  type BuiltinPersonaEntry,
  type EmaPersonaCardContribution,
  type EmaPersonaCardSource,
} from "./persona-contract.js";
import {
  EmaBetaWorldPluginRegistry,
  type EmaWorldCompanionDispatchRequest,
  type EmaWorldCompanionDispatchResult,
  type EmaWorldContribution,
  type EmaWorldFactory,
  type EmaWorldFactoryDeps,
  type EmaWorldMediaEnrichRequest,
  type RegisteredWorldPluginEntry,
} from "./world-contract.js";
import { createEmaBetaRoutes } from "./routes.js";

export const USE_EMA_PACKAGE = "@local/ema-beta";
export const USE_EMA_API_PREFIX = "/api/plugins/@local/ema-beta";

/** Consumer-side structural interface matching Penguin Server's `Paths` capability. */
@Interface()
export abstract class EmaBetaPaths {
  abstract root: string;
}

/** One system app's three folders in a Penguin Project (PRFC-0036 `AppDataPaths`). */
export interface EmaBetaAppDataPaths {
  dataDir: string;
  cacheDir: string;
  stateDir: string;
}

/** Consumer-side structural interface matching Penguin Server's `AppData` capability (PRFC-0036). */
@Interface()
export abstract class EmaBetaAppData {
  abstract dataPaths(projectId: string, appId: string): Promise<EmaBetaAppDataPaths>;
}

@Module({
  contributes: {
    "PluginLibraryModule.cards": [
      {
        id: "ema-beta.card",
        title: "EMA (Beta)",
        titleZh: "测试版EMA",
        descriptionZh:
          "测试版EMA（@local/ema-beta）：基于 Penguin 内核重做，融合确定性轻世界内核（S0-S3）、Goal/Proposal、防风暴门禁与多伴侣工坊；与市场版 @penguinharness/use-ema 完全隔离。",
        shortDescription:
          "Multi-companion studio to create, train, chat with, and connect lifelong AI companions.",
        shortDescriptionZh: "多伴侣工坊：设定、训练、陪伴对话与外部世界按需接入。",
        category: "learning-life",
        icon: "icon.svg",
        preinstall: false,
        onboarding: "ema-beta",
      },
    ],
    "PluginLibraryModule.skills": [
      {
        id: "ema-beta.skill.ema-beta-world",
        name: "ema-beta-world",
        path: "skills/ema-beta-world",
      },
    ],
    "PluginLibraryModule.workbenches": [
      {
        id: "ema-beta.workbench.ema-beta",
        name: "ema-beta",
        path: "workbenches/ema-beta",
      },
    ],
    "HttpModule.routes": [
      {
        id: "EmaBetaRoutes.routes",
        prefix: "/api/plugins/@local/ema-beta",
        auth: "user",
        order: 70,
      },
    ],
  },
})
export class EmaBetaPlugin {
  @Use() private readonly paths!: EmaBetaPaths;
  @Use() private readonly appData!: EmaBetaAppData;
  @Provide() personaRegistry!: EmaBetaPersonaRegistry;
  @Provide() worldPluginRegistry!: EmaBetaWorldPluginRegistry;
  @Bind("EmaBetaRoutes.routes") routes!: Hono;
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
    if (
      pathname === "/world/ema-beta/qqbot/observer/ws" ||
      (pathname === "/world/qqbot/observer/ws" && this.mountedWorlds.has("qqbot"))
    ) {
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
    if (dataRoot) {
      setDataRootOverride(dataRoot);
      if (!process.env.EMA_PENGUIN_DATA_ROOT) {
        process.env.EMA_PENGUIN_DATA_ROOT = dataRoot;
      }
    }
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

    const RESERVED_WORLD_IDS = new Set(["channel", "routes"]);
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
      debounceMs: 1800,
      maxWaitMs: 4200,
      deferredAck: true,
    });

    // Senses registry (`EmaBetaPlugin.senses`): single-snapshot content-hash hot-reload of
    // `[senses.tts]` & `[senses.stt]` (including any referenced `api_key_file` contents),
    // publishing an atomic snapshot so one disabled sense never overwrites a healthy sense,
    // and failing closed immediately on deleted, unreadable, or malformed configs/key files.
    const senseRegistry = new EmaSenseRegistry();
    const MAX_SENSE_CONFIG_BYTES = 256 * 1024;
    const hashOptionalKeyFile = (filePath?: string): string => {
      if (!filePath || !filePath.trim()) return "none";
      let fd: number | null = null;
      try {
        const flags = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0);
        fd = fs.openSync(filePath.trim(), flags);
        const st = fs.fstatSync(fd);
        if (!st.isFile() || st.size > 4096) return "invalid";
        const buf = Buffer.alloc(st.size);
        const n = fs.readSync(fd, buf, 0, st.size, 0);
        return crypto.createHash("sha256").update(buf.subarray(0, n)).digest("hex");
      } catch (err: any) {
        return err?.code === "ENOENT" ? "missing" : "error";
      } finally {
        if (fd !== null) {
          try {
            fs.closeSync(fd);
          } catch {
            // Ignore close error
          }
        }
      }
    };
    let cachedSenseConfigHash = "";
    let cachedTtsKeyFilePath: string | undefined;
    let cachedSttKeyFilePath: string | undefined;
    const refreshSensesFromConfig = (): EmaTtsSynthesizer | null => {
      let rawBytes: Buffer;
      let fd: number | null = null;
      try {
        fd = fs.openSync(emaConfig.configPath, fs.constants.O_RDONLY);
        const st = fs.fstatSync(fd);
        if (!st.isFile() || st.size > MAX_SENSE_CONFIG_BYTES) {
          cachedSenseConfigHash = "";
          senseRegistry.setSnapshot({
            tts: null,
            ttsState: "invalid",
            stt: null,
            sttState: "invalid",
            configInvalid: true,
          });
          return null;
        }
        rawBytes = Buffer.alloc(st.size);
        const n = fs.readSync(fd, rawBytes, 0, st.size, 0);
        rawBytes = rawBytes.subarray(0, n);
      } catch (err: any) {
        cachedSenseConfigHash = "";
        const stMode = err?.code === "ENOENT" ? "disabled" : "invalid";
        senseRegistry.setSnapshot({
          tts: null,
          ttsState: stMode,
          stt: null,
          sttState: stMode,
          configInvalid: stMode === "invalid",
        });
        return null;
      } finally {
        if (fd !== null) {
          try {
            fs.closeSync(fd);
          } catch {
            // Ignore close error
          }
        }
      }

      const fileHash = crypto.createHash("sha256").update(rawBytes).digest("hex");
      const compositeCheckHash = `${fileHash}|${hashOptionalKeyFile(cachedTtsKeyFilePath)}|${hashOptionalKeyFile(cachedSttKeyFilePath)}`;
      if (compositeCheckHash === cachedSenseConfigHash) {
        return senseRegistry.getTts();
      }

      try {
        // Parse the EXACT same byte snapshot we just hashed (zero TOCTOU between hash and parse).
        const latest = loadEmaGlobalConfigFromText(rawBytes.toString("utf8"), emaConfig.configPath);
        const nextTtsKeyFile = latest.senses?.tts?.apiKeyFile;
        const nextSttKeyFile = latest.senses?.stt?.apiKeyFile;
        const nextTts = latest.senses?.tts
          ? new MiniMaxTtsSynthesizer({ config: latest.senses.tts })
          : null;
        const nextStt = latest.senses?.stt ? createSttTranscriber(latest.senses.stt) : null;
        senseRegistry.setSnapshot({
          tts: nextTts,
          ttsState: nextTts ? (nextTts.isConfigured ? "ready" : "disabled") : "disabled",
          stt: nextStt,
          sttState: nextStt ? (nextStt.isConfigured ? "ready" : "disabled") : "disabled",
          configInvalid: false,
        });
        cachedTtsKeyFilePath = nextTtsKeyFile;
        cachedSttKeyFilePath = nextSttKeyFile;
        cachedSenseConfigHash = `${fileHash}|${hashOptionalKeyFile(nextTtsKeyFile)}|${hashOptionalKeyFile(nextSttKeyFile)}`;
      } catch {
        // Fail closed: immediately revoke stale senses on invalid config so removed/corrupt
        // credentials cannot persist indefinitely.
        cachedSenseConfigHash = "";
        cachedTtsKeyFilePath = undefined;
        cachedSttKeyFilePath = undefined;
        senseRegistry.setSnapshot({
          tts: null,
          ttsState: "invalid",
          stt: null,
          sttState: "invalid",
          configInvalid: true,
        });
      }
      return senseRegistry.getTts();
    };
    const getSttTranscriber = (): EmaSttTranscriber | null => {
      refreshSensesFromConfig();
      return senseRegistry.getStt();
    };
    refreshSensesFromConfig();

    // Bounded content-addressed media scratchpad (SHA-256 dedup + 500 MiB / 7d LRU eviction)
    // for multimodal image/sticker perception & inbound SILK voice decoding + STT transcription.
    const mediaScratchpad = new EmaMediaScratchpad({
      dir: path.join(emaConfig.world.dataDir, "media-scratchpad"),
      getAudioTranscriber: getSttTranscriber,
    });

    // Per-persona serialized foreground queue, non-blocking D_0/D_1 Micro-Dream & Autonomous Activity schedulers
    const companionChains = new Map<string, Promise<unknown>>();
    const microDreamCoordinators = new Map<string, EmaMicroDreamCoordinator>();
    const activitySchedulers = new Map<string, EmaActivityScheduler>();
    const personalMemoStores = new Map<string, { dbPath: string; store: EmaPersonalMemoStore }>();
    const channelLastPersona = new Map<string, string>();

    const getOrCreatePersonalMemoStore = (
      personaId: string,
      latestCfg: ReturnType<typeof loadEmaGlobalConfig>,
    ): EmaPersonalMemoStore => {
      const resolvedDbPath = path.resolve(latestCfg.personasDir, personaId, "personal-memo.sqlite");
      const existing = personalMemoStores.get(personaId);
      if (existing) {
        if (existing.dbPath === resolvedDbPath) {
          return existing.store;
        }
        try {
          existing.store.dispose();
        } catch {
          // Ignore close error on personasDir change
        }
        personalMemoStores.delete(personaId);
      }
      const store = new EmaPersonalMemoStore(resolvedDbPath);
      personalMemoStores.set(personaId, { dbPath: resolvedDbPath, store });
      return store;
    };

    const getOrCreateActivityScheduler = (
      personaId: string,
      latestCfg: ReturnType<typeof loadEmaGlobalConfig>,
      options?: { startTimer?: boolean },
    ): EmaActivityScheduler | null => {
      const kStore = getOrCreateKernelStore(latestCfg);
      const actorEnabled = kStore.ensurePresence(personaId).enabled;
      const existing = activitySchedulers.get(personaId);
      if (existing) {
        if (options?.startTimer && actorEnabled) existing.start();
        return existing;
      }
      try {
        const scheduler = createCompanionActivityScheduler({
          personaId,
          personasDir: latestCfg.personasDir,
          globalCfg: latestCfg,
          runtime: { dataRoot, configPath: emaConfig.configPath, worldHub: this.worldHub },
          onQuietHoursTransition: async ({ inQuietHours, nowMs, isInitialStart }) => {
            const freshCfg = (() => {
              try {
                return loadEmaGlobalConfig(emaConfig.configPath);
              } catch {
                return latestCfg;
              }
            })();
            // Boot invariant: zero model calls during setup() initial boot; schedule dream consolidation on timer crossing only
            const coordinator = isInitialStart ? null : getOrCreateMicroDreamCoordinator(personaId, freshCfg);
            await syncActorSleepScheduleTransition(personaId, {
              inQuietHours,
              nowMs,
              globalCfg: freshCfg,
              personasDir: freshCfg.personasDir,
              coordinator,
            });
          },
          onActorWakeupCompleted: (sessionId) => {
            if (sessionId) {
              scheduleMicroDreamAfterBatch(personaId, sessionId, latestCfg);
            }
            const storeNow = getOrCreateKernelStore(latestCfg);
            if (
              storeNow.ensurePresence(personaId).enabled &&
              !storeNow.isKillSwitchDisabled("autonomous_cycle")
            ) {
              const hourKey = new Date().toISOString().slice(0, 13);
              void runAutonomousWorldCycle(personaId, {
                personasDir: latestCfg.personasDir,
                globalCfg: latestCfg,
                runtime: { dataRoot, configPath: emaConfig.configPath, worldHub: this.worldHub },
                cycleKey: `organic_${sessionId || hourKey}`,
              }).catch((err) => {
                warnNonFatal("index:organic-autonomous-cycle", err);
              });
            }
          },
          deliverIntent: async (intent) => {
            if (!this.worldHub) {
              return { status: "failed", reason: "world_hub_unavailable" };
            }
            if (inputBatcher.peekPending({ partId: intent.channelId }).length > 0) {
              return { status: "skipped_busy", reason: "pending_inbound_on_channel" };
            }
            return await deliverProactiveIntentToWorld(
              personaId,
              intent,
              this.worldHub,
              latestCfg.personasDir,
              latestCfg,
            );
          },
        });
        if (options?.startTimer && actorEnabled) {
          scheduler.start();
        }
        activitySchedulers.set(personaId, scheduler);
        registerActiveActivityScheduler(personaId, scheduler);
        return scheduler;
      } catch (err) {
        console.warn(
          `[EmaBetaPlugin] Failed to initialize ActivityScheduler for ${personaId}:`,
          err instanceof Error ? err.message : String(err),
        );
        return null;
      }
    };

    const getOrCreateMicroDreamCoordinator = (
      personaId: string,
      latestCfg: ReturnType<typeof loadEmaGlobalConfig>,
    ): EmaMicroDreamCoordinator | null => {
      const existing = microDreamCoordinators.get(personaId);
      if (existing) return existing;
      try {
        const activityScheduler = getOrCreateActivityScheduler(personaId, latestCfg, {
          startTimer: true,
        });
        const coordinator = createCompanionMicroDreamCoordinator({
          personaId,
          personasDir: latestCfg.personasDir,
          globalCfg: latestCfg,
          runtime: { dataRoot, configPath: emaConfig.configPath, worldHub: this.worldHub },
          activityStore: activityScheduler?.store,
          onOpenLoopsUpdated: () => {
            activityScheduler?.rescheduleIfEarlierOpenLoop();
          },
        });
        microDreamCoordinators.set(personaId, coordinator);
        return coordinator;
      } catch (err) {
        console.warn(
          `[EmaBetaPlugin] Failed to initialize MicroDreamCoordinator for ${personaId}:`,
          err instanceof Error ? err.message : String(err),
        );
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

    const routeTupleKey = (world: string | undefined, channelId: string): string => {
      const ch = channelId.trim();
      const w = world?.trim() || (ch.includes(":") ? ch.split(":")[0] : "world");
      return `${w}|${ch}`;
    };

    // Non-blocking, interruptible per-(world, channel) defer manager driven by Agent's own prompt judgment
    const deferManager = new EmaChannelDeferManager({
      peekPending: (channelId, world) =>
        inputBatcher.peekPending({
          ...(world ? { world } : {}),
          partId: channelId,
        }),
      onExpire: async (entry) => {
        const preferred =
          entry.personaId ?? channelLastPersona.get(routeTupleKey(entry.world, entry.channelId));
        const resolved = resolveTargetPersona(entry.world, preferred);
        if (!resolved) return;
        const { personaId, latestCfg } = resolved;
        const prev = companionChains.get(personaId) ?? Promise.resolve();
        const task = prev
          .catch(() => {})
          .then(async () => {
            // Re-check inside serialized chain: skip wakeup if real inbound arrived on this exact (world, channel).
            if (
              inputBatcher.peekPending({ world: entry.world, partId: entry.channelId }).length > 0
            ) {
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
      channelLastPersona.set(routeTupleKey(first.world, first.partId), personaId);
      deferManager.cancel(first.partId, first.world);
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
          // Record per-route inbound watermark safely (never block or fail foreground chat on SQLite error).
          try {
            const activityScheduler = getOrCreateActivityScheduler(personaId, latestCfg, {
              startTimer: true,
            });
            const uniqueRoutes = new Map<string, { world: string; channelId: string; nowMs: number }>();
            for (const item of enrichedBatch) {
              const key = `${item.world}|${item.partId}`;
              const ts = typeof item.timestamp === "number" && Number.isFinite(item.timestamp) ? item.timestamp : Date.now();
              const prev = uniqueRoutes.get(key);
              if (!prev || ts > prev.nowMs) {
                uniqueRoutes.set(key, { world: item.world, channelId: item.partId, nowMs: ts });
              }
            }
            for (const r of uniqueRoutes.values()) {
              activityScheduler?.recordUserInbound({
                world: r.world,
                channelId: r.channelId,
                scope: r.channelId,
                nowMs: r.nowMs,
              });
            }
          } catch (err) {
            console.warn(
              `[EmaBetaPlugin] Non-fatal activity inbound watermark error:`,
              err instanceof Error ? err.message : String(err),
            );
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

      // Cancel any pending patience defer on this exact (world, channel) immediately when real inbound arrives.
      channelLastPersona.set(routeTupleKey(req.worldId, req.channelId), resolved.personaId);
      deferManager.cancel(req.channelId, req.worldId);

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
      deferManager.cancel(req.channelId, req.worldId);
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

    // Senses registry is initialized above alongside mediaScratchpad (hot-reloaded on demand).

    const extraWorlds: Array<{ worldId: string; world: EmaWorld }> = [];
    const worldStores: SqliteWorldStore[] = [];
    let hub: SharedWorldHub;
    try {
      for (const [worldId, entry] of worldsById.entries()) {
        const configuredDbPath =
          emaConfig.world.customDbPaths && Object.hasOwn(emaConfig.world.customDbPaths, worldId)
            ? emaConfig.world.customDbPaths[worldId]
            : undefined;
        const defaultDbPath =
          worldId === "bilibili"
            ? emaConfig.world.bilibili.dbPath
            : worldId === "web"
              ? emaConfig.world.web.dbPath
              : path.join(emaConfig.world.dataDir, `${worldId}-world.sqlite`);
        const dbPath =
          typeof configuredDbPath === "string" && configuredDbPath.trim()
            ? configuredDbPath
            : defaultDbPath;
        const isSelfManagedDbWorld = worldId === "bilibili" || worldId === "web";
        const storeDbPath = isSelfManagedDbWorld
          ? path.join(emaConfig.world.dataDir, `${worldId}-plugin-store.sqlite`)
          : dbPath;
        let lazyStore: SqliteWorldStore | null = null;
        const store: SqliteWorldStore = isSelfManagedDbWorld
          ? new Proxy({} as SqliteWorldStore, {
              get(_target, prop) {
                if (!lazyStore) {
                  lazyStore = SqliteWorldStore.open(storeDbPath, worldId);
                  worldStores.push(lazyStore);
                }
                const val = (lazyStore as any)[prop];
                return typeof val === "function" ? val.bind(lazyStore) : val;
              },
            })
          : (() => {
              const opened = SqliteWorldStore.open(storeDbPath, worldId);
              worldStores.push(opened);
              return opened;
            })();
        const world = entry.create({
          config: emaConfig,
          store,
          dbPath,
          getTtsSynthesizer: refreshSensesFromConfig,
          dispatchToCompanion,
          enrichPendingMessage,
        });
        this.mountedWorlds.set(worldId, world);
        extraWorlds.push({ worldId, world });
      }

      const installedWorlds = new Set<string>(
        Array.isArray((emaConfig.world as { installed?: unknown }).installed)
          ? ((emaConfig.world as { installed?: unknown[] }).installed ?? [])
              .map((x) => String(x))
              .filter(Boolean)
          : [],
      );
      try {
        if (fs.existsSync(emaConfig.configPath)) {
          const rawToml = parseToml(fs.readFileSync(emaConfig.configPath, "utf8")) as Record<string, any>;
          if (Array.isArray(rawToml?.world?.installed)) {
            for (const item of rawToml.world.installed) {
              if (typeof item === "string" && item.trim()) installedWorlds.add(item.trim());
            }
          }
          if (rawToml?.world?.installed_by_persona && typeof rawToml.world.installed_by_persona === "object") {
            for (const arr of Object.values(rawToml.world.installed_by_persona)) {
              if (Array.isArray(arr)) {
                for (const item of arr) {
                  if (typeof item === "string" && item.trim()) installedWorlds.add(item.trim());
                }
              }
            }
          }
        }
      } catch {
        // non-fatal config parse fallback
      }

      if (installedWorlds.has("qqbot") && !worldsById.has("qqbot")) {
        const qqbotCfg = emaConfig.world.qqbot ?? {
          dbPath: path.join(emaConfig.world.dataDir, "qqbot-world.sqlite"),
          appId: "",
          transport: "websocket" as const,
          sandbox: false,
        };
        const qqStore = SqliteWorldStore.open(qqbotCfg.dbPath, "qqbot");
        worldStores.push(qqStore);
        let qqWorld!: ReturnType<typeof createQQBotWorld>;
        qqWorld = createQQBotWorld({
          config: qqbotCfg,
          store: qqStore,
          getTtsSynthesizer: refreshSensesFromConfig,
          importedPersonas: listPersonas(emaConfig.personasDir).map((p) => p.id),
          onInbound: async (input) => {
            if (!input.content.trim() && (!input.attachments || input.attachments.length === 0)) {
              return;
            }
            const preferredPersonaId =
              typeof input.metadata?.targetPersona === "string"
                ? input.metadata.targetPersona
                : undefined;
            const res = await dispatchToCompanion({
              worldId: "qqbot",
              channelId: input.partId,
              senderId: input.sender.id,
              senderName: input.sender.name,
              messageId: input.id,
              timestamp: input.timestamp,
              content: input.content,
              attachments: input.attachments,
              metadata: input.metadata,
              preferredPersonaId,
            });
            if (!res) {
              throw new Error("尚未绑定回复伴侣：请在 Studio 外部世界卡片中选择一位绑定伴侣。");
            }
            if (!res.handledByAgent && res.replyText?.trim()) {
              await qqWorld.replyToChannel(input.partId, res.replyText.trim(), {
                replyToMsgId: input.id,
              });
            }
          },
          onObserverFaceLateMatch: async (match) => {
            await enrichPendingMessage({
              worldId: "qqbot",
              channelId: match.channelId,
              messageId: match.messageId,
              summary: match.summary,
              attachment: match.attachment,
              senderId: match.senderId,
              senderName: match.senderName,
              timestamp: match.timestamp,
              preferredPersonaId: match.targetPersona,
            });
          },
        });
        this.mountedWorlds.set("qqbot", qqWorld);
        extraWorlds.push({ worldId: "qqbot", world: qqWorld });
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
          const world = typeof body.world === "string" ? body.world.trim() || undefined : undefined;
          if (body.cancel === true) {
            const cancelled = deferManager.cancel(channelId, world);
            return { ok: true, cancelled, world: world ?? null, channelId };
          }
          return deferManager.schedule({
            channelId,
            world,
            seconds: typeof body.seconds === "number" ? body.seconds : undefined,
            reason: typeof body.reason === "string" ? body.reason : undefined,
            personaId:
              typeof body.personaId === "string"
                ? body.personaId
                : channelLastPersona.get(routeTupleKey(world, channelId)),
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
            deferManager.cancel(channelId, world);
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
          const dreamKernel = getOrCreateKernelStore(latestCfg);
          if (!dreamKernel.ensurePresence(personaId).enabled) {
            return new Response(JSON.stringify({ error: "ACTOR_DISABLED_FAIL_CLOSED" }), {
              status: 409,
              headers: { "content-type": "application/json" },
            });
          }
          if (dreamKernel.isKillSwitchDisabled("dreaming")) {
            return new Response(JSON.stringify({ error: "KILL_SWITCH_ACTIVE:dreaming" }), {
              status: 409,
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
      const loadLatestMemCfg = () => {
        try {
          return loadEmaGlobalConfig(emaConfig.configPath);
        } catch {
          return emaConfig;
        }
      };
      const resolveMemoryPersonaId = (rawPersona: string | null, latestCfg: ReturnType<typeof loadEmaGlobalConfig>): string | null => {
        const validIds = new Set(listPersonas(latestCfg.personasDir).map((p) => p.id));
        if (rawPersona && rawPersona.trim()) {
          const safe = assertSafeId(rawPersona.trim(), "persona");
          return validIds.has(safe) ? safe : null;
        }
        const pinned = Object.keys(latestCfg.activities?.personas || {}).find((id) => validIds.has(id));
        if (pinned) return pinned;
        const first = [...validIds][0];
        return first || null;
      };
      hub.router.serve(
        "/world/memory/scenes",
        (ctx) => {
          if (ctx.method !== "GET") {
            return new Response(JSON.stringify({ error: "GET required." }), {
              status: 405,
              headers: { "content-type": "application/json" },
            });
          }
          const latestCfg = loadLatestMemCfg();
          let personaId: string | null;
          try {
            personaId = resolveMemoryPersonaId(ctx.query.get("persona"), latestCfg);
          } catch (err) {
            return new Response(
              JSON.stringify({ error: err instanceof Error ? err.message : "Invalid persona." }),
              { status: 400, headers: { "content-type": "application/json" } },
            );
          }
          if (!personaId) {
            return new Response(JSON.stringify({ error: "Persona not found." }), {
              status: 404,
              headers: { "content-type": "application/json" },
            });
          }
          const statePath = path.join(latestCfg.personasDir, personaId, "cognitive-state.json");
          const state = fs.existsSync(statePath)
            ? JSON.parse(fs.readFileSync(statePath, "utf8"))
            : { memoryIndex: [], l1MemoryIndex: [] };
          return {
            ok: true,
            personaId,
            l1Epochs: state.l1MemoryIndex || [],
            scenes: (state.memoryIndex || []).map((s: any) => ({
              sceneId: s.sceneId,
              order: s.order,
              title: s.title,
              setting: s.setting,
              scope: s.scope,
              rolledUpIntoEpochId: s.rolledUpIntoEpochId,
            })),
          };
        },
        "List L1 epochs and L0 scene pointers for verbatim cold-archive lookup",
      );
      hub.router.serve(
        "/world/memory/scene",
        (ctx) => {
          if (ctx.method !== "GET") {
            return new Response(JSON.stringify({ error: "GET required." }), {
              status: 405,
              headers: { "content-type": "application/json" },
            });
          }
          const latestCfg = loadLatestMemCfg();
          let personaId: string | null;
          try {
            personaId = resolveMemoryPersonaId(ctx.query.get("persona"), latestCfg);
          } catch (err) {
            return new Response(
              JSON.stringify({ error: err instanceof Error ? err.message : "Invalid persona." }),
              { status: 400, headers: { "content-type": "application/json" } },
            );
          }
          if (!personaId) {
            return new Response(JSON.stringify({ error: "Persona not found." }), {
              status: 404,
              headers: { "content-type": "application/json" },
            });
          }
          const sceneId = (ctx.query.get("sceneId") || ctx.path.replace(/^\/world\/memory\/scene\/?/, "")).trim();
          if (!sceneId) {
            return new Response(JSON.stringify({ error: "sceneId is required." }), {
              status: 400,
              headers: { "content-type": "application/json" },
            });
          }
          const archiveDbPath = path.join(latestCfg.personasDir, personaId, "cold-archive.sqlite");
          const scene = readColdArchiveSceneVerbatim(archiveDbPath, sceneId);
          if (!scene) {
            return new Response(JSON.stringify({ error: `Scene "${sceneId}" not found in cold archive.` }), {
              status: 404,
              headers: { "content-type": "application/json" },
            });
          }
          return { ok: true, personaId, scene };
        },
        "Read verbatim original turns for a cold-archive sceneId (RFC-0009 r_k=retrieve)",
      );
      hub.router.serve(
        "/world/memory/epoch",
        (ctx) => {
          if (ctx.method !== "GET") {
            return new Response(JSON.stringify({ error: "GET required." }), {
              status: 405,
              headers: { "content-type": "application/json" },
            });
          }
          const latestCfg = loadLatestMemCfg();
          let personaId: string | null;
          try {
            personaId = resolveMemoryPersonaId(ctx.query.get("persona"), latestCfg);
          } catch (err) {
            return new Response(
              JSON.stringify({ error: err instanceof Error ? err.message : "Invalid persona." }),
              { status: 400, headers: { "content-type": "application/json" } },
            );
          }
          if (!personaId) {
            return new Response(JSON.stringify({ error: "Persona not found." }), {
              status: 404,
              headers: { "content-type": "application/json" },
            });
          }
          const epochId = (ctx.query.get("epochId") || ctx.path.replace(/^\/world\/memory\/epoch\/?/, "")).trim();
          if (!epochId) {
            return new Response(JSON.stringify({ error: "epochId is required." }), {
              status: 400,
              headers: { "content-type": "application/json" },
            });
          }
          const statePath = path.join(latestCfg.personasDir, personaId, "cognitive-state.json");
          if (!fs.existsSync(statePath)) {
            return new Response(JSON.stringify({ error: `Epoch "${epochId}" not found.` }), {
              status: 404,
              headers: { "content-type": "application/json" },
            });
          }
          const state = JSON.parse(fs.readFileSync(statePath, "utf8"));
          const resolved = resolveEpochChildScenes(state, epochId);
          if (!resolved) {
            return new Response(JSON.stringify({ error: `Epoch "${epochId}" not found.` }), {
              status: 404,
              headers: { "content-type": "application/json" },
            });
          }
          return { ok: true, personaId, epoch: resolved.epoch, childScenes: resolved.childScenes };
        },
        "Expand an L1 epochId into its child L0 scene pointers",
      );
      hub.router.serve(
        "/world/activity/status",
        (ctx) => {
          if (ctx.method !== "GET") {
            return new Response(JSON.stringify({ error: "GET required." }), {
              status: 405,
              headers: { "content-type": "application/json", "cache-control": "no-store" },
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
                { status: 400, headers: { "content-type": "application/json", "cache-control": "no-store" } },
              );
            }
            const existing = activitySchedulers.get(safeId);
            if (existing) {
              return new Response(
                JSON.stringify({
                  ok: true,
                  personaId: safeId,
                  status: existing.getStatus(),
                }),
                { status: 200, headers: { "content-type": "application/json", "cache-control": "no-store" } },
              );
            }
            const snap = readCompanionActivityStatusSnapshot({
              personaId: safeId,
              personasDir: latestCfg.personasDir,
              globalCfg: latestCfg,
            });
            if (!snap) {
              return new Response(JSON.stringify({ error: `Persona "${safeId}" not found.` }), {
                status: 404,
                headers: { "content-type": "application/json", "cache-control": "no-store" },
              });
            }
            return new Response(
              JSON.stringify({ ok: true, personaId: safeId, status: snap.status }),
              { status: 200, headers: { "content-type": "application/json", "cache-control": "no-store" } },
            );
          }
          const personas: Record<string, unknown> = {};
          for (const [pid, sched] of activitySchedulers.entries()) {
            personas[pid] = sched.getStatus();
          }
          return new Response(JSON.stringify({ ok: true, personas }), {
            status: 200,
            headers: { "content-type": "application/json", "cache-control": "no-store" },
          });
        },
        "Read-only summary inspection of Open Loops, Dream Journal & Quiet Policy status",
      );

      hub.router.serve(
        "/world/senses/status",
        (ctx) => {
          if (ctx.method !== "GET") {
            return new Response(JSON.stringify({ error: "GET required." }), {
              status: 405,
              headers: { "content-type": "application/json", "cache-control": "no-store" },
            });
          }
          refreshSensesFromConfig();
          return new Response(
            JSON.stringify({ ok: true, senses: senseRegistry.getPublicStatus() }),
            {
              status: 200,
              headers: { "content-type": "application/json", "cache-control": "no-store" },
            },
          );
        },
        "Read-only secret-free status of configured Senses (TTS & STT / SILK voice codecs)",
      );

      hub.router.serve(
        "/world/personal/memos",
        (ctx) => {
          const noStoreHeaders = {
            "content-type": "application/json",
            "cache-control": "no-store",
          };
          const latestCfg = (() => {
            try {
              return loadEmaGlobalConfig(emaConfig.configPath);
            } catch {
              return emaConfig;
            }
          })();
          const validIds = new Set(listPersonas(latestCfg.personasDir).map((p) => p.id));

          if (ctx.method === "GET") {
            const explicitScope = ctx.query.get("scope")?.trim() || "";
            if (!explicitScope) {
              return new Response(
                JSON.stringify({ error: "Explicit non-empty scope query parameter is required." }),
                { status: 400, headers: noStoreHeaders },
              );
            }
            const rawPid =
              ctx.query.get("persona")?.trim() ||
              latestCfg.world.qqbot?.defaultPersona?.trim() ||
              (validIds.size === 1 ? [...validIds][0] : "");
            if (!rawPid) {
              return new Response(JSON.stringify({ error: "persona query parameter is required." }), {
                status: 400,
                headers: noStoreHeaders,
              });
            }
            let safeId: string;
            try {
              safeId = assertSafeId(rawPid, "persona");
            } catch (err) {
              return new Response(
                JSON.stringify({ error: err instanceof Error ? err.message : "Invalid persona." }),
                { status: 400, headers: noStoreHeaders },
              );
            }
            if (!validIds.has(safeId)) {
              return new Response(JSON.stringify({ error: `Persona "${safeId}" not found.` }), {
                status: 404,
                headers: noStoreHeaders,
              });
            }
            const limitRaw = ctx.query.get("limit");
            const limit = limitRaw ? Number(limitRaw) : undefined;
            if (limitRaw && (!Number.isInteger(limit) || (limit as number) <= 0)) {
              return new Response(JSON.stringify({ error: "limit must be a positive integer." }), {
                status: 400,
                headers: noStoreHeaders,
              });
            }
            const dbPath = path.resolve(latestCfg.personasDir, safeId, "personal-memo.sqlite");
            try {
              const cached = personalMemoStores.get(safeId);
              const query = {
                kind: (ctx.query.get("kind")?.trim() || undefined) as any,
                status: (ctx.query.get("status")?.trim() || undefined) as any,
                tag: ctx.query.get("tag")?.trim() || undefined,
                query: ctx.query.get("q")?.trim() || undefined,
                scope: explicitScope,
                limit,
              };
              const snap =
                cached && cached.dbPath === dbPath
                  ? cached.store.readConsistentSnapshot(query)
                  : readPersonalMemoSnapshot(dbPath, query);
              return new Response(
                JSON.stringify({ ok: true, personaId: safeId, scope: explicitScope, ...snap }),
                { status: 200, headers: noStoreHeaders },
              );
            } catch (err) {
              return new Response(
                JSON.stringify({ error: err instanceof Error ? err.message : "Invalid query." }),
                { status: 400, headers: noStoreHeaders },
              );
            }
          }

          if (ctx.method !== "POST") {
            return new Response(JSON.stringify({ error: "GET or POST required." }), {
              status: 405,
              headers: noStoreHeaders,
            });
          }
          if (!ctx.body || typeof ctx.body !== "object" || Array.isArray(ctx.body)) {
            return new Response(JSON.stringify({ error: "JSON object body required." }), {
              status: 400,
              headers: noStoreHeaders,
            });
          }
          const body = ctx.body as Record<string, unknown>;
          const explicitScope = typeof body.scope === "string" ? body.scope.trim() : "";
          if (!explicitScope) {
            return new Response(
              JSON.stringify({ error: "Explicit non-empty scope string is required." }),
              { status: 400, headers: noStoreHeaders },
            );
          }
          const rawPid =
            (typeof body.personaId === "string" && body.personaId.trim()) ||
            latestCfg.world.qqbot?.defaultPersona?.trim() ||
            (validIds.size === 1 ? [...validIds][0] : "");
          if (!rawPid) {
            return new Response(JSON.stringify({ error: "personaId is required." }), {
              status: 400,
              headers: noStoreHeaders,
            });
          }
          let safeId: string;
          try {
            safeId = assertSafeId(rawPid, "personaId");
          } catch (err) {
            return new Response(
              JSON.stringify({ error: err instanceof Error ? err.message : "Invalid personaId." }),
              { status: 400, headers: noStoreHeaders },
            );
          }
          if (!validIds.has(safeId)) {
            return new Response(JSON.stringify({ error: `Persona "${safeId}" not found.` }), {
              status: 404,
              headers: noStoreHeaders,
            });
          }
          try {
            const store = getOrCreatePersonalMemoStore(safeId, latestCfg);
            const item = store.addItem({
              kind: body.kind as any,
              title: body.title as string,
              content: body.content as string | undefined,
              tags: body.tags as string[] | undefined,
              priority: body.priority as any,
              dueAtMs: body.dueAtMs as number | null | undefined,
              scope: explicitScope,
            });
            return new Response(
              JSON.stringify({ ok: true, personaId: safeId, item }),
              { status: 200, headers: noStoreHeaders },
            );
          } catch (err) {
            return new Response(
              JSON.stringify({ error: err instanceof Error ? err.message : "Invalid memo payload." }),
              { status: 400, headers: noStoreHeaders },
            );
          }
        },
        "Scoped personal todos, memos, and bookmarks (strict explicit scope required)",
      );

      hub.router.serve(
        "/world/personal/memos/:id/action",
        (ctx) => {
          const noStoreHeaders = {
            "content-type": "application/json",
            "cache-control": "no-store",
          };
          if (ctx.method !== "POST") {
            return new Response(JSON.stringify({ error: "POST required." }), {
              status: 405,
              headers: noStoreHeaders,
            });
          }
          if (!ctx.body || typeof ctx.body !== "object" || Array.isArray(ctx.body)) {
            return new Response(JSON.stringify({ error: "JSON object body required." }), {
              status: 400,
              headers: noStoreHeaders,
            });
          }
          const latestCfg = (() => {
            try {
              return loadEmaGlobalConfig(emaConfig.configPath);
            } catch {
              return emaConfig;
            }
          })();
          const validIds = new Set(listPersonas(latestCfg.personasDir).map((p) => p.id));
          const body = ctx.body as Record<string, unknown>;
          const explicitScope = typeof body.scope === "string" ? body.scope.trim() : "";
          if (!explicitScope) {
            return new Response(
              JSON.stringify({ error: "Explicit non-empty scope string is required for memo mutations." }),
              { status: 400, headers: noStoreHeaders },
            );
          }
          const rawPid =
            (typeof body.personaId === "string" && body.personaId.trim()) ||
            latestCfg.world.qqbot?.defaultPersona?.trim() ||
            (validIds.size === 1 ? [...validIds][0] : "");
          if (!rawPid) {
            return new Response(JSON.stringify({ error: "personaId is required." }), {
              status: 400,
              headers: noStoreHeaders,
            });
          }
          let safeId: string;
          try {
            safeId = assertSafeId(rawPid, "personaId");
          } catch (err) {
            return new Response(
              JSON.stringify({ error: err instanceof Error ? err.message : "Invalid personaId." }),
              { status: 400, headers: noStoreHeaders },
            );
          }
          if (!validIds.has(safeId)) {
            return new Response(JSON.stringify({ error: `Persona "${safeId}" not found.` }), {
              status: 404,
              headers: noStoreHeaders,
            });
          }
          const memoId = decodeURIComponent(ctx.params.id || "").trim();
          const action = typeof body.action === "string" ? body.action.trim() : "";
          if (!memoId || !action) {
            return new Response(JSON.stringify({ error: "memo id and action are required." }), {
              status: 400,
              headers: noStoreHeaders,
            });
          }
          const store = getOrCreatePersonalMemoStore(safeId, latestCfg);
          try {
            if (action === "delete") {
              const deleted = store.deleteItem(memoId, explicitScope);
              if (!deleted) {
                return new Response(JSON.stringify({ error: `Memo "${memoId}" not found.` }), {
                  status: 404,
                  headers: noStoreHeaders,
                });
              }
              return new Response(
                JSON.stringify({ ok: true, personaId: safeId, id: memoId, deleted: true }),
                { status: 200, headers: noStoreHeaders },
              );
            }
            let updated;
            if (action === "complete") {
              updated = store.completeItem(memoId, explicitScope);
            } else if (action === "reopen") {
              updated = store.reopenItem(memoId, explicitScope);
            } else if (action === "archive") {
              updated = store.archiveItem(memoId, explicitScope);
            } else if (action === "update") {
              updated = store.updateItem(
                memoId,
                {
                  title: body.title as string | undefined,
                  content: body.content as string | undefined,
                  tags: body.tags as string[] | undefined,
                  priority: body.priority as any,
                  status: body.status as any,
                  dueAtMs: body.dueAtMs as number | null | undefined,
                },
                explicitScope,
              );
            } else {
              return new Response(
                JSON.stringify({
                  error: `Invalid action '${action}'. Expected complete, reopen, archive, update, or delete.`,
                }),
                { status: 400, headers: noStoreHeaders },
              );
            }
            if (!updated) {
              return new Response(JSON.stringify({ error: `Memo "${memoId}" not found.` }), {
                status: 404,
                headers: noStoreHeaders,
              });
            }
            return new Response(
              JSON.stringify({ ok: true, personaId: safeId, item: updated }),
              { status: 200, headers: noStoreHeaders },
            );
          } catch (err) {
            return new Response(
              JSON.stringify({ error: err instanceof Error ? err.message : "Memo action failed." }),
              { status: 400, headers: noStoreHeaders },
            );
          }
        },
        "Mutate a personal memo/todo with mandatory scope binding (uniform 404 on missing/cross-scope)",
      );

      hub.router.serve(
        "/world/activity/tick",
        async (ctx) => {
          if (ctx.method !== "POST") {
            return new Response(JSON.stringify({ error: "POST required." }), {
              status: 405,
              headers: { "content-type": "application/json" },
            });
          }
          if (
            ctx.body !== undefined &&
            (typeof ctx.body !== "object" || ctx.body === null || Array.isArray(ctx.body))
          ) {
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
          if (body.dryRun !== undefined && typeof body.dryRun !== "boolean") {
            return new Response(JSON.stringify({ error: "dryRun must be a boolean." }), {
              status: 400,
              headers: { "content-type": "application/json" },
            });
          }
          if (body.preview !== undefined && typeof body.preview !== "boolean") {
            return new Response(JSON.stringify({ error: "preview must be a boolean." }), {
              status: 400,
              headers: { "content-type": "application/json" },
            });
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
          const validIds = new Set(listPersonas(latestCfg.personasDir).map((p) => p.id));
          if (!validIds.has(personaId)) {
            return new Response(JSON.stringify({ error: `Persona "${personaId}" not found.` }), {
              status: 404,
              headers: { "content-type": "application/json" },
            });
          }
          // Default to zero-side-effect local dryRun=true; `preview: true` runs read-only eval; live requires `dryRun: false`!
          const preview = body.preview === true;
          const dryRun = preview ? false : body.dryRun !== false;
          const scheduler = getOrCreateActivityScheduler(personaId, latestCfg, {
            startTimer: !dryRun && !preview,
          });
          if (!scheduler) {
            return new Response(
              JSON.stringify({ error: `Unable to initialize activity scheduler for ${personaId}.` }),
              { status: 500, headers: { "content-type": "application/json" } },
            );
          }
          const tick = await scheduler.runTick({ dryRun, preview });
          return {
            ok: true,
            personaId,
            dryRun,
            preview,
            tick: {
              skipped: tick.skipped,
              reason: tick.reason,
              delivered: tick.delivered,
              deliveryStatus: tick.deliveryOutcome?.status ?? null,
              expiredLoopsCount: tick.expiredLoopsCount,
              intentKind: tick.intent?.kind ?? null,
              intentMood: tick.intent?.mood ?? null,
              policyDecision: tick.policyDecision ?? null,
              journalEntryId: tick.journalEntry?.id ?? null,
            },
            status: scheduler.getStatus(),
          };
        },
        "Manually trigger an autonomous Open-Loop & Ambient Activity tick (defaults to dryRun: true)",
      );
    } catch (err) {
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
      for (const sched of activitySchedulers.values()) {
        try {
          sched.dispose();
        } catch {
          // Ignore disposal error
        }
      }
      for (const entry of personalMemoStores.values()) {
        try {
          entry.store.dispose();
        } catch {
          // Ignore disposal error
        }
      }
      closeStoresReverse(worldStores);
      throw err;
    }

    // Assign `this.worldHub` BEFORE booting activity schedulers so idle wakeups can reach mounted Worlds.
    this.worldHub = hub;

    // Attach dual-track BudgetGate & media sense ledger runtime to BilibiliWorld
    const bilibiliWorldInstance = hub.registry?.get("bilibili");
    if (
      bilibiliWorldInstance &&
      typeof (bilibiliWorldInstance as BilibiliWorld).attachBudgetRuntime === "function"
    ) {
      const projectConfigPath = path.join(
        dataRoot,
        "projects",
        DEFAULT_PENGUIN_PROJECT_ID,
        ".project_config.toml",
      );
      (bilibiliWorldInstance as BilibiliWorld).attachBudgetRuntime({
        projectConfigPath,
        getPolicy: (): EmaBudgetPolicyConfig => {
          try {
            const latest = loadEmaGlobalConfig(emaConfig.configPath);
            return validateBudgetPolicyConfig(latest.budget);
          } catch {
            return validateBudgetPolicyConfig(emaConfig.budget ?? DEFAULT_BUDGET_POLICY);
          }
        },
        getLedger: () => {
          try {
            const latest = loadEmaGlobalConfig(emaConfig.configPath);
            const pid =
              latest.world.bindings?.bilibili ||
              latest.world.qqbot?.defaultPersona ||
              listPersonas(latest.personasDir)[0]?.id;
            if (!pid) return null;
            return getOrCreateBudgetLedgerForPersona(pid, latest.personasDir);
          } catch {
            return null;
          }
        },
      });
    }

    // Expose read-only dual-track budget status on WorldHub for CLI/agent introspection
    hub.router.serve(
      "/world/budget/status",
      (ctx) => {
        const latest = (() => {
          try {
            return loadEmaGlobalConfig(emaConfig.configPath);
          } catch {
            return emaConfig;
          }
        })();
        const rawPid =
          ctx.query?.get("personaId")?.trim() ||
          latest.world.qqbot?.defaultPersona ||
          listPersonas(latest.personasDir)[0]?.id ||
          "";
        const policy = validateBudgetPolicyConfig(latest.budget);
        const ledger = rawPid ? getOrCreateBudgetLedgerForPersona(rawPid, latest.personasDir) : null;
        if (ledger && rawPid) {
          syncDreamTelemetryIntoBudgetLedger(rawPid, latest.personasDir, ledger);
        }
        return {
          ok: true,
          personaId: rawPid || null,
          summary: ledger ? ledger.getSummary(policy) : null,
        };
      },
      "Inspect dual-track companion budget summary (essential vs leisure)",
    );

    // Start autonomous daytime heartbeat for all enabled personas (plus pinned config / default QQ).
    const startupActivityPersonas = new Set<string>(
      Object.keys(emaConfig.activities?.personas ?? {}),
    );
    if (emaConfig.world.qqbot?.defaultPersona?.trim()) {
      startupActivityPersonas.add(emaConfig.world.qqbot.defaultPersona.trim());
    }
    for (const p of listPersonas(emaConfig.personasDir)) {
      startupActivityPersonas.add(p.id);
    }
    let pluginDisposed = false;
    const registeredLifePersonas = new Set<string>();
    const lifeLoopTimers = new Map<string, ReturnType<typeof setTimeout>>();

    const startOrRescheduleLifeLoop = (
      personaId: string,
      latestCfg: ReturnType<typeof loadEmaGlobalConfig>,
    ): void => {
      if (pluginDisposed) return;
      const prevTimer = lifeLoopTimers.get(personaId);
      if (prevTimer) {
        clearTimeout(prevTimer);
        lifeLoopTimers.delete(personaId);
      }
      const kStore = getOrCreateKernelStore(latestCfg);
      const presence = kStore.ensurePresence(personaId);
      const lifeCfg = readPersonaLifeRhythmConfig(personaId, latestCfg);
      if (!presence.enabled || !lifeCfg.enabled) {
        kStore.setMeta(`life_rhythm_next:${personaId}`, "");
        return;
      }

      const scheduleNext = (initialDelayMs?: number) => {
        const minMs = Math.max(60_000, lifeCfg.minIntervalMinutes * 60_000);
        const maxMs = Math.max(minMs, lifeCfg.maxIntervalMinutes * 60_000);
        const delayMs =
          typeof initialDelayMs === "number"
            ? initialDelayMs
            : Math.round(minMs + Math.random() * (maxMs - minMs));
        const nextAtMs = Date.now() + delayMs;
        try {
          getOrCreateKernelStore(latestCfg).setMeta(`life_rhythm_next:${personaId}`, String(nextAtMs));
        } catch {
          // ignore
        }
        const timer = setTimeout(() => {
          lifeLoopTimers.delete(personaId);
          if (pluginDisposed) return;
          const freshCfg = (() => {
            try {
              return loadEmaGlobalConfig(emaConfig.configPath);
            } catch {
              return latestCfg;
            }
          })();
          const latestLifeCfg = readPersonaLifeRhythmConfig(personaId, freshCfg);
          if (!latestLifeCfg.enabled) return;
          try {
            executeScheduledDailyStepOrLifeStep(personaId, {
              globalCfg: freshCfg,
              personasDir: freshCfg.personasDir,
              runtime: { dataRoot, configPath: emaConfig.configPath, worldHub: this.worldHub },
              allowBackgroundDailyPlan: true,
            });
          } catch (err) {
            warnNonFatal("index:life-loop-step", err);
          }
          startOrRescheduleLifeLoop(personaId, freshCfg);
        }, delayMs);
        timer.unref?.();
        lifeLoopTimers.set(personaId, timer);
      };

      // Non-blocking warmup step 25s after boot (0 LLM calls) so companions quickly come alive
      const existingNext = kStore.getMeta(`life_rhythm_next:${personaId}`);
      scheduleNext(existingNext ? undefined : 25_000);
    };

    const bootKernelStore = getOrCreateKernelStore(emaConfig);
    for (const pid of startupActivityPersonas) {
      if (bootKernelStore.ensurePresence(pid).enabled) {
        getOrCreateActivityScheduler(pid, emaConfig, { startTimer: true });
        registeredLifePersonas.add(pid);
        registerLifeRhythmRescheduler(pid, () => {
          if (pluginDisposed) return;
          const freshCfg = (() => {
            try {
              return loadEmaGlobalConfig(emaConfig.configPath);
            } catch {
              return emaConfig;
            }
          })();
          startOrRescheduleLifeLoop(pid, freshCfg);
        });
        startOrRescheduleLifeLoop(pid, emaConfig);
      }
    }

    effect(() => {
      pluginDisposed = true;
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
        for (const [pid, sched] of activitySchedulers.entries()) {
          try {
            sched.dispose();
          } catch {
            // Ignore disposal error
          }
          unregisterActiveActivityScheduler(pid);
        }
        activitySchedulers.clear();
        for (const t of lifeLoopTimers.values()) {
          clearTimeout(t);
        }
        lifeLoopTimers.clear();
        for (const pid of registeredLifePersonas) {
          unregisterLifeRhythmRescheduler(pid);
        }
        registeredLifePersonas.clear();
        for (const entry of personalMemoStores.values()) {
          try {
            entry.store.dispose();
          } catch {
            // Ignore disposal error
          }
        }
        personalMemoStores.clear();
        closeAllBudgetLedgers();
      closeAllKernelStores();
        hub.dispose();
      } finally {
        closeStoresReverse(worldStores);
      }
    });

    const byId = new Map<string, BuiltinPersonaEntry>();

    // Load bundled character cards shipped inside @local/ema-beta (e.g. builtin-personas/atori)
    let walkDir = path.dirname(fileURLToPath(import.meta.url));
    for (let i = 0; i < 6; i++) {
      const candidateBuiltinDir = path.join(walkDir, "builtin-personas");
      if (fs.existsSync(candidateBuiltinDir)) {
        try {
          for (const dirEnt of fs.readdirSync(candidateBuiltinDir, { withFileTypes: true })) {
            if (!dirEnt.isDirectory()) continue;
            let safeId: string;
            try {
              safeId = assertSafeId(dirEnt.name, "personaId");
            } catch {
              continue;
            }
            const pDir = path.join(candidateBuiltinDir, dirEnt.name);
            let pkgMeta: { fullName?: string; name?: string; description?: string } = {};
            const pkgFile = path.join(pDir, "package.json");
            if (fs.existsSync(pkgFile)) {
              try {
                pkgMeta = JSON.parse(fs.readFileSync(pkgFile, "utf-8"));
              } catch {
                pkgMeta = {};
              }
            }
            byId.set(safeId, {
              contributionId: `ema-beta.builtin.${safeId}`,
              personaId: safeId,
              name: pkgMeta.fullName || pkgMeta.name || safeId,
              displayName: pkgMeta.fullName || pkgMeta.name || safeId,
              description: pkgMeta.description,
              packageName: USE_EMA_PACKAGE,
              personaDir: path.resolve(pDir),
            });
          }
        } catch {
          // ignore builtin-personas scan error
        }
        break;
      }
      const parent = path.dirname(walkDir);
      if (parent === walkDir) break;
      walkDir = parent;
    }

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
    this.routes = createEmaBetaRoutes({
      dataRoot,
      configPath: emaConfig.configPath,
      builtinPersonas,
      worldPlugins: contributedWorldMeta,
      worldHub: this.worldHub,
    });
  }
}

export { EmaBetaPersonaRegistry } from "./persona-contract.js";
export type {
  BuiltinPersonaEntry,
  EmaPersonaCardBundle,
  EmaPersonaCardContribution,
  EmaPersonaCardSource,
  EmaBetaPersonaRegistrySlots,
} from "./persona-contract.js";
export { EmaBetaWorldPluginRegistry } from "./world-contract.js";
export type {
  EmaWorldCompanionDispatchRequest,
  EmaWorldCompanionDispatchResult,
  EmaWorldConfigField,
  EmaWorldContribution,
  EmaWorldFactory,
  EmaWorldFactoryDeps,
  EmaBetaWorldPluginRegistrySlots,
  RegisteredWorldPluginEntry,
} from "./world-contract.js";
export { createEmaBetaRoutes, createUseEmaRoutes } from "./routes.js";
export type { EmaBetaRoutesDeps, UseEmaRoutesDeps } from "./routes.js";
export * from "./module.js";

const plugin: Plugin = { modules: [EmaBetaPlugin] };
export default plugin;
