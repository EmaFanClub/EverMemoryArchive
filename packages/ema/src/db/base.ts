import type { InputContent } from "../llm/schema";
import type { ModelExecutionAdmissionStore } from "../llm/execution_guard";
import type { MessageReplyRef } from "../channel";
import type {
  ChannelConfig,
  EmbeddingConfig,
  GlobalConfigRecord,
  LLMConfig,
  WebSearchConfig,
} from "../config/index";
import type { EmbeddingProvider } from "../memory/embedding_models";
import type { TokenUsageSource, TokenUsageTotals } from "../token_usage/base";

/**
 * Represents an entity in the database
 */
export interface Entity {
  /**
   * The unique identifier for the entity
   */
  id?: number;
  /**
   * The date and time the entity was created
   */
  createdAt?: DbDate;
}

/**
 * Unix timestamp in milliseconds since the Unix epoch
 */
export type DbDate = number;

/**
 * Represents role data structure
 */
export interface RoleEntity extends Entity {
  /**
   * The name of the role
   */
  name: string;
  /**
   * The prompt of the role
   */
  prompt: string;
  /**
   * The date and time the role was last updated
   */
  updatedAt?: DbDate;
}

export interface CreatedField {
  /**
   * The date and time the entity was created
   */
  createdAt: DbDate;
}

/**
 * Interface for databases that support index creation.
 */
export interface IndexableDB {
  /**
   * Creates indices for the database collection.
   * @returns Promise resolving when indices are created.
   */
  createIndices(): Promise<void>;
}

/** Database-backed singleton global configuration entity. */
export type GlobalConfigEntity = GlobalConfigRecord;

/** Interface for global configuration persistence. */
export interface GlobalConfigDB {
  /** Optional atomic cross-process admission capability. Older adapters remain valid. */
  readonly modelExecutionAdmission?: ModelExecutionAdmissionStore;
  /**
   * Gets the singleton global configuration.
   * @returns Promise resolving to the config or null when setup is incomplete.
   */
  getGlobalConfig(): Promise<GlobalConfigEntity | null>;

  /**
   * Inserts or updates the singleton global configuration.
   * @param entity - Complete global configuration to persist.
   */
  upsertGlobalConfig(entity: GlobalConfigEntity): Promise<void>;
}

/**
 * Interface for role database operations
 */
export interface RoleDB {
  /**
   * Lists all roles in the database
   * @returns Promise resolving to an array of role data
   */
  listRoles(): Promise<RoleEntity[]>;

  /**
   * Gets a specific role by ID
   * @param id - The unique identifier for the role
   * @returns Promise resolving to the role data or null if not found
   */
  getRole(id: number): Promise<RoleEntity | null>;

  /**
   * Inserts or updates a role in the database
   * @param entity - The role data to upsert
   * @returns Promise resolving to the ID of the created or updated role
   */
  upsertRole(entity: RoleEntity): Promise<number>;

  /**
   * Deletes a role from the database
   * @param id - The unique identifier for the role to delete
   * @returns Promise resolving to true if deleted, false if not found
   */
  deleteRole(id: number): Promise<boolean>;
}

/**
 * Represents actor personality data structure
 */
export interface PersonalityEntity extends Entity {
  /**
   * The actor ID owning this personality memory.
   */
  actorId: number;
  /**
   * The actor personality memory in markdown text.
   */
  memory: string;
  /**
   * The date and time the personality was last updated.
   */
  updatedAt?: DbDate;
}

/**
 * Interface for personality database operations
 */
export interface PersonalityDB {
  /**
   * lists all personality records in the database
   * @returns Promise resolving to an array of personality data
   */
  listPersonalities(): Promise<PersonalityEntity[]>;

  /**
   * gets personality by actor id
   * @param actorId - The unique identifier for the actor
   * @returns Promise resolving to the personality data or null if not found
   */
  getPersonality(actorId: number): Promise<PersonalityEntity | null>;

  /**
   * inserts or updates personality in the database
   * @param entity - The personality data to upsert
   * @returns Promise resolving to the ID of the created or updated personality
   */
  upsertPersonality(entity: PersonalityEntity): Promise<number>;

  /**
   * deletes personality from the database by actor id
   * @param actorId - The unique identifier for the actor
   * @returns Promise resolving to true if deleted, false if not found
   */
  deletePersonality(actorId: number): Promise<boolean>;
}

/**
 * Represents actor data structure
 */
export type CharacterFactStatus =
  | "explicit"
  | "inferred"
  | "unknown"
  | "conflicted";
export type CharacterContinuity =
  | "original"
  | "canon"
  | "post-canon"
  | "alternate";

/** One sourced fact in a compiled character blueprint. */
export interface CharacterFact {
  subject: string;
  predicate: string;
  value: string;
  status: CharacterFactStatus;
  confidence: number;
  sourceIds: string[];
  immutable: boolean;
}

export interface DialogueStyle {
  verbosity: number;
  directness: number;
  playfulness: number;
  emotionalExpressiveness: number;
  questionRate: number;
  initiative: number;
  messageSplitPreference: number;
  vocabularyHints: string[];
  signaturePatterns: string[];
  avoidedPatterns: string[];
  dialogueExamples: Array<{ input: string; output: string }>;
}

export interface CharacterInterestSeed {
  topic: string;
  source: "explicit" | "inferred" | "default";
  affinity: number;
  competence: number;
  curiosity: number;
  currentGoal?: string;
  confidence: number;
}

/** Character ontology in the life world, independent of chat transport. */
export interface CharacterEmbodiment {
  mode: "embodied" | "disembodied" | "unknown";
  worldScope: "life_world" | "unspecified";
  realWorldHumanClaim: "not_claimed" | "explicit" | "unknown";
  unobservedDetailPolicy: "unknown_not_absent";
}

/** Currently supported observation and communication surfaces. */
export interface CharacterAffordances {
  sensoryAccess: Array<
    "life_world_state" | "delivered_text" | "delivered_media"
  >;
  communicationMedia: Array<
    "chat_text" | "chat_image" | "chat_audio" | "chat_video" | "chat_file"
  >;
  remotePhysicalCopresence: "unavailable" | "explicit" | "unknown";
}

export interface CharacterBlueprint {
  identity: {
    canonicalName: string;
    aliases: string[];
    nature: string;
    selfDefinition: string;
    immutableFacts: CharacterFact[];
    canonicalBackground: CharacterFact[];
    identityBoundaries: string[];
    continuity: CharacterContinuity;
  };
  dialogue: DialogueStyle;
  lifeSeed: { interests: CharacterInterestSeed[] };
  /** Optional on disk for compatibility; runtime supplies safe defaults when absent. */
  embodiment?: CharacterEmbodiment;
  /** Optional on disk for compatibility; runtime supplies safe defaults when absent. */
  affordances?: CharacterAffordances;
  provenance: Array<{
    sourceType: "role" | "user" | "training" | "migration";
    sourceId: string;
  }>;
}

/** Immutable compiled character revision. */
export interface CharacterBlueprintRevisionEntity extends Entity {
  actorId: number;
  revisionId: string;
  schemaVersion: number;
  status: "draft" | "published" | "superseded" | "invalid";
  blueprint: CharacterBlueprint;
  source: "preset" | "user" | "compiler" | "migration" | "training";
  publishedAt?: DbDate;
  supersedesRevisionId?: string;
}

export interface CharacterDB {
  getRevision(
    actorId: number,
    revisionId: string,
  ): Promise<CharacterBlueprintRevisionEntity | null>;
  getLatestPublishedRevision(
    actorId: number,
  ): Promise<CharacterBlueprintRevisionEntity | null>;
  listRevisions(actorId: number): Promise<CharacterBlueprintRevisionEntity[]>;
  createRevision(entity: CharacterBlueprintRevisionEntity): Promise<number>;
  invalidateRevision(actorId: number, revisionId: string): Promise<boolean>;
}

/**
 * Represents actor data structure
 */
export interface ActorEntity extends Entity {
  /**
   * Each actor has exactly one role
   */
  roleId: number;
  /**
   * Whether this actor should be loaded as a runtime and participate in
   * schedules, channels, and message handling.
   */
  enabled: boolean;
  /**
   * Optional avatar URL used by UI clients.
   */
  avatarUrl?: string;
  /**
   * Optional actor-specific LLM configuration. Falls back to global defaults
   * when omitted.
   */
  llmConfig?: LLMConfig;
  /**
   * Optional actor-specific web search configuration.
   */
  webSearchConfig?: WebSearchConfig;
  /**
   * Optional actor-specific channel configuration.
   */
  channelConfig?: ChannelConfig;
  /**
   * How this actor was created.
   */
  origin?: "blank" | "imported" | "training";
  /** Active immutable character blueprint revision. */
  activeCharacterRevisionId?: string;
  /**
   * Lifecycle state for actors created by replay training.
   */
  trainingStatus?: "pending" | "running" | "completed" | "failed";
  /**
   * Latest replay training error message, when training failed.
   */
  trainingErrorMessage?: string;
  /**
   * Last replay training state update time.
   */
  trainingUpdatedAt?: DbDate;
  /**
   * The date and time the actor was marked as deleted.
   */
  deletedAt?: DbDate;
  /**
   * The date and time the actor was last updated
   */
  updatedAt?: DbDate;
}

export interface ActorReadOptions {
  /**
   * Include actors marked as deleted.
   */
  includeDeleted?: boolean;
}

/**
 * Interface for actor database operations
 */
export interface ActorDB {
  /**
   * lists actors in the database
   * @returns Promise resolving to an array of actor data
   */
  listActors(options?: ActorReadOptions): Promise<ActorEntity[]>;

  /**
   * gets an actor by id
   * @param id - The unique identifier for the actor
   * @returns Promise resolving to the actor data or null if not found
   */
  getActor(id: number, options?: ActorReadOptions): Promise<ActorEntity | null>;

  /**
   * inserts or updates an actor in the database
   * @param entity - The actor data to upsert
   * @returns Promise resolving to the ID of the created or updated actor
   */
  upsertActor(entity: ActorEntity): Promise<number>;

  /**
   * clears the actor-specific LLM config so runtime falls back to global defaults
   * @param id - The unique identifier for the actor
   * @returns Promise resolving to true if updated, false if not found
   */
  clearActorLlmConfig(id: number): Promise<boolean>;

  /**
   * marks an actor as deleted
   * @param id - The unique identifier for the actor to delete
   * @param deletedAt - Deletion timestamp to persist
   * @returns Promise resolving to true if deleted, false if not found
   */
  deleteActor(id: number, deletedAt?: DbDate): Promise<boolean>;
}

/**
 * Represents user data structure
 */
export interface UserEntity extends Entity {
  /**
   * The name of the user
   */
  name: string;
  /**
   * The description of the user
   */
  description: string;
  /**
   * The avatar of the user
   */
  avatar: string;
  /**
   * Optional Tavily API key owned by the user.
   */
  tavilyApiKey?: string;
  /**
   * The date and time the user was last updated
   */
  updatedAt?: DbDate;
}

/**
 * Interface for user database operations
 */
export interface UserDB {
  /**
   * gets a user by id
   * @param id - The unique identifier for the user
   * @returns Promise resolving to the user data or null if not found
   */
  getUser(id: number): Promise<UserEntity | null>;
  /**
   * inserts or updates a user in the database
   * @param entity - The user data to upsert
   * @returns Promise resolving to the ID of the created or updated user
   */
  upsertUser(entity: UserEntity): Promise<number>;
  /**
   * deletes a user from the database
   * @param id - The unique identifier for the user to delete
   * @returns Promise resolving to true if deleted, false if not found
   */
  deleteUser(id: number): Promise<boolean>;
}

/**
 * Represents user own actor relation data structure
 */
export interface UserOwnActorRelation {
  /**
   * The user ID
   */
  userId: number;
  /**
   * The actor ID
   */
  actorId: number;
}

/**
 * Interface for user own actor relation database operations
 */
export interface UserOwnActorDB {
  /**
   * lists user own actor relations by user id
   * @param req - The request to list user own actor relations
   * @returns Promise resolving to an array of user own actor relation data
   */
  listUserOwnActorRelations(
    req: ListUserOwnActorRelationsRequest,
  ): Promise<UserOwnActorRelation[]>;
  /**
   * Gets the owner user ID for the given actor.
   * Returns null when no owner exists and throws if multiple owners are found.
   * @param actorId - The actor ID.
   */
  getActorOwner(actorId: number): Promise<number | null>;
  /**
   * adds an actor to a user
   * @param entity - The user own actor relation data to add
   * @returns Promise resolving when the operation completes
   */
  addActorToUser(entity: UserOwnActorRelation): Promise<boolean>;
  /**
   * removes an actor from a user
   * @param entity - The user own actor relation data to remove
   * @returns Promise resolving when the operation completes
   */
  removeActorFromUser(entity: UserOwnActorRelation): Promise<boolean>;
  /**
   * Removes all user ownership relations for an actor.
   * @param actorId - The actor ID to remove relations for
   * @returns Promise resolving to the number of removed relations
   */
  removeActorRelationsByActorId(actorId: number): Promise<number>;
}

export interface ListUserOwnActorRelationsRequest {
  /**
   * The user ID to filter user own actor relations by
   */
  userId?: number;
  /**
   * The actor ID to filter user own actor relations by
   */
  actorId?: number;
}

/**
 * Represents an external identity binding.
 */
export interface ExternalIdentityBindingEntity extends Entity {
  /**
   * The local user mapped to the external UID.
   */
  userId: number;
  /**
   * The channel name for this binding.
   */
  channel: string;
  /**
   * The external UID bound to the local entity.
   */
  uid: string;
  /**
   * The date and time the binding was last updated.
   */
  updatedAt?: DbDate;
}

/**
 * Interface for external identity binding database operations.
 */
export interface ExternalIdentityBindingDB {
  /**
   * Lists identity bindings in the database.
   * @param req - Optional filters for the listing.
   * @returns Promise resolving to matching identity bindings.
   */
  listExternalIdentityBindings(
    req: ListExternalIdentityBindingsRequest,
  ): Promise<ExternalIdentityBindingEntity[]>;

  /**
   * Gets a specific identity binding by ID.
   * @param id - The unique identifier for the binding.
   * @returns Promise resolving to the binding data or null if not found.
   */
  getExternalIdentityBinding(
    id: number,
  ): Promise<ExternalIdentityBindingEntity | null>;

  /**
   * Gets an identity binding by external speaker identifier.
   * @param uid - External UID.
   * @returns Promise resolving to the binding data or null if not found.
   */
  getExternalIdentityBindingByUid(
    uid: string,
    channel?: string,
  ): Promise<ExternalIdentityBindingEntity | null>;

  /**
   * Inserts or updates an identity binding.
   * @param entity - The identity binding to upsert.
   * @returns Promise resolving to the created or updated binding ID.
   */
  upsertExternalIdentityBinding(
    entity: ExternalIdentityBindingEntity,
  ): Promise<number>;

  /**
   * Deletes an identity binding.
   * @param id - The unique identifier for the binding to delete.
   * @returns Promise resolving to true if deleted, false if not found.
   */
  deleteExternalIdentityBinding(id: number): Promise<boolean>;
}

export interface ListExternalIdentityBindingsRequest {
  /**
   * The local user ID to filter by.
   */
  userId?: number;
  /**
   * The channel name to filter by.
   */
  channel?: string;
  /**
   * The external UID to filter by.
   */
  uid?: string;
}

/**
 * Represents conversation data structure
 */
export type ConversationPace = "quiet" | "light" | "engaged";
export type ConversationAct =
  | "answer"
  | "acknowledge"
  | "emotionally_validate"
  | "share"
  | "joke"
  | "clarify"
  | "challenge"
  | "ask"
  | "repair"
  | "stay_silent"
  | "close";

export interface ConversationRealismState {
  schemaVersion: number;
  currentTopic: string;
  userIntent: string;
  emotionalTone: string;
  actorAttitude: string;
  relationshipContext: string;
  openLoops: Array<{ topic: string; status: "open" | "resolved" }>;
  unansweredQuestions: string[];
  recentMisunderstandings: string[];
  desiredPace: ConversationPace;
  preferredActs: ConversationAct[];
  lastMeaningfulTurnAt?: DbDate;
  sourceMessageIds: number[];
}

export interface ConversationAttention {
  schemaVersion: number;
  urgency: number;
  openness: number;
  userResponseLikelihood: number;
  consecutiveUnansweredFocuses: number;
  lastUserMessageAt?: DbDate;
  lastFocusAt?: DbDate;
  nextReviewAt?: DbDate;
  stopConditions: string[];
}

export interface ConversationEntity extends Entity {
  /**
   * The display name of the conversation.
   */
  name: string;
  /**
   * Description of the conversation source/context.
   * Defaults to "None." when no explicit source is provided.
   */
  description: string;
  /**
   * The actor owning this conversation session.
   */
  actorId: number;
  /**
   * Session identifier bound to this conversation.
   */
  session: string;
  /**
   * Whether this conversation allows proactive messages.
   */
  allowProactive?: boolean;
  /** Persistent bounded psychological state for the conversation. */
  realismState?: ConversationRealismState;
  /** Persistent adaptive proactive-attention state. */
  attention?: ConversationAttention;
  /**
   * The date and time the conversation was last updated.
   */
  updatedAt?: DbDate;
}

/**
 * Interface for conversation database operations
 */
export interface ConversationDB {
  /**
   * Lists conversations in the database
   * @returns Promise resolving to an array of conversation data
   */
  listConversations(
    req: ListConversationsRequest,
  ): Promise<ConversationEntity[]>;

  /**
   * gets a conversation by id
   * @param id - The unique identifier for the conversation
   * @returns Promise resolving to the conversation data or null if not found
   */
  getConversation(id: number): Promise<ConversationEntity | null>;

  /**
   * Gets a specific conversation by actor and session.
   * @param actorId - The actor identifier owning the conversation.
   * @param session - Session identifier.
   * @returns Promise resolving to the conversation data or null if not found.
   */
  getConversationByActorAndSession(
    actorId: number,
    session: string,
  ): Promise<ConversationEntity | null>;

  /**
   * inserts or updates a conversation in the database
   * @param entity - The conversation data to upsert
   * @returns Promise resolving to the ID of the created or updated conversation
   */
  upsertConversation(entity: ConversationEntity): Promise<number>;
  updateConversationRealismState(
    id: number,
    state: ConversationRealismState,
  ): Promise<boolean>;
  updateConversationAttention(
    id: number,
    attention: ConversationAttention,
  ): Promise<boolean>;

  /**
   * deletes a conversation from the database
   * @param id - The unique identifier for the conversation to delete
   * @returns Promise resolving to true if deleted, false if not found
   */
  deleteConversation(id: number): Promise<boolean>;
  /**
   * Deletes all conversations owned by an actor.
   * @param actorId - The actor ID to delete conversations for
   * @returns Promise resolving to the number of deleted conversations
   */
  deleteConversationsByActorId(actorId: number): Promise<number>;
}

export interface ListConversationsRequest {
  /**
   * The actor ID to filter conversations by
   */
  actorId?: number;
  /**
   * The session identifier to filter conversations by.
   */
  session?: string;
}

/**
 * Represents conversation message data structure
 */
export interface ConversationMessageEntity extends Entity {
  /**
   * The conversation ID
   */
  conversationId: number;
  /**
   * The actor identifier owning the actor-scoped message index.
   */
  actorId: number;
  /**
   * The actor-scoped readable message ID.
   */
  msgId: number;
  /**
   * Platform-scoped message identifier.
   */
  channelMessageId?: string;
  /** Durable Inbox identity. Legacy rows may have only this field. */
  inboxId?: string;
  /** Separates inbound user commit from actor reply/silence outcome. */
  inboxCommitRole?: "input" | "outcome";
  /**
   * Whether the message has already entered the buffered recent-history window.
   */
  buffered?: boolean;
  /**
   * Whether this buffered message was observed or produced by the actor and
   * should count toward conversation rollup.
   */
  activityTarget?: boolean;
  /**
   * The date and time this message was consumed by a conversation-activity update.
   */
  activityProcessedAt?: DbDate;
  /**
   * The conversation message
   */
  message: ConversationMessage;
}

/**
 * Represents conversation message
 */
export type ConversationMessage =
  | ConversationUserMessage
  | ConversationActorMessage;

export interface ConversationMessageBase<K extends "user" | "actor"> {
  kind: K;
  msgId?: number;
  contents: InputContent[];
  replyTo?: MessageReplyRef;
}

/**
 * Represents conversation message from the user
 */
export interface ConversationUserMessage extends ConversationMessageBase<"user"> {
  /**
   * External UID visible to the model.
   */
  uid: string;
  /**
   * Display name shown to the model.
   */
  name: string;
}

/**
 * Represents conversation message from the actor
 */
export interface ConversationActorMessage extends ConversationMessageBase<"actor"> {
  /**
   * Display name shown to the model.
   */
  name: string;
  /**
   * Internal thought persisted with the actor reply.
   */
  think?: string;
  /**
   * Whether this hidden actor message records a keep_silence decision.
   */
  keep_silence?: true;
}

/**
 * Interface for conversation message database operations
 */
export interface ConversationMessageDB {
  /**
   * lists conversation messages in the database
   * @returns Promise resolving to an array of conversation message data
   */
  listConversationMessages(
    req: ListConversationMessagesRequest,
  ): Promise<ConversationMessageEntity[]>;

  /**
   * counts conversation messages in the database
   * @param conversationId - The conversation ID to count messages for
   * @param buffered - Optional buffered-state filter
   * @returns Promise resolving to the number of matching messages
   */
  countConversationMessages(
    conversationId: number,
    buffered?: boolean,
  ): Promise<number>;

  /**
   * Reserves the next message ID for an actor.
   * @param actorId - The actor ID to reserve a message ID for
   * @returns Promise resolving to the reserved actor-scoped msgId
   */
  reserveMessageId(actorId: number): Promise<number>;

  /**
   * gets a conversation message by id
   * @param id - The unique identifier for the conversation message
   * @returns Promise resolving to the conversation message data or null if not found
   */
  getConversationMessage(id: number): Promise<ConversationMessageEntity | null>;

  /**
   * inserts a conversation message in the database
   * @param entity - The conversation message to add
   * @returns Promise resolving to the stored message entity with assigned IDs
   */
  addConversationMessage(
    entity: Omit<ConversationMessageEntity, "id" | "msgId"> & {
      msgId?: number;
    },
  ): Promise<ConversationMessageEntity & { id: number; msgId: number }>;

  /**
   * Updates the platform-scoped message identifier for a stored conversation message.
   * @param conversationId - The conversation ID of the target message
   * @param msgId - The actor-scoped msgId of the target message
   * @param channelMessageId - The platform message identifier to persist
   * @returns Promise resolving to true if the message exists and was updated
   */
  updateConversationMessageChannelMessageId(
    conversationId: number,
    msgId: number,
    channelMessageId: string,
  ): Promise<boolean>;

  /**
   * Marks stored messages as buffered so they can participate in
   * rebuilt recent-history prompts.
   * @param conversationId - The conversation ID of the target messages
   * @param msgIds - Actor-scoped msgIds to update
   * @param activityTarget - Whether these messages should count toward rollup
   * @returns Promise resolving to the number of updated rows
   */
  markConversationMessagesBuffered(
    conversationId: number,
    msgIds: number[],
    activityTarget?: boolean,
  ): Promise<number>;

  /**
   * Marks buffered messages as consumed by a conversation-activity update.
   * @param conversationId - The conversation ID of the target messages
   * @param msgIds - Actor-scoped msgIds to update
   * @param processedAt - Processing timestamp
   * @returns Promise resolving to the number of updated rows
   */
  markConversationMessagesActivityProcessed(
    conversationId: number,
    msgIds: number[],
    processedAt: DbDate,
  ): Promise<number>;

  /**
   * deletes a conversation message from the database
   * @param id - The unique identifier for the conversation message to delete
   * @returns Promise resolving to true if deleted, false if not found
   */
  deleteConversationMessage(id: number): Promise<boolean>;
  /**
   * Deletes all conversation messages owned by an actor.
   * @param actorId - The actor ID to delete messages for
   * @returns Promise resolving to the number of deleted messages
   */
  deleteConversationMessagesByActorId(actorId: number): Promise<number>;
  /**
   * Deletes all messages in a conversation.
   * @param conversationId - The conversation ID to delete messages for
   * @returns Promise resolving to the number of deleted messages
   */
  deleteConversationMessagesByConversationId(
    conversationId: number,
  ): Promise<number>;
}

export interface ListConversationMessagesRequest {
  /**
   * The conversation ID to filter conversation messages by
   */
  conversationId?: number;
  /**
   * The actor ID to filter conversation messages by.
   */
  actorId?: number;
  /**
   * Max number of messages to return
   */
  limit?: number;
  /**
   * Sort order by createdAt
   */
  sort?: "asc" | "desc";
  /**
   * Filter conversation messages created before the given date and time
   */
  createdBefore?: DbDate;
  /**
   * Filter conversation messages created after the given date and time
   */
  createdAfter?: DbDate;
  /**
   * Filter conversation messages by actor-scoped message IDs.
   */
  msgIds?: number[];
  channelMessageId?: string;
  /**
   * Filter messages by buffered state. `true` should also include legacy rows
   * where the field is absent.
   */
  buffered?: boolean;
}

/**
 * Represents short-term memory data structure.
 */
export interface ShortTermMemoryEntity extends Entity {
  /**
   * The granularity of short-term memory.
   */
  kind: "activity" | "day" | "month" | "year";
  /**
   * The owner of the short-term memory.
   */
  actorId: number;
  /**
   * Canonical date key for the memory record.
   */
  date: string;
  /**
   * Logical day bucket used when rolling activity into day memory.
   */
  dayDate?: string;
  /**
   * The memory text.
   */
  memory: string;
  /** Optional durable source identity for idempotent system projections. */
  sourceType?: "life_activity";
  sourceId?: number;
  sourceStatus?: LifeActivityStatus;
  /** Durable append-only remediation identity and source. */
  remediationNaturalKey?: string;
  remediationSource?: {
    storage: "short-term" | "long-term";
    id: number;
    policyVersion: number;
  };
  /**
   * The date and time the short-term memory was last updated.
   */
  updatedAt?: DbDate;
  /**
   * The date and time the short-term memory was consumed by a higher-level rollup.
   */
  processedAt?: DbDate;
}

/**
 * Interface for short-term memory database operations.
 */
export interface ShortTermMemoryDB {
  /**
   * Lists short-term memories in the database.
   * @returns Promise resolving to an array of short-term memory data.
   */
  listShortTermMemories(
    req: ListShortTermMemoriesRequest,
  ): Promise<ShortTermMemoryEntity[]>;
  /**
   * Appends a short-term memory to the database.
   * @param entity - The short-term memory to append.
   * @returns Promise resolving to the ID of the created memory.
   */
  appendShortTermMemory(entity: ShortTermMemoryEntity): Promise<number>;
  /**
   * Upserts a short-term memory in the database.
   * @param entity - The short-term memory to upsert.
   * @returns Promise resolving to the ID of the created or updated memory.
   */
  upsertShortTermMemory(entity: ShortTermMemoryEntity): Promise<number>;
  /**
   * Deletes a short-term memory from the database.
   * @param id - The unique identifier for the short-term memory to delete.
   * @returns Promise resolving to true if deleted, false if not found.
   */
  deleteShortTermMemory(id: number): Promise<boolean>;
  /**
   * Deletes all short-term memories owned by an actor.
   * @param actorId - The actor ID to delete memories for.
   * @returns Promise resolving to the number of deleted memories.
   */
  deleteShortTermMemoriesByActorId(actorId: number): Promise<number>;
}

export interface ListShortTermMemoriesRequest {
  /**
   * The actor ID to filter short-term memories by.
   */
  actorId?: number;
  /**
   * The kind of short-term memory to filter by.
   */
  kind?: ShortTermMemoryEntity["kind"];
  /** Durable projection source filters. */
  sourceType?: ShortTermMemoryEntity["sourceType"];
  sourceId?: number;
  /**
   * Exact identifier filters.
   */
  ids?: number[];
  /**
   * Exact date filter.
   */
  date?: string;
  /**
   * Exact date filters.
   */
  dates?: string[];
  /**
   * Sort order by date.
   */
  sort?: "asc" | "desc";
  /**
   * Max number of memories to return.
   */
  limit?: number;
  /**
   * Filter short-term memories created before the given date and time.
   */
  createdBefore?: DbDate;
  /**
   * Filter short-term memories created after the given date and time.
   */
  createdAfter?: DbDate;
  /**
   * Filter by processed state. `false` also includes legacy rows where the field is absent.
   */
  processed?: boolean;
}

/**
 * Represents long term memory data structure
 */
export interface LongTermMemoryEntity extends Entity {
  /**
   * The owner of the long term memory
   */
  actorId: number;
  /**
   * The 0-index to search, a.k.a. 一级分类
   */
  index0: string;
  /**
   * The 1-index to search, a.k.a. 二级分类
   */
  index1: string;
  /**
   * The memory text when the actor saw the messages.
   */
  memory: string;
  /**
   * The messages ids facilitating the long term memory, for debugging purpose.
   */
  messages?: number[];
  /** Durable append-only remediation identity and source. */
  remediationNaturalKey?: string;
  remediationSource?: {
    storage: "short-term" | "long-term";
    id: number;
    policyVersion: number;
  };
}

/**
 * Interface for long term memory document storage operations.
 */
export interface LongTermMemoryStore {
  /**
   * lists long term memories in the database
   * @returns Promise resolving to an array of long term memory data
   */
  listLongTermMemories(
    req: ListLongTermMemoriesRequest,
  ): Promise<LongTermMemoryEntity[]>;
  /**
   * appends a long term memory to the database
   * @param entity - The long term memory to append
   * @returns Promise resolving to the ID of the created memory
   */
  appendLongTermMemory(entity: LongTermMemoryEntity): Promise<number>;
  /**
   * deletes a long term memory from the database
   * @param id - The unique identifier for the long term memory to delete
   * @returns Promise resolving to true if deleted, false if not found
   */
  deleteLongTermMemory(id: number): Promise<boolean>;
  /**
   * Deletes all long term memories owned by an actor.
   * @param actorId - The actor ID to delete memories for
   * @returns Promise resolving to the number of deleted memories
   */
  deleteLongTermMemoriesByActorId(actorId: number): Promise<number>;
}

/**
 * Long term memory vector index lifecycle state.
 */
export type VectorIndexState =
  | "not_started"
  | "indexing"
  | "ready"
  | "degraded"
  | "failed";

export interface VectorIndexStatus {
  state: VectorIndexState;
  activeFingerprint: string | null;
  activeProvider: EmbeddingProvider | null;
  activeModel: string | null;
  dimensions?: number;
  startedAt?: number;
  finishedAt?: number;
  totalMemories?: number;
  indexedMemories?: number;
  error?: string;
}

/**
 * Full long term memory database operations, including vector search/indexing.
 */
export interface LongTermMemoryDB
  extends LongTermMemoryStore, LongTermMemorySearcher {
  ensureVectorIndex(config: EmbeddingConfig): Promise<VectorIndexStatus>;
  getVectorIndexStatus(): VectorIndexStatus;
}

export interface ListLongTermMemoriesRequest {
  /**
   * The actor ID to filter long term memories by
   */
  actorId?: number;
  /**
   * Max number of memories to return
   */
  limit?: number;
  /**
   * Filter long term memories created before the given date and time
   */
  createdBefore?: DbDate;
  /**
   * Filter long term memories created after the given date and time
   */
  createdAfter?: DbDate;
}

/**
 * Interface for a long term memory indexer
 */
export interface LongTermMemoryIndexer {
  /**
   * Indexes a long term memory
   * @param entity - The long term memory to index
   * @returns Promise resolving to void
   */
  indexLongTermMemory(entity: LongTermMemoryEntity): Promise<void>;
}

/**
 * Interface for long term memory searcher
 */
export interface LongTermMemorySearcher {
  /**
   * searches for long term memories
   * @param req - The request to search for long term memories
   * @returns Promise resolving to an array of long term memory data
   */
  searchLongTermMemories(
    req: SearchLongTermMemoriesRequest,
  ): Promise<(LongTermMemoryEntity & CreatedField)[]>;
}

export interface SearchLongTermMemoriesRequest {
  /**
   * The actor ID to filter long term memories by
   */
  actorId: number;
  /**
   * The memory text to search against.
   */
  memory: string;
  /**
   * The maximum number of memories to return.
   */
  limit: number;
  /**
   * The 0-index to filter, a.k.a. 一级分类
   */
  index0?: string;
  /**
   * The 1-index to filter, a.k.a. 二级分类
   */
  index1?: string;
}

export type RelationshipEventType =
  | "introduction"
  | "trust"
  | "care"
  | "conflict"
  | "promise"
  | "boundary"
  | "repair"
  | "shared_experience"
  | "name_correction"
  | "preferred_address"
  | "correction"
  | "relationship_confirmation";

export interface RelationshipEventEntity extends Entity {
  actorId: number;
  personId: string;
  conversationId?: number;
  type: RelationshipEventType;
  summary: string;
  emotionalMeaning: string;
  actorInterpretation: string;
  confidence: number;
  occurredAt: DbDate;
  sourceMessageIds: number[];
  idempotencyKey: string;
  schemaVersion: number;
}

export interface RelationshipStateEntity extends Entity {
  actorId: number;
  personId: string;
  schemaVersion: number;
  familiarity: number;
  trust: number;
  emotionalCloseness: number;
  interactionEase: number;
  preferredTone: string[];
  sensitiveTopics: string[];
  sharedHabits: string[];
  openPromises: Array<{
    summary: string;
    sourceMessageId: number;
    status: "open" | "fulfilled" | "cancelled";
  }>;
  recentTension?: string;
  updatedAt: DbDate;
}

export interface RelationshipDB {
  getRelationshipState(
    actorId: number,
    personId: string,
  ): Promise<RelationshipStateEntity | null>;
  upsertRelationshipState(entity: RelationshipStateEntity): Promise<number>;
  appendRelationshipEvent(entity: RelationshipEventEntity): Promise<number>;
  listRelationshipEvents(req: {
    actorId: number;
    personId: string;
    limit?: number;
  }): Promise<RelationshipEventEntity[]>;
  deleteActorRelationshipData(actorId: number): Promise<number>;
}

export interface TokenUsageRecordEntity extends Entity, TokenUsageTotals {
  actorId: number;
  createdAt: DbDate;
  source: TokenUsageSource;
  conversationId?: number;
  model: string;
}

export interface SummarizeActorTokenUsageRequest {
  actorId: number;
  from?: DbDate;
  to?: DbDate;
}

export interface TokenUsageSourceSummary extends TokenUsageTotals {
  source: TokenUsageSource;
}

export interface TokenUsageDailySummary extends TokenUsageTotals {
  date: string;
}

export interface ActorTokenUsageSummary {
  total: TokenUsageTotals;
  bySource: TokenUsageSourceSummary[];
  byDay: TokenUsageDailySummary[];
}

export interface TokenUsageDB {
  createTokenUsageRecord(entity: TokenUsageRecordEntity): Promise<number>;
  summarizeActorTokenUsage(
    req: SummarizeActorTokenUsageRequest,
  ): Promise<ActorTokenUsageSummary>;
  deleteTokenUsageRecordsByActorId(actorId: number): Promise<number>;
}

/** The provenance of an actor experience. */
export type ExperienceSource =
  | "world"
  | "activity"
  | "web"
  | "conversation"
  | "imagination"
  | "system";

/** A reason that contributed to the current mood. */
export interface MoodCause {
  source: ExperienceSource;
  description: string;
  occurredAt: DbDate;
  weight?: number;
}

/** Low-dimensional, explainable actor mood state. */
export interface MoodState {
  valence: number;
  arousal: number;
  socialEnergy: number;
  curiosity: number;
  stress: number;
  updatedAt: DbDate;
  causes: MoodCause[];
}

/** Persistent snapshot of an actor's current life/world state. */
export interface ActorLifeStateEntity extends Entity {
  actorId: number;
  worldId: string;
  timezone: string;
  homeLocationId: string;
  currentLocationId: string;
  /** Legacy direct-navigation timestamp; retained for old records. */
  homeNavigationAt?: DbDate;
  /** Unified monotonic location fence shared by moves and activity projection. */
  locationFenceAt?: DbDate;
  /** Deterministic tie-break when two location facts have the same timestamp. */
  locationFenceOrder?: string;
  /** Short bounded lock serializing furniture observation with location writes. */
  homeInspectionToken?: string;
  homeInspectionUntil?: DbDate;
  currentActivityId?: number;
  mood: MoodState;
  /** Most recently completed activity IDs, oldest first (at most ten). */
  recentCompletedActivityIds: number[];
  /** Durable fencing tuple for the latest completed-activity state projection. */
  stateProjectionCompletedAt?: DbDate;
  stateProjectionActivityId?: number;
  stateProjectionVersion?: number;
  updatedAt?: DbDate;
}

export type LifeActivityStatus =
  | "planned"
  | "running"
  | "completed"
  | "cancelled";

export type LifeActivityAttemptOutcome =
  | "running"
  | "retry_scheduled"
  | "blocked"
  | "needs_attention"
  | "completed"
  | "cancelled";

/** Durable execution audit. Generation identifies the activity projection; token identifies one claim. */
export interface LifeActivityAttempt {
  token: string;
  generation: number;
  attemptNumber: number;
  startedAt: DbDate;
  leaseExpiresAt: DbDate;
  endedAt?: DbDate;
  outcome: LifeActivityAttemptOutcome;
  progress?: string;
  blockReason?: string;
  error?: string;
}

export type LifeActivityProjectionStatus =
  | "pending"
  | "scheduled"
  | "running"
  | "terminal"
  | "needs_attention";

export interface LifeActivityProjection {
  generation: number;
  naturalKey: string;
  status: LifeActivityProjectionStatus;
  scheduledAt?: DbDate;
  observedAt: DbDate;
  error?: string;
}

/** A planned or executed activity in an actor's life. */
export interface LifeActivityEntity extends Entity {
  actorId: number;
  type: string;
  title: string;
  locationId: string;
  status: LifeActivityStatus;
  plannedAt: DbDate;
  plannedStartAt: DbDate;
  startedAt?: DbDate;
  completedAt?: DbDate;
  cancelledAt?: DbDate;
  motivation: string;
  expectedOutcome?: string;
  /** Stable business generation. It changes only when an activity is explicitly regenerated. */
  activityGeneration?: number;
  /** Partial, explicitly non-terminal progress from an execution attempt. */
  progress?: string;
  /** Earliest time at which a planned activity may be claimed again. */
  nextAttemptAt?: DbDate;
  attemptCount?: number;
  lastAttemptAt?: DbDate;
  lastBlockReason?: string;
  lastError?: string;
  /** Stops automatic execution after bounded retries while preserving recoverability. */
  autoRetryDisabled?: boolean;
  needsAttentionAt?: DbDate;
  /** Legacy alias for currentAttemptToken; retained for forward compatibility. */
  executionKey?: string;
  /** Unique claim token for the currently running attempt (never an Agenda generation key). */
  currentAttemptToken?: string;
  /** Append-only bounded-by-policy attempt audit. */
  attempts?: LifeActivityAttempt[];
  /** Last observed one-way Agenda projection state. */
  projection?: LifeActivityProjection;
  leaseExpiresAt?: DbDate;
  result?: string;
  moodBefore?: MoodState;
  moodAfter?: MoodState;
  relatedInterestIds: number[];
  relatedMemoryIds: number[];
  experienceSource: ExperienceSource;
  /** Stable scheduler/executor key used to make activity creation idempotent. */
  idempotencyKey?: string;
  /** Per-projection completion ledger for restart reconciliation. */
  effects?: LifeActivityEffects;
  /** Set after every currently supported completion projection is recorded. */
  effectsAppliedAt?: DbDate;
  /** Projection schema version used to fence compatible state replays. */
  effectsVersion?: number;
  updatedAt?: DbDate;
}

export interface LifeActivityEffects {
  stateAppliedAt?: DbDate;
  interestAppliedAt?: DbDate;
  visitAppliedAt?: DbDate;
  shareAppliedAt?: DbDate;
  memoryAppliedAt?: DbDate;
}

export type LifeActivityEffect = keyof LifeActivityEffects;

export interface ListLifeActivitiesRequest {
  actorId?: number;
  status?: LifeActivityStatus | LifeActivityStatus[];
  plannedBefore?: DbDate;
  plannedAfter?: DbDate;
  limit?: number;
  sort?: "asc" | "desc";
  /** Filter completion records by whether all effects have been projected. */
  effectsApplied?: boolean;
  /** Stable completedAt/id cursor (exclusive), used with completed status. */
  completedAfter?: { completedAt: DbDate; id: number };
}

/** Fields that may be recorded while atomically changing activity status. */
export type LifeActivityTransitionPatch = Partial<
  Pick<
    LifeActivityEntity,
    | "locationId"
    | "progress"
    | "nextAttemptAt"
    | "attemptCount"
    | "lastAttemptAt"
    | "lastBlockReason"
    | "lastError"
    | "autoRetryDisabled"
    | "needsAttentionAt"
    | "executionKey"
    | "leaseExpiresAt"
    | "result"
    | "moodBefore"
    | "moodAfter"
    | "relatedInterestIds"
    | "relatedMemoryIds"
    | "effects"
    | "effectsAppliedAt"
  >
>;

export interface LifeActivityTransitionRequest {
  id: number;
  from: LifeActivityStatus;
  to: LifeActivityStatus;
  patch?: LifeActivityTransitionPatch;
  transitionedAt?: DbDate;
}

export interface ClaimLifeActivityRequest {
  id: number;
  /** Fences an obsolete Agenda projection before any executor work starts. */
  expectedGeneration?: number;
  executionKey?: string;
  transitionedAt?: DbDate;
  leaseDurationMs?: number;
  patch?: LifeActivityTransitionPatch;
}

export interface RequeueLifeActivityRequest {
  id: number;
  /** Omit only when recovering a legacy running record without a lease key. */
  executionKey?: string;
  retryAt: DbDate;
  transitionedAt?: DbDate;
  progress?: string;
  blockReason?: string;
  error?: string;
  autoRetryDisabled?: boolean;
  needsAttentionAt?: DbDate;
}

export interface MarkLifeActivityProjectionRequest {
  id: number;
  generation: number;
  status: LifeActivityProjectionStatus;
  observedAt?: DbDate;
  scheduledAt?: DbDate;
  error?: string;
}

export interface CompleteLifeActivityRequest {
  id: number;
  executionKey: string;
  transitionedAt?: DbDate;
  patch?: LifeActivityTransitionPatch;
}

export type ActorInterestStatus = "curious" | "active" | "resting" | "dormant";

export interface InterestDiscovery {
  summary: string;
  source: ExperienceSource;
  discoveredAt: DbDate;
  webDiscoveryId?: number;
}

/** A durable, gradually evolving actor interest. */
export interface ActorInterestEntity extends Entity {
  actorId: number;
  topic: string;
  affinity: number;
  competence: number;
  curiosity: number;
  novelty: number;
  fatigue: number;
  status: ActorInterestStatus;
  currentGoal?: string;
  lastEngagedAt?: DbDate;
  totalEngagements: number;
  discoveries: InterestDiscovery[];
  relatedMemoryIds: number[];
  /** Completion activity natural keys already applied to counters. */
  appliedActivityIds?: number[];
  updatedAt?: DbDate;
}

export type WebDiscoveryReliability = "unknown" | "low" | "medium" | "high";

/** A sourced fact found during bounded web exploration. */
export interface WebDiscoveryEntity extends Entity {
  actorId: number;
  sourceUrl: string;
  title: string;
  fetchedAt: DbDate;
  excerpt: string;
  reliability: WebDiscoveryReliability;
  actorReflection: string;
  relatedInterestIds: number[];
  expiresAt?: DbDate;
  updatedAt?: DbDate;
}

export type ShareCandidateStatus =
  | "pending"
  | "shared"
  | "expired"
  | "dismissed";

/** A life experience that may be shared in a future conversation. */
export interface ShareCandidateEntity extends Entity {
  actorId: number;
  experienceId: string;
  salience: number;
  emotionalIntensity: number;
  userRelevance: number;
  novelty: number;
  urgency: number;
  expiresAt: DbDate;
  status: ShareCandidateStatus;
  sharedAt?: DbDate;
  dismissedAt?: DbDate;
  updatedAt?: DbDate;
}

export interface ListActorInterestsRequest {
  actorId?: number;
  status?: ActorInterestStatus | ActorInterestStatus[];
}

export interface ListWebDiscoveriesRequest {
  actorId?: number;
  relatedInterestId?: number;
  fetchedAfter?: DbDate;
  limit?: number;
}

export interface ListShareCandidatesRequest {
  actorId?: number;
  status?: ShareCandidateStatus | ShareCandidateStatus[];
  unexpiredAt?: DbDate;
  limit?: number;
}

export type FactKnowledge = "unknown" | "reported" | "observed";

export interface HomeObjectInteraction {
  position: "open" | "closed" | "not-applicable";
  contentsKnowledge: "unknown" | "observed" | "not-applicable";
  observedContents?: string[];
  observedAt?: DbDate;
}

/** Actor-scoped factual state for a stable item of furniture or storage. */
export interface HomeObjectEntity extends Entity {
  actorId: number;
  worldId: string;
  objectKey: string;
  locationId: string;
  name: string;
  kind: string;
  description: string;
  container: boolean;
  interaction: HomeObjectInteraction;
  updatedAt?: DbDate;
}

export interface WorldPlaceDetail {
  key: string;
  value?: string;
  knowledge: FactKnowledge;
  source?: ExperienceSource;
  observedAt?: DbDate;
}

export type WorldPlaceImportance =
  | "ordinary"
  | "notable"
  | "significant"
  | "landmark";
export type WorldPlaceDetailLevel = "outline" | "basic" | "rich" | "deep";

/** Lifecycle of a place as it becomes part of an actor's world. */
export type WorldPlaceStatus =
  | "rumored"
  | "located"
  | "visited"
  | "familiar"
  | "dormant"
  | "closed";

/** How an actor learned about a place or connection. */
export interface WorldProvenance {
  source: ExperienceSource;
  /** Stable identifier in the source system, when one exists. */
  sourceId?: string;
  description?: string;
  observedAt: DbDate;
}

/** An actor-owned place that can be added to the world over time. */
export interface WorldPlaceEntity extends Entity {
  actorId: number;
  worldId: string;
  /** Stable actor/world-local key used to deduplicate repeated discoveries. */
  placeKey: string;
  name: string;
  kind?: string;
  description?: string;
  /** Built-in location from which this place can currently be reached. */
  anchorLocationId?: string;
  openHours?: Array<{ days: number[]; opens: string; closes: string }>;
  availableActivityTypes: string[];
  weatherExposure: "indoor" | "outdoor" | "mixed";
  private: boolean;
  status: WorldPlaceStatus;
  provenance: WorldProvenance;
  tags: string[];
  firstLocatedAt?: DbDate;
  lastVisitedAt?: DbDate;
  visitCount: number;
  /** Explicit importance; missing legacy values safely mean ordinary. */
  importance?: WorldPlaceImportance;
  /** Persisted deterministic projection of importance and visit count. */
  detailLevel?: WorldPlaceDetailLevel;
  /** Facts may be unknown/reported/observed; absence is never inferred. */
  details?: WorldPlaceDetail[];
  /** Exploration activity natural keys already counted as visits. */
  visitedActivityIds?: number[];
  /** Durable exploration generation; cancellation remains a tombstone until explicit reopen. */
  explorationGeneration?: number;
  explorationReopenedAt?: DbDate;
  updatedAt?: DbDate;
}

export interface ListWorldPlacesRequest {
  actorId?: number;
  worldId?: string;
  status?: WorldPlaceStatus | WorldPlaceStatus[];
  tag?: string;
  limit?: number;
}

export interface WorldPlaceTransitionRequest {
  id: number;
  from: WorldPlaceStatus;
  to: WorldPlaceStatus;
  transitionedAt?: DbDate;
}

/** Lifecycle of a navigable or social connection between two places. */
export type WorldPlaceConnectionStatus =
  | "rumored"
  | "known"
  | "traversed"
  | "dormant"
  | "closed";

/** An actor-owned directed connection between two places. */
export interface WorldPlaceConnectionEntity extends Entity {
  actorId: number;
  worldId: string;
  fromPlaceId: number;
  toPlaceId: number;
  /** Distinguishes multiple routes between the same pair (for example, walk/train). */
  kind: string;
  status: WorldPlaceConnectionStatus;
  description?: string;
  provenance: WorldProvenance;
  traversalCount: number;
  lastTraversedAt?: DbDate;
  updatedAt?: DbDate;
}

export interface ListWorldPlaceConnectionsRequest {
  actorId?: number;
  worldId?: string;
  placeId?: number;
  status?: WorldPlaceConnectionStatus | WorldPlaceConnectionStatus[];
  limit?: number;
}

export interface WorldPlaceConnectionTransitionRequest {
  id: number;
  from: WorldPlaceConnectionStatus;
  to: WorldPlaceConnectionStatus;
  transitionedAt?: DbDate;
}

/** Durable evidence that caused a place to enter or advance in the world. */
export interface PlaceDiscoveryEntity extends Entity {
  actorId: number;
  worldId: string;
  placeId: number;
  /** Stable source-local key used to make ingestion idempotent. */
  discoveryKey: string;
  summary: string;
  provenance: WorldProvenance;
  relatedActivityId?: number;
  relatedMemoryIds: number[];
  updatedAt?: DbDate;
}

export interface ListPlaceDiscoveriesRequest {
  actorId?: number;
  worldId?: string;
  placeId?: number;
  source?: ExperienceSource;
  observedAfter?: DbDate;
  limit?: number;
}

/** Persistence operations for the life-world MVP. */
export interface ListHomeObjectsRequest {
  actorId: number;
  worldId?: string;
  locationId?: string;
}

export interface MoveActorHomeLocationRequest {
  actorId: number;
  worldId: string;
  locationId: string;
  movedAt: DbDate;
}

export interface ObserveHomeObjectRequest {
  actorId: number;
  worldId: string;
  locationId: string;
  objectKey: string;
  observedAt: DbDate;
  /** Location fence observed by the controller before this interaction. */
  expectedLocationFenceAt?: DbDate;
  expectedLocationFenceOrder?: string;
  /** Opening is an observed physical state; it never implies known contents. */
  open?: boolean;
}

export interface LifeWorldDB {
  getActorLifeState(actorId: number): Promise<ActorLifeStateEntity | null>;
  listHomeObjects?(req: ListHomeObjectsRequest): Promise<HomeObjectEntity[]>;
  upsertHomeObject?(entity: HomeObjectEntity): Promise<number>;
  observeHomeObject?(
    req: ObserveHomeObjectRequest,
  ): Promise<HomeObjectEntity | null>;
  upsertActorLifeState(entity: ActorLifeStateEntity): Promise<number>;
  moveActorHomeLocation?(
    req: MoveActorHomeLocationRequest,
  ): Promise<ActorLifeStateEntity | null>;

  getLifeActivity(id: number): Promise<LifeActivityEntity | null>;
  /** Exact authoritative query; never inferred from a recent-activity window. */
  getCurrentLifeActivity?(actorId: number): Promise<LifeActivityEntity | null>;
  listLifeActivities(
    req: ListLifeActivitiesRequest,
  ): Promise<LifeActivityEntity[]>;
  /** Optional direct completion-recovery query; older adapters may omit it. */
  listLifeActivitiesNeedingEffects?(
    actorId: number,
    limit: number,
  ): Promise<LifeActivityEntity[]>;
  upsertLifeActivity(entity: LifeActivityEntity): Promise<number>;
  transitionLifeActivity(
    req: LifeActivityTransitionRequest,
  ): Promise<LifeActivityEntity | null>;
  /** Atomically claims a planned activity; returns null when another executor won. */
  claimLifeActivity(
    req: ClaimLifeActivityRequest,
  ): Promise<LifeActivityEntity | null>;
  /** Records one-way Agenda projection observations without changing business status. */
  markLifeActivityProjection?(
    req: MarkLifeActivityProjectionRequest,
  ): Promise<LifeActivityEntity | null>;
  /** Lease-aware running -> planned retry transition. */
  requeueLifeActivity?(
    req: RequeueLifeActivityRequest,
  ): Promise<LifeActivityEntity | null>;
  /** Lease-aware, idempotent running -> completed transition. */
  completeLifeActivity?(
    req: CompleteLifeActivityRequest,
  ): Promise<LifeActivityEntity | null>;
  /** Claims a completion projection once; false means it was already claimed. */
  claimLifeActivityEffect?(
    id: number,
    effect: LifeActivityEffect,
    appliedAt?: DbDate,
  ): Promise<boolean>;
  markLifeActivityEffectsApplied?(
    id: number,
    appliedAt?: DbDate,
  ): Promise<boolean>;
  /** Atomically applies an activity once to one interest counter. */
  applyLifeActivityToInterest?(
    interestId: number,
    activityId: number,
    appliedAt?: DbDate,
  ): Promise<boolean>;
  /** Atomically counts one exploration activity once for a place. */
  applyExplorationVisit?(
    placeId: number,
    activityId: number,
    status: WorldPlaceStatus,
    appliedAt?: DbDate,
  ): Promise<WorldPlaceEntity | null>;

  /** Atomically applies a completion to actor state only when its fence is newer. */
  applyLifeActivityState?(
    activity: LifeActivityEntity,
    appliedAt?: DbDate,
  ): Promise<boolean>;

  getWorldPlace(id: number): Promise<WorldPlaceEntity | null>;
  listWorldPlaces(req: ListWorldPlacesRequest): Promise<WorldPlaceEntity[]>;
  upsertWorldPlace(entity: WorldPlaceEntity): Promise<number>;
  deleteWorldPlace(id: number): Promise<boolean>;
  transitionWorldPlace(
    req: WorldPlaceTransitionRequest,
  ): Promise<WorldPlaceEntity | null>;

  getWorldPlaceConnection(
    id: number,
  ): Promise<WorldPlaceConnectionEntity | null>;
  listWorldPlaceConnections(
    req: ListWorldPlaceConnectionsRequest,
  ): Promise<WorldPlaceConnectionEntity[]>;
  upsertWorldPlaceConnection(
    entity: WorldPlaceConnectionEntity,
  ): Promise<number>;
  deleteWorldPlaceConnection(id: number): Promise<boolean>;
  transitionWorldPlaceConnection(
    req: WorldPlaceConnectionTransitionRequest,
  ): Promise<WorldPlaceConnectionEntity | null>;

  getPlaceDiscovery(id: number): Promise<PlaceDiscoveryEntity | null>;
  listPlaceDiscoveries(
    req: ListPlaceDiscoveriesRequest,
  ): Promise<PlaceDiscoveryEntity[]>;
  upsertPlaceDiscovery(entity: PlaceDiscoveryEntity): Promise<number>;
  deletePlaceDiscovery(id: number): Promise<boolean>;

  /** Deletes all life-world records owned by one actor. */
  deleteActorLifeWorldData(actorId: number): Promise<number>;

  getActorInterest(id: number): Promise<ActorInterestEntity | null>;
  listActorInterests(
    req: ListActorInterestsRequest,
  ): Promise<ActorInterestEntity[]>;
  upsertActorInterest(entity: ActorInterestEntity): Promise<number>;

  getWebDiscovery(id: number): Promise<WebDiscoveryEntity | null>;
  listWebDiscoveries(
    req: ListWebDiscoveriesRequest,
  ): Promise<WebDiscoveryEntity[]>;
  upsertWebDiscovery(entity: WebDiscoveryEntity): Promise<number>;

  getShareCandidate(id: number): Promise<ShareCandidateEntity | null>;
  listShareCandidates(
    req: ListShareCandidatesRequest,
  ): Promise<ShareCandidateEntity[]>;
  upsertShareCandidate(entity: ShareCandidateEntity): Promise<number>;
  transitionShareCandidate(
    id: number,
    from: ShareCandidateStatus,
    to: ShareCandidateStatus,
    transitionedAt?: DbDate,
  ): Promise<ShareCandidateEntity | null>;
}

/** Durable inbound-message state. Legacy conversation rows have no Inbox row and are never inferred/replayed. */
export type InboxStatus =
  | "received"
  | "persisted"
  | "deferred_until_wake"
  | "processing"
  | "responded"
  | "intentionally_silent"
  | "failed"
  | "needs_attention";
export type InboxOutcome = "responded" | "intentionally_silent";

export interface InboxEntity {
  schemaVersion: 1;
  inboxId: string;
  actorId: number;
  conversationId: number;
  ingressKey: string;
  correlationId: string;
  payloadHash: string;
  payload: unknown;
  status: InboxStatus;
  outcome?: InboxOutcome;
  attemptCount: number;
  maxAttempts: number;
  availableAt: DbDate;
  claimToken?: string;
  claimOwner?: string;
  leaseUntil?: DbDate;
  lastError?: string;
  needsAttentionAt?: DbDate;
  completedAt?: DbDate;
  createdAt: DbDate;
  updatedAt: DbDate;
}

export interface InboxIngress {
  actorId: number;
  conversationId: number;
  /** A3 supplies a channel-scoped stable natural key; generated callback keys must also be persisted by A3. */
  ingressKey: string;
  correlationId: string;
  payload: unknown;
  deferUntilWake?: boolean;
  maxAttempts?: number;
}
export interface InboxClaim {
  entity: InboxEntity;
  token: string;
}
export interface InboxListRequest {
  actorId: number;
  conversationId?: number;
  status?: InboxStatus;
  limit?: number;
}

export interface InboxDB {
  ingest(
    input: InboxIngress,
    now?: DbDate,
  ): Promise<{ entity: InboxEntity; duplicate: boolean }>;
  claim(
    actorId: number,
    owner: string,
    now?: DbDate,
    leaseMs?: number,
    inboxId?: string,
  ): Promise<InboxClaim | null>;
  renew(
    inboxId: string,
    token: string,
    now?: DbDate,
    leaseMs?: number,
  ): Promise<boolean>;
  complete(
    inboxId: string,
    token: string,
    outcome: InboxOutcome,
    now?: DbDate,
  ): Promise<boolean>;
  fail(
    inboxId: string,
    token: string,
    error: string,
    retryAt: DbDate,
    now?: DbDate,
  ): Promise<"failed" | "needs_attention" | "stale">;
  deferUntilWake(
    inboxId: string,
    token: string,
    now?: DbDate,
  ): Promise<boolean>;
  releaseDeferred(
    actorId: number,
    limit: number,
    now?: DbDate,
  ): Promise<number>;
  recoverExpired(actorId: number, limit: number, now?: DbDate): Promise<number>;
  list(request: InboxListRequest): Promise<InboxEntity[]>;
}

/** Durable outbound responsibility. Bridge acceptance and delivery are deliberately distinct. */
export type OutboxStatus =
  | "pending"
  | "attempting"
  | "accepted_by_bridge"
  | "delivered"
  | "delivery_unknown"
  | "failed_retryable"
  | "needs_attention"
  | "cancelled";
export type OutboxKind = "reply" | "proactive";
export interface OutboxEntity {
  schemaVersion: 1;
  outboxId: string;
  actorId: number;
  conversationId: number;
  realm: "default" | "sandbox";
  connector: string;
  idempotencyKey: string;
  correlationId: string;
  kind: OutboxKind;
  payload: unknown;
  payloadHash: string;
  status: OutboxStatus;
  attemptCount: number;
  maxAttempts: number;
  availableAt: DbDate;
  claimToken?: string;
  claimOwner?: string;
  leaseUntil?: DbDate;
  bridgeMessageId?: string;
  lastErrorCode?: string;
  lastError?: string;
  needsAttentionAt?: DbDate;
  completedAt?: DbDate;
  createdAt: DbDate;
  updatedAt: DbDate;
}
export interface OutboxEnqueue extends Pick<
  OutboxEntity,
  | "actorId"
  | "conversationId"
  | "realm"
  | "connector"
  | "idempotencyKey"
  | "correlationId"
  | "kind"
  | "payload"
> {
  maxAttempts?: number;
}
export interface OutboxClaim {
  entity: OutboxEntity;
  token: string;
}
export interface OutboxDB {
  enqueue(
    input: OutboxEnqueue,
    now?: DbDate,
  ): Promise<{ entity: OutboxEntity; duplicate: boolean }>;
  claim(
    owner: string,
    now?: DbDate,
    leaseMs?: number,
    outboxId?: string,
  ): Promise<OutboxClaim | null>;
  renew(
    outboxId: string,
    token: string,
    now?: DbDate,
    leaseMs?: number,
  ): Promise<boolean>;
  settle(
    outboxId: string,
    token: string,
    result: {
      status:
        | "accepted_by_bridge"
        | "delivered"
        | "delivery_unknown"
        | "failed_retryable"
        | "needs_attention";
      retryAt?: DbDate;
      bridgeMessageId?: string;
      errorCode?: string;
      error?: string;
    },
    now?: DbDate,
  ): Promise<boolean>;
  cancelByConnector(
    actorId: number,
    connector: string,
    reason: string,
    now?: DbDate,
  ): Promise<number>;
  recoverExpired(limit: number, now?: DbDate): Promise<number>;
  list(request: {
    actorId: number;
    conversationId?: number;
    status?: OutboxStatus;
    limit?: number;
  }): Promise<OutboxEntity[]>;
}
