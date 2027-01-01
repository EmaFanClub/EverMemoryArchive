import type { AccessFrame, AccessOperation, WorldAccess } from "./world-access.js";
import type { ContextNotice, EmaAttachment, EmaInput, EmaRouteEntry, EmaWorld } from "./interfaces.js";
import type { ActionReceipt } from "./world-actions.js";

/** Public World metadata. Connection details belong to the contributing plugin. */
export interface EmaWorldContribution {
  /** World identifier & route segment under `/world/<worldId>` (e.g. `"qqbot"`, `"telegram"`). */
  worldId: string;
  displayName: string;
  /** Short description of the platform connector. */
  description?: string;
  /** Optional npm package name contributing this world. */
  packageName?: string;
  /** Inter-world operations. Declaring an operation never grants it. */
  operations?: AccessOperation[];
  /** Optional capability flags for UI & routing. */
  capabilities?: {
    c2c?: boolean;
    groupMention?: boolean;
    media?: boolean;
    voice?: boolean;
    recall?: boolean;
    webhook?: boolean;
    websocket?: boolean;
  };
}

/** Installed by the host. The child imports the factory at this exact URL. */
export interface RegisteredWorldPluginEntry extends EmaWorldContribution {
  /** Private boot data for this entry's factory only, never public metadata. */
  options?: Record<string, unknown>;
  /** Host provenance, never read from data or supplied by a request. */
  installation?: string;
  moduleUrl: string;
}

/** Inbound message handed by a horizontal world plugin to EMA's hosted companion responder. */
export interface EmaWorldCompanionDispatchRequest {
  worldId: string;
  channelId: string;
  senderName: string;
  content: string;
  senderId?: string;
  messageId?: string;
  timestamp?: number;
  attachments?: ReadonlyArray<EmaAttachment>;
  metadata?: Record<string, unknown>;
  preferredPersonaId?: string;
}

/** Dispatch selects the recipient; it neither authorizes a send nor confirms delivery. */
export interface EmaWorldCompanionDispatchResult {
  personaId: string;
  /** Legacy field, empty in managed mode. QQ sends only explicit message.post actions. */
  replyText: string;
  /** The host handles the conversation, not evidence of queueing or actor execution. */
  handledByAgent?: boolean;
  sessionId?: string;
  toolCallsCount?: number;
}

/** A late attachment identifies an existing message, not a new speaker or turn. */
export interface EmaWorldMediaEnrichRequest {
  worldId: string;
  channelId: string;
  messageId: string;
  attachment: EmaAttachment;
}

export type SetupFacts = ReturnType<NonNullable<EmaWorld["setupStatus"]>>;
export type InstalledWorld = {
  setup: boolean; binding: boolean; enrich: boolean; upgrade: boolean; actions: boolean;
};
export type WorldOwner = "actor" | { world: string };
export type WorldBoot = {
  dataRoot: string;
  configPath: string;
  channels?: string[];
  entries: readonly RegisteredWorldPluginEntry[];
  /** A single verified installation selected by the host, never by contribution data. */
  residence?: string;
  hostRoutes: readonly EmaRouteEntry[];
};
export type WireRequest = {
  id: number; method: string; url: string; headers: [string,string][]; body?: Uint8Array;
  /** Bound by the trusted host for an admin or actor operation, never by a URL. */
  owner?: WorldOwner;
};
export type WireResponse = {
  status: number; statusText: string; headers: [string,string][]; stream: boolean;
};

export interface WorldCalls {
  boot(options: WorldBoot): Map<string, InstalledWorld>;
  releaseActor(persona: string, instance: string): void;
  request(input: WireRequest): WireResponse;
  pull(id: number): Uint8Array | undefined;
  cancel(id: number): void;
  scene(id: number, command: object): { frame?: object; value?: unknown };
  act(id: string, actor: string, action?: string): ActionReceipt | { actions: readonly string[] } | undefined;
  inspect(id: string): SetupFacts | undefined;
  bind(id: string, personaId: string | null): void;
  enrich(id: string, batch: readonly EmaInput[]): { batch: EmaInput[]; links: [object, number][] };
  reality(installation: string, fields?: readonly string[]): AccessFrame;
  leaveRoom(): void;
  listAccess: WorldAccess["list"];
  decide: WorldAccess["decide"];
}

export interface HostCalls {
  physical(world: string, id: number, frame: object | null): void;
  dispatch(input: EmaWorldCompanionDispatchRequest): EmaWorldCompanionDispatchResult | null;
  media(input: EmaWorldMediaEnrichRequest): { updatedInPlace: boolean } | null;
  observe(id: string, ref: number, notice: ContextNotice): boolean;
  drop(ref: number, superseded: boolean): void;
  available(id: string, channel: string): boolean;
  prepare(id: string, channel: string, passive: boolean, via?: "phone" | "computer"): number;
  valid(ref: number): boolean;
  finish(ref: number, posted: boolean): void;
}
