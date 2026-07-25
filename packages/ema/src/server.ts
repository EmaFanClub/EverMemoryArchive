import { GlobalConfig, type BootstrapConfig } from "./config/index";
import { ModelExecutionGuard } from "./llm";
import { DBService, getLanceDbDirectory } from "./db";
import type { Fs } from "./shared/fs";
import { RealFs } from "./shared/fs";
import { ActorRegistry, InboxService } from "./actor";
import { randomUUID } from "node:crypto";
import { ActorScheduler, AgendaScheduler } from "./scheduler";
import { createJobHandlers } from "./scheduler/jobs";
import { MemoryManager } from "./memory/manager";
import { Gateway } from "./gateway";
import { OutboxService, OutboxWorker } from "./channel";
import { Logger } from "./shared/logger";
import { EmaBus } from "./bus";
import { EmaController } from "./controller";
import { PromptStore } from "./prompts/loader";
import { resolveEmbeddingModelConfig } from "./memory/embedding_models";
import { ProxyAgent, setGlobalDispatcher } from "undici";
import { LifeService } from "./life";
import { WorldExpansionService } from "./world";
import { CharacterService } from "./character";
import { RelationshipService } from "./relationship";
import { ConversationContinuityService } from "./conversation";

export interface ServerCreateOptions {
  readonly bootstrap?: BootstrapConfig;
  readonly start?: boolean;
}

/**
 * Top-level server container that wires and starts the core runtime services.
 */
export class Server {
  /**
   * Filesystem abstraction used for startup config and snapshot files.
   */
  private fs!: Fs;

  /**
   * Registry that owns all loaded actor runtime instances.
   */
  actorRegistry!: ActorRegistry;

  /** Durable A2 ingress/consumer/query application boundary. */
  inboxService!: InboxService;

  /** Durable A3 egress application boundary. */
  outboxService!: OutboxService;
  /** Owned persistent recovery/retry lifecycle worker. */
  outboxWorker?: OutboxWorker;

  get runtimeIsolation() {
    return GlobalConfig.bootstrapConfig.isolation;
  }

  /**
   * Message routing entrypoint for inbound channel events and outbound actor
   * responses.
   */
  gateway!: Gateway;

  /**
   * Aggregated database service exposing all persistence drivers.
   */
  dbService!: DBService;

  /**
   * Process-wide scheduler used for foreground and background jobs.
   */
  scheduler!: AgendaScheduler;

  /**
   * Memory coordinator that persists chat/activity data and builds prompts.
   */
  memoryManager!: MemoryManager;

  /**
   * Markdown prompt loader used for system prompts and task prompts.
   */
  promptStore!: PromptStore;

  /**
   * System-level logger for server lifecycle and infrastructure events.
   */
  logger!: Logger;

  /**
   * Process-wide business event bus for dashboard/sidebar/settings updates.
   */
  bus!: EmaBus;

  /**
   * Business controller entrypoint used by UI adapters and other consumers.
   */
  controller!: EmaController;

  /** Persistent virtual-world, daily-life and interest coordinator. */
  lifeService!: LifeService;

  /** Controlled discovery and growth of actor-owned world places. */
  worldExpansionService!: WorldExpansionService;

  /** Versioned character blueprint and identity coordinator. */
  characterService!: CharacterService;
  /** Person-scoped relationship evidence coordinator. */
  relationshipService!: RelationshipService;
  /** Persistent conversation psychology and attention coordinator. */
  conversationContinuityService!: ConversationContinuityService;

  private runtimeStarted = false;
  private startPromise: Promise<void> | null = null;
  private stopPromise: Promise<void> | null = null;
  private readonly backgroundTasks = new Set<Promise<unknown>>();

  /**
   * Creates an uninitialized server container.
   *
   * Use {@link Server.create} for normal startup so all dependencies are wired
   * and started in the expected order.
   *
   */
  private constructor() {}

  /**
   * Creates a server container, initializes storage, and starts runtime by
   * default for backwards compatibility.
   *
   * @param fs - Filesystem abstraction used for snapshot files.
   * @param options - Optional bootstrap and lifecycle controls.
   * @returns Server instance with storage initialized.
   */
  static async create(
    fs: Fs = new RealFs(),
    options: ServerCreateOptions = {},
  ): Promise<Server> {
    await GlobalConfig.load(fs, { bootstrap: options.bootstrap });
    configureGlobalFetchProxy(GlobalConfig.httpsProxy);

    const server = new Server();
    server.fs = fs;
    server.logger = Logger.create({
      name: "server",
      context: {
        mode: GlobalConfig.mode,
      },
      outputs: [
        { type: "console", level: "info" },
        { type: "file", level: "debug" },
      ],
    });
    server.logger.info("Server starting");
    server.promptStore = new PromptStore();
    server.bus = new EmaBus();
    server.controller = new EmaController(server);

    try {
      await server.initializeStorage();
      await server.restoreDevelopmentDataIfNeeded();
      await server.dbService.createIndices();
      const durableOwner = `server-${randomUUID()}`;
      server.inboxService = new InboxService(
        server.dbService.inboxDB,
        durableOwner,
      );
      server.outboxService = new OutboxService(
        server.dbService.outboxDB,
        durableOwner,
      );
      server.lifeService = new LifeService(server);
      server.worldExpansionService = new WorldExpansionService(server);
      server.characterService = new CharacterService(server);
      server.relationshipService = new RelationshipService(server);
      server.conversationContinuityService = new ConversationContinuityService(
        server,
      );
      server.logger.info("Database indices created");

      const hasGlobalConfig = await server.loadGlobalConfig();

      if ((options.start ?? true) && hasGlobalConfig) {
        await server.start();
      } else if (options.start ?? true) {
        server.logger.warn(
          "Global config missing, runtime not started until setup completes",
        );
      }

      return server;
    } catch (startupError) {
      try {
        await server.stop();
      } catch (cleanupError) {
        const cleanupErrors =
          cleanupError instanceof AggregateError
            ? [...cleanupError.errors]
            : [cleanupError];
        throw new AggregateError(
          cleanupErrors,
          "Server startup failed and rollback encountered errors.",
          { cause: startupError },
        );
      }
      throw startupError;
    }
  }

  /** Connects database resources and prepares the storage service. */
  async initializeStorage(): Promise<void> {
    if (this.dbService) {
      return;
    }
    this.dbService = await DBService.create(this.fs);
    this.logger.info("Database service initialized", {
      mongo: GlobalConfig.mongo,
      dataRoot: GlobalConfig.paths.dataRoot,
      lancedb: {
        mode: GlobalConfig.mode,
        path: getLanceDbDirectory(),
        resetOnStart: false,
      },
    });
  }

  /**
   * Restores the default development snapshot when using dev memory Mongo.
   *
   * @returns true when a snapshot was restored.
   */
  async restoreDevelopmentDataIfNeeded(): Promise<boolean> {
    if (
      GlobalConfig.bootstrapConfig.devBootstrap?.restoreDefaultSnapshot !== true
    ) {
      return false;
    }
    if (await this.hasAnyPersistentData()) {
      return false;
    }
    const restored = await this.dbService.restoreFromSnapshot("default");
    if (!restored) {
      this.logger.warn("Failed to restore snapshot", { name: "default" });
      return false;
    }
    this.logger.info("Snapshot restored", { name: "default" });
    return true;
  }

  /** Returns whether the database already contains identity-bearing data. */
  private async hasAnyPersistentData(): Promise<boolean> {
    const db = this.dbService.mongo.getDb();
    for (const collection of ["actors", "users", "global_config"]) {
      if ((await db.collection(collection).estimatedDocumentCount()) > 0) {
        return true;
      }
    }
    return false;
  }

  /** Returns whether owner and database-backed global config both exist. */
  async hasRequiredSetup(): Promise<boolean> {
    const [owner, globalConfig] = await Promise.all([
      this.dbService.getDefaultUser(),
      this.dbService.globalConfigDB.getGlobalConfig(),
    ]);
    return Boolean(owner && globalConfig);
  }

  /**
   * Loads database-backed GlobalConfig into the process singleton.
   *
   * @returns true when a database record was found.
   */
  async loadGlobalConfig(): Promise<boolean> {
    const record = await this.dbService.globalConfigDB.getGlobalConfig();
    if (record) {
      GlobalConfig.applyRecord(record);
      const admission = this.dbService.globalConfigDB.modelExecutionAdmission;
      if (!admission) {
        throw new Error(
          "Database does not support atomic model execution admission.",
        );
      }
      await admission.initializeModelExecution(GlobalConfig.modelExecution);
      ModelExecutionGuard.global.configure(admission);
      this.logger.info("Global config loaded from database");
      this.logger.info("WebUI access token configured", {
        token: GlobalConfig.accessToken ?? "",
      });
      return true;
    }
    this.logger.warn("Global config missing");
    return false;
  }

  /** Reloads database-backed GlobalConfig after setup or settings updates. */
  async reloadGlobalConfig(): Promise<boolean> {
    return await this.loadGlobalConfig();
  }

  /** Starts runtime exactly once per in-flight attempt and rolls back partial starts. */
  async start(): Promise<void> {
    if (this.runtimeStarted) return;
    if (this.stopPromise) throw new Error("Server is stopping or stopped.");
    if (this.startPromise) return await this.startPromise;
    const attempt = this.startRuntimeAtomic();
    this.startPromise = attempt;
    try {
      await attempt;
    } finally {
      if (this.startPromise === attempt) this.startPromise = null;
    }
  }

  private async startRuntimeAtomic(): Promise<void> {
    try {
      await this.dbService.createIndices();
      // Vector initialization is an owned startup phase. Awaiting it before
      // creating runtime writers prevents a later phase failure from leaving a
      // provider/storage task alive or overlapping an immediate retry.
      await this.startLongTermMemoryVectorIndex();
      this.gateway = new Gateway(this);
      this.actorRegistry = new ActorRegistry(this);
      this.memoryManager = new MemoryManager(this);
      this.scheduler = await AgendaScheduler.create(
        this.dbService.mongo,
        undefined,
        GlobalConfig.bootstrapConfig.isolation.agendaCollection,
      );
      this.logger.info("Scheduler initialized");
      await this.actorRegistry.restoreAll();
      this.logger.info("Actors restored");
      await this.actorRegistry.awaitBootInitAll();
      this.logger.info("Actor boot reconciliation completed");
      await this.scheduler.start(createJobHandlers(this));
      this.logger.info("Scheduler started");
      this.outboxWorker = new OutboxWorker(
        this.outboxService,
        (entity, signal) => this.gateway.sendOutboxEntity(entity, signal),
      );
      await this.outboxWorker.start();
      this.logger.info("Outbox worker started");
      this.runtimeStarted = true;
      this.logger.info("Server ready");
    } catch (error) {
      await this.rollbackRuntimeStart(error);
      throw error;
    }
  }

  private async rollbackRuntimeStart(startError: unknown): Promise<void> {
    const failures: unknown[] = [];
    // Strict reverse ownership order; each resource is attempted even after errors.
    for (const cleanup of [
      async () => this.outboxWorker?.stop(),
      async () => this.scheduler?.stop(),
      async () => this.actorRegistry?.disposeAll(),
      async () => this.gateway?.channelRegistry.closeAll(),
    ]) {
      try {
        await cleanup();
      } catch (error) {
        failures.push(error);
      }
    }
    this.outboxWorker = undefined;
    this.scheduler = undefined as never;
    this.actorRegistry = undefined as never;
    this.gateway = undefined as never;
    this.memoryManager = undefined as never;
    this.runtimeStarted = false;
    if (failures.length) {
      throw new AggregateError(failures, "Runtime startup rollback failed.", {
        cause: startError,
      });
    }
  }

  private async startLongTermMemoryVectorIndex(): Promise<void> {
    const config = GlobalConfig.defaultEmbedding;
    const resolved = resolveEmbeddingModelConfig(config);
    this.logger.info("Long term memory vector index started", {
      provider: resolved.provider,
      model: config.model,
    });
    const task = this.dbService.longTermMemoryDB
      .ensureVectorIndex(config)
      .then((status) => {
        if (status.state === "ready") {
          this.logger.info("Long term memory vector index ready", status);
          return;
        }
        if (status.state === "degraded") {
          this.logger.warn("Long term memory vector index degraded", status);
          return;
        }
        this.logger.warn("Long term memory vector index failed", status);
      })
      .catch((error) => {
        this.logger.error(
          "Failed to start long term memory vector index, continuing runtime",
          error,
        );
      });
    this.trackBackgroundTask(task);
    await task;
  }

  private trackBackgroundTask(task: Promise<unknown>): void {
    this.backgroundTasks.add(task);
    void task.finally(() => {
      this.backgroundTasks.delete(task);
    });
  }

  /** Stops runtime and database resources owned by this server. */
  async stop(): Promise<void> {
    if (!this.stopPromise) {
      const inFlight = this.startPromise;
      this.stopPromise = (async () => {
        await inFlight?.catch(() => undefined);
        await this.stopOwnedResources();
      })().finally(() => {
        this.runtimeStarted = false;
      });
    }
    return await this.stopPromise;
  }

  private async stopOwnedResources(): Promise<void> {
    const failures: unknown[] = [];
    // Stop and await sender heartbeats before channel/storage teardown. This
    // prevents a late worker from touching a closing Mongo or connector.
    if (this.outboxWorker) {
      try {
        await this.outboxWorker.stop();
      } catch (error) {
        failures.push(error);
      }
    }
    const cleanupTasks: Array<() => unknown | Promise<unknown>> = [];
    if (this.scheduler) cleanupTasks.push(() => this.scheduler.stop());
    if (this.actorRegistry)
      cleanupTasks.push(() => this.actorRegistry.disposeAll());
    if (this.gateway)
      cleanupTasks.push(() => this.gateway.channelRegistry.closeAll());
    // Treat outstanding vector-index initialization as an owned lifecycle item.
    cleanupTasks.push(() => Promise.all([...this.backgroundTasks]));
    if (this.dbService) {
      cleanupTasks.push(() => this.dbService.mongo.close());
      cleanupTasks.push(() => this.dbService.lancedb.close());
    }

    // Promise.resolve().then(thunk) isolates synchronous throws while still
    // invoking every cleanup item before awaiting the aggregate result.
    const results = await Promise.allSettled(
      cleanupTasks.map((cleanup) => Promise.resolve().then(cleanup)),
    );
    failures.push(
      ...results
        .filter(
          (result): result is PromiseRejectedResult =>
            result.status === "rejected",
        )
        .map((result) => result.reason),
    );
    if (failures.length > 0) {
      throw new AggregateError(
        failures,
        "Failed to stop all server resources.",
      );
    }
  }

  /**
   * Creates an actor-scoped scheduler facade bound to the shared scheduler.
   *
   * The returned wrapper automatically scopes schedule operations to the
   * specified actor id while still using the single process-wide scheduler
   * instance.
   *
   * @param actorId - Actor identifier.
   * @returns Actor-scoped scheduler wrapper.
   */
  getActorScheduler(actorId: number): ActorScheduler {
    return new ActorScheduler(this.scheduler, actorId);
  }
}
let configuredFetchProxy = "";

function configureGlobalFetchProxy(httpsProxy: string): void {
  const proxy = httpsProxy.trim();
  if (!proxy || proxy === configuredFetchProxy) {
    return;
  }
  setGlobalDispatcher(new ProxyAgent(proxy));
  configuredFetchProxy = proxy;
}
