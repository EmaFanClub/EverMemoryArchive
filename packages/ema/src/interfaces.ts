/**
 * @prism-shadow/ema - Core Interface Contracts
 *
 * Defines the foundational primitives for EverMemoryArchive (EMA) runtime:
 * Worlds, Actors, Context, Routers, and Transactional Input.
 *
 * Conforms to RFC-0001 (Ema Worlds and Actors).
 */

export type Id = string;

/**
 * Handle returned by resources and lifecycle attachments that can be disposed.
 */
export interface Disposable {
  dispose(): void;
}

import { Interface } from "@prismshadow/penguin-core/plugin";

export type IfaceHandle<T = unknown> = ReturnType<typeof Interface<T>>;
export { Interface };

/**
 * Actor identity representing an EMA companion agent within a session/world.
 */
export interface EmaActor {
  /** Unique actor identifier within EMA */
  readonly id: Id;
  /** Companion display name */
  readonly name: string;
  /** Bound Penguin session ID */
  readonly session: string;
  /** Bound Penguin Agent ID */
  readonly agentId: string;
}

/**
 * Metadata for a sender of an input event.
 */
export interface EmaSender {
  /** External or platform-specific sender ID */
  readonly id: string;
  /** Sender display name / nickname */
  readonly name: string;
  /** Whether the sender is the primary companion owner */
  readonly isOwner?: boolean;
}

/**
 * Structured media attachment carried by an `EmaInput` or outbound reply.
 */
export interface EmaAttachment {
  readonly kind: "image" | "audio" | "video" | "file" | "sticker";
  readonly url?: string;
  readonly mimeType?: string;
  readonly fileName?: string;
  readonly size?: number;
  readonly width?: number;
  readonly height?: number;
  /** Audio/video duration in milliseconds (when decoded/known). */
  readonly durationMs?: number;
  /** Optional untrusted speech-to-text transcript for inbound audio/voice attachments. */
  readonly transcript?: string;
  /** Local scratchpad path for the original media file (when materialized on disk). */
  readonly localPath?: string;
  /** Optional raw Base64 payload for direct upload (e.g. QQ Bot `file_data`, <= 5 MiB). */
  readonly fileDataBase64?: string;
  /** SHA-256 content hash used for deduplication in the media scratchpad. */
  readonly sha256?: string;
  readonly platformRef?: string;
}

/**
 * Normalized input event arriving from a part within an EmaWorld.
 */
export interface EmaInput {
  /** Unique message/event ID within the world */
  readonly id: Id;
  /** World identifier, e.g. "qqbot", "telegram", "channel" */
  readonly world: string;
  /** Specific part identifier within the world, e.g. "group:openid", "c2c:openid" */
  readonly partId: string;
  /** Sender metadata */
  readonly sender: EmaSender;
  /** Inbound text content */
  readonly content: string;
  /** Millisecond timestamp */
  readonly timestamp: number;
  /** Optional referenced/quoted message ID */
  readonly replyTo?: Id;
  /** Optional structured media attachments */
  readonly attachments?: ReadonlyArray<EmaAttachment>;
  /** Optional raw platform metadata */
  readonly metadata?: Record<string, unknown>;
}

/**
 * Context passed to route handlers when reading world resources.
 */
export interface EmaRouteContext {
  readonly path: string;
  readonly params: Record<string, string>;
  readonly query: URLSearchParams;
  readonly body?: unknown;
  /** Raw UTF-8 request body string (preserved before JSON parsing). */
  readonly rawBody?: string;
  /** Exact raw request body bytes (preserved untouched for cryptographic webhook verification). */
  readonly rawBodyBytes?: Uint8Array;
  readonly method?: string;
  readonly headers?: Headers;
  readonly req?: Request;
  readonly raw?: unknown;
}

export type EmaRouteHandler = (ctx: EmaRouteContext) => Promise<unknown> | unknown;

export interface EmaRouteEntry {
  readonly prefix: string;
  readonly worldName?: string;
  readonly description?: string;
}

/**
 * Unified resource router where worlds mount services and actors read state.
 */
export interface EmaRouter {
  /**
   * Mounts a route handler under the specified path prefix (e.g. `/world/telegram`).
   */
  serve(pathPrefix: string, handler: EmaRouteHandler, description?: string): Disposable;

  /**
   * Reads a resource from the router by URI path.
   */
  read<T = unknown>(uri: string, init?: RequestInit): Promise<T>;

  /**
   * Lists all mounted route prefixes.
   */
  listRoutes(): ReadonlyArray<EmaRouteEntry>;
}

/**
 * Input batcher for coalescing rapid incoming inputs into atomic transactions.
 */
export interface EmaInputBatcher {
  /**
   * Pushes a normalized input into the queue.
   */
  push(input: EmaInput): void;

  /**
   * Subscribes to batched/transactional input emissions.
   */
  onBatch(listener: (batch: ReadonlyArray<EmaInput>) => void | Promise<void>): Disposable;
}

/**
 * Representation of a specific part within an EmaWorld.
 */
export interface EmaWorldPart {
  readonly id: Id;
  readonly type: "channel" | "group" | "dm" | "room" | "thread" | string;
  readonly name: string;
  readonly topic?: string;
  readonly memberCount?: number;
}

/**
 * Registry of active worlds in the EMA runtime.
 */
export interface EmaWorldRegistry {
  register(name: string, world: EmaWorld): Disposable;
  get(name: string): EmaWorld | undefined;
  list(): ReadonlyArray<{ name: string; world: EmaWorld }>;
}

/**
 * Runtime execution context provided to an EmaWorld on startup.
 */
export interface EmaCtx {
  /** Instance-local SDK registry. Discovery is not an access grant. */
  readonly actions?: import("./world-actions.js").WorldActionRegistry;
  /** Per-instance capability port, absent in legacy/minimal hosts. No owner methods. */
  readonly access?: import("./world-access.js").WorldAccessPort;
  /** Unified resource router */
  readonly router: EmaRouter;
  /** Input batcher queue */
  readonly inputBatcher: EmaInputBatcher;
  /** World registry */
  readonly registry: EmaWorldRegistry;
}

/**
 * Base abstract class for EverMemoryArchive Worlds.
 *
 * Declared with Penguin's @Interface() decorator.
 * Represents an external realm (Telegram, QQ, Penguin Channel, etc.)
 * with lifecycle control and actor interaction capabilities.
 */
@Interface()
export abstract class EmaWorld {
  /** Optional, synchronous setup facts. No network probe, raw diagnostics or user data.
   * defaultBinding describes the active route; it is not permission to change it. */
  setupStatus?(): {
    configured: boolean;
    connection: "ready" | "waiting" | "disabled" | "unknown";
    defaultBinding?: { personaId: string | null; hasOverrides: boolean };
  };

  /** Opt into a local default-route update. No reconnect, post or per-contact changes. */
  setDefaultPersona?(id: string | null): void;

  /**
   * Starts the world lifecycle: initializes network listeners,
   * mounts resource routes on ctx.router, and connects input ingestion.
   */
  abstract start(ctx: EmaCtx): Disposable;

  /**
   * Interacts with a specific part of the world on behalf of an EMA Actor.
   */
  abstract interact(ctx: EmaCtx, actor: EmaActor, id: Id, ...args: unknown[]): Disposable;
}
