import * as lancedb from "@lancedb/lancedb";
import * as nodeFs from "node:fs/promises";
import * as path from "node:path";
import { BSON } from "mongodb";

import {
  cloneConfig,
  DEFAULT_CHANNEL_CONFIG,
  DEFAULT_WEB_SEARCH_CONFIG,
  GlobalConfig,
  normalizeLLMConfig,
  type ChannelConfig,
  type LLMConfig,
  type WebSearchConfig,
} from "../config/index";
import type { Fs } from "../shared/fs";
import type {
  ActorDB,
  CharacterDB,
  ConversationDB,
  ConversationMessageDB,
  ExternalIdentityBindingDB,
  GlobalConfigDB,
  InboxDB,
  OutboxDB,
  LifeWorldDB,
  LongTermMemoryDB,
  PersonalityDB,
  RelationshipDB,
  RoleDB,
  ShortTermMemoryDB,
  TokenUsageDB,
  UserDB,
  UserOwnActorDB,
} from "./base";
import type { Mongo } from "./mongo";
import { createMongo } from "./mongo";
import { utilCollections } from "./mongo/utils";
import {
  CompositeLongTermMemoryDB,
  LanceMemoryVectorIndex,
  MongoActorDB,
  MongoCharacterDB,
  MongoConversationDB,
  MongoConversationMessageDB,
  MongoExternalIdentityBindingDB,
  MongoGlobalConfigDB,
  MongoInboxDB,
  MongoOutboxDB,
  MongoLifeWorldDB,
  MongoLongTermMemoryDB,
  MongoPersonalityDB,
  MongoRelationshipDB,
  MongoRoleDB,
  MongoShortTermMemoryDB,
  MongoTokenUsageDB,
  MongoUserDB,
  MongoUserOwnActorDB,
} from "./drivers";

const DEFAULT_WEB_USER_ID = 1;

export function getLanceDbDirectory(): string {
  return path.join(GlobalConfig.paths.dataRoot, "lancedb");
}

export async function prepareLanceDbDirectory(): Promise<{
  directory: string;
  reset: boolean;
}> {
  const directory = getLanceDbDirectory();
  await nodeFs.mkdir(directory, { recursive: true });
  return { directory, reset: false };
}

/**
 * Centralized database service aggregating all repositories and DB-related helpers.
 */
export class DBService {
  readonly outboxDB: OutboxDB & {
    collections: string[];
    createIndices(): Promise<void>;
  };
  readonly inboxDB: InboxDB & {
    collections: string[];
    createIndices(): Promise<void>;
  };
  readonly globalConfigDB: GlobalConfigDB & {
    collections: string[];
    createIndices(): Promise<void>;
  };
  readonly roleDB: RoleDB & { collections: string[] };
  readonly personalityDB: PersonalityDB & {
    collections: string[];
    createIndices(): Promise<void>;
  };
  readonly characterDB: CharacterDB & {
    collections: string[];
    createIndices(): Promise<void>;
  };
  readonly relationshipDB: RelationshipDB & {
    collections: string[];
    createIndices(): Promise<void>;
  };
  readonly actorDB: ActorDB & {
    collections: string[];
    createIndices(): Promise<void>;
  };
  readonly userDB: UserDB & {
    collections: string[];
    createIndices(): Promise<void>;
  };
  readonly userOwnActorDB: UserOwnActorDB & {
    collections: string[];
    createIndices(): Promise<void>;
  };
  readonly externalIdentityBindingDB: ExternalIdentityBindingDB & {
    collections: string[];
    createIndices(): Promise<void>;
  };
  readonly conversationDB: ConversationDB & {
    collections: string[];
    createIndices(): Promise<void>;
  };
  readonly conversationMessageDB: ConversationMessageDB & {
    collections: string[];
    createIndices(): Promise<void>;
  };
  readonly shortTermMemoryDB: ShortTermMemoryDB & {
    collections: string[];
    createIndices(): Promise<void>;
  };
  readonly longTermMemoryDB: LongTermMemoryDB & {
    collections: string[];
    createIndices(): Promise<void>;
  };
  readonly lifeWorldDB: LifeWorldDB & {
    collections: string[];
    createIndices(): Promise<void>;
  };
  readonly tokenUsageDB: TokenUsageDB & {
    collections: string[];
    createIndices(): Promise<void>;
  };
  private readonly longTermMemoryVectorIndex: LanceMemoryVectorIndex;

  /**
   * Creates a DB service from config by connecting Mongo and LanceDB.
   */
  static async create(fs: Fs): Promise<DBService> {
    const mongo = await createMongo(
      GlobalConfig.mongo.uri,
      GlobalConfig.mongo.dbName,
      GlobalConfig.mongo.kind,
      GlobalConfig.mongo.kind === "memory" &&
        process.env.EMA_SERVER_PERSIST_DEV_DB === "true"
        ? path.join(GlobalConfig.paths.dataRoot, "mongodb")
        : undefined,
    );
    await mongo.connect();

    try {
      const { directory } = await prepareLanceDbDirectory();
      const lance = await lancedb.connect(directory);
      return DBService.createSync(fs, mongo, lance);
    } catch (error) {
      await mongo.close().catch(() => undefined);
      throw error;
    }
  }

  /**
   * Creates a DB service from existing database resources.
   */
  static createSync(
    fs: Fs,
    mongo: Mongo,
    lancedbConnection: lancedb.Connection,
  ): DBService {
    return new DBService(fs, mongo, lancedbConnection);
  }

  private constructor(
    private readonly fs: Fs,
    readonly mongo: Mongo,
    readonly lancedb: lancedb.Connection,
  ) {
    this.inboxDB = new MongoInboxDB(mongo);
    this.outboxDB = new MongoOutboxDB(mongo);
    this.globalConfigDB = new MongoGlobalConfigDB(mongo);
    this.roleDB = new MongoRoleDB(mongo);
    this.personalityDB = new MongoPersonalityDB(mongo);
    this.characterDB = new MongoCharacterDB(mongo);
    this.relationshipDB = new MongoRelationshipDB(mongo);
    this.actorDB = new MongoActorDB(mongo);
    this.userDB = new MongoUserDB(mongo);
    this.userOwnActorDB = new MongoUserOwnActorDB(mongo);
    this.externalIdentityBindingDB = new MongoExternalIdentityBindingDB(mongo);
    this.conversationDB = new MongoConversationDB(mongo);
    this.conversationMessageDB = new MongoConversationMessageDB(mongo);
    this.shortTermMemoryDB = new MongoShortTermMemoryDB(mongo);
    this.lifeWorldDB = new MongoLifeWorldDB(mongo);
    this.tokenUsageDB = new MongoTokenUsageDB(mongo);
    this.longTermMemoryVectorIndex = new LanceMemoryVectorIndex(mongo, lancedb);
    this.longTermMemoryDB = new CompositeLongTermMemoryDB(
      new MongoLongTermMemoryDB(mongo),
      this.longTermMemoryVectorIndex,
    );
  }

  /**
   * Creates indices for all managed repositories that define them.
   */
  async createIndices(): Promise<void> {
    await Promise.all([
      this.inboxDB.createIndices(),
      this.outboxDB.createIndices(),
      this.globalConfigDB.createIndices(),
      this.personalityDB.createIndices(),
      this.characterDB.createIndices(),
      this.relationshipDB.createIndices(),
      this.actorDB.createIndices(),
      this.userDB.createIndices(),
      this.userOwnActorDB.createIndices(),
      this.externalIdentityBindingDB.createIndices(),
      this.conversationDB.createIndices(),
      this.conversationMessageDB.createIndices(),
      this.shortTermMemoryDB.createIndices(),
      this.lifeWorldDB.createIndices(),
      this.longTermMemoryDB.createIndices(),
      this.tokenUsageDB.createIndices(),
    ]);
  }

  /**
   * Takes a snapshot of all managed DB collections and writes it to disk.
   */
  async snapshot(
    name: string,
    extraCollections: string[] = [],
  ): Promise<{ fileName: string }> {
    const fileName = this.snapshotPath(name);
    const collections = new Set<string>([
      ...utilCollections.collections,
      ...this.inboxDB.collections,
      ...this.outboxDB.collections,
      ...this.globalConfigDB.collections,
      ...this.roleDB.collections,
      ...this.personalityDB.collections,
      ...this.characterDB.collections,
      ...this.relationshipDB.collections,
      ...this.actorDB.collections,
      ...this.userDB.collections,
      ...this.userOwnActorDB.collections,
      ...this.externalIdentityBindingDB.collections,
      ...this.conversationDB.collections,
      ...this.conversationMessageDB.collections,
      ...this.shortTermMemoryDB.collections,
      ...this.lifeWorldDB.collections,
      ...this.longTermMemoryDB.collections,
      ...this.tokenUsageDB.collections,
      ...extraCollections,
    ]);
    const snapshot = await this.mongo.snapshot(Array.from(collections));
    await this.fs.write(
      fileName,
      BSON.EJSON.stringify(snapshot, { relaxed: false }, 1),
    );
    return { fileName };
  }

  /**
   * Restores a named snapshot from disk into MongoDB.
   */
  async restoreFromSnapshot(name: string): Promise<boolean> {
    const fileName = this.snapshotPath(name);
    if (!(await this.fs.exists(fileName))) {
      return false;
    }
    const snapshot = await this.fs.read(fileName);
    await this.mongo.restoreFromSnapshot(BSON.EJSON.parse(snapshot));
    return true;
  }

  /**
   * Resolves one actor conversation by session string.
   */
  async getConversationBySession(actorId: number, session: string) {
    return this.conversationDB.getConversationByActorAndSession(
      actorId,
      session,
    );
  }

  /**
   * Creates or reuses one actor-owned conversation.
   */
  async createConversation(
    actorId: number,
    session: string,
    name: string = "default",
    description: string = "None.",
    allowProactive: boolean = false,
  ) {
    const existing = await this.getConversationBySession(actorId, session);
    if (
      existing &&
      existing.name === name &&
      existing.description === description &&
      (existing.allowProactive ?? false) === allowProactive
    ) {
      return existing;
    }
    const id = await this.conversationDB.upsertConversation({
      ...(existing?.id ? { id: existing.id } : {}),
      actorId,
      session,
      name,
      description,
      allowProactive,
    });
    const created = await this.conversationDB.getConversation(id);
    if (!created) {
      throw new Error(`Conversation with ID ${id} not found after creation.`);
    }
    return created;
  }

  /**
   * Gets the default web user profile when present.
   */
  async getDefaultUser(): Promise<{
    id: number;
    name: string;
  } | null> {
    const user = await this.userDB.getUser(DEFAULT_WEB_USER_ID);
    if (!user || typeof user.id !== "number") {
      return null;
    }
    return {
      id: user.id,
      name: user.name,
    };
  }

  /**
   * Resolves the display name for one user.
   */
  async getUserDisplayName(userId: number): Promise<string> {
    const user = await this.userDB.getUser(userId);
    return user?.name ?? `User ${userId}`;
  }

  /**
   * Resolves the display name for one actor.
   */
  async getActorDisplayName(actorId: number): Promise<string> {
    const actor = await this.actorDB.getActor(actorId);
    if (!actor) {
      return `Actor ${actorId}`;
    }
    const role = await this.roleDB.getRole(actor.roleId);
    return role?.name ?? `Actor ${actorId}`;
  }

  /**
   * Gets the complete LLM config for one actor.
   * @param actorId - Actor identifier.
   * @returns Actor-specific LLM config, or the global default.
   */
  async getActorLLMConfig(actorId: number): Promise<LLMConfig> {
    const actor = await this.actorDB.getActor(actorId);
    if (!actor) {
      throw new Error(`Actor ${actorId} not found.`);
    }
    return cloneConfig(
      normalizeLLMConfig(actor.llmConfig ?? GlobalConfig.defaultLlm),
    );
  }

  /**
   * Gets the complete web search config for one actor.
   * @param actorId - Actor identifier.
   * @returns Actor-specific web search config, or the disabled default.
   */
  async getActorWebSearchConfig(actorId: number): Promise<WebSearchConfig> {
    const actor = await this.actorDB.getActor(actorId);
    if (!actor) {
      throw new Error(`Actor ${actorId} not found.`);
    }
    return cloneConfig(actor.webSearchConfig ?? DEFAULT_WEB_SEARCH_CONFIG);
  }

  /**
   * Gets the complete channel config for one actor.
   * @param actorId - Actor identifier.
   * @returns Actor-specific channel config, or the disabled default.
   */
  async getActorChannelConfig(actorId: number): Promise<ChannelConfig> {
    const actor = await this.actorDB.getActor(actorId);
    if (!actor) {
      throw new Error(`Actor ${actorId} not found.`);
    }
    return cloneConfig({
      ...DEFAULT_CHANNEL_CONFIG,
      ...(actor.channelConfig ?? {}),
      qq: {
        ...DEFAULT_CHANNEL_CONFIG.qq,
        ...(actor.channelConfig?.qq ?? {}),
      },
      wechat: {
        ...DEFAULT_CHANNEL_CONFIG.wechat,
        ...(actor.channelConfig?.wechat ?? {}),
      },
    });
  }

  private snapshotPath(name: string): string {
    if (!/^[a-zA-Z0-9_-]+$/.test(name)) {
      throw new Error(
        `Invalid snapshot name: ${name}. Only letters, numbers, underscores, and hyphens are allowed.`,
      );
    }
    return path.join(
      GlobalConfig.paths.dataRoot,
      "mongo-snapshots",
      `${name}.json`,
    );
  }
}
