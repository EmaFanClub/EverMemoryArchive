/**
 * Horizontal World plugin contribution contract for `@penguinharness/use-ema`.
 *
 * External world plugins (such as `@penguinharness/ema-world-qqbot`) contribute
 * metadata to `UseEmaPlugin.worlds`. Only the World child calls `createWorld`
 * with its local `SqliteWorldStore`. A residence also exports its host-side capabilities.
 */

import { Interface, type Opaque, type Slot } from "@prismshadow/penguin-core/plugin";
import type { World } from "@prism-shadow/ema-action";
import type { ActorChannel, ContactTarget } from "@prism-shadow/ema-actor/observation.js";
import type { ActorBinding, Residence as ActorResidence } from "@prism-shadow/ema-penguin/observation.js";
import type { ActorFrame } from "@prism-shadow/ema-memory";
import type { AccessOperation } from "@prism-shadow/ema-world";
import type { EmaAttachment, EmaRouter, EmaWorld } from "@prism-shadow/ema-world/interfaces.js";
import type { EmaGlobalConfig } from "@prism-shadow/ema-penguin/project.js";
import type { EmaTtsSynthesizer } from "@prism-shadow/ema-cognition/senses/index.js";
import type { SqliteWorldStore } from "@prism-shadow/ema-world/worlds/sqlite-store.js";

export type Residence = ActorResidence & {
  /** Only this installed Room contribution speaks this home's local protocol. */
  viewer?: { id: string; from: string };
  readEpisodes?(home: string, binding: ActorBinding, nowMs: number): ActorFrame["recorded"];
};

/** Declarative configuration field rendered dynamically by Studio Step 4 or inspected by CLI. */
export interface EmaWorldConfigField {
  key: string;
  label: string;
  type: "text" | "secret" | "select" | "boolean";
  placeholder?: string;
  required?: boolean;
  options?: string[];
}

/** Data half of a `UseEmaPlugin.worlds` slot contribution (emitted into `ifaces.json`). */
export interface EmaWorldContribution {
  /** World identifier & route segment under `/world/<worldId>` (e.g. `"qqbot"`, `"telegram"`). */
  worldId: string;
  /** Human-readable display name shown in Studio Step 4 and CLI. */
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
  /** Optional declarative config fields for Studio Step 4 dynamic rendering. */
  configFields?: EmaWorldConfigField[];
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

/** Dependencies passed to a contributed world factory at plugin startup. */
export interface EmaWorldFactoryDeps {
  config: EmaGlobalConfig;
  store: Opaque<"SqliteWorldStore", SqliteWorldStore>;
  dbPath: string;
  /** Only the installed home World may send private scene frames to their owner. */
  publishScene?: (id: number, frame: object | null) => Promise<void>;
  /** Optional dynamic getter for server-side TTS synthesis (keeps API keys out of agent sandbox). */
  getTtsSynthesizer?: () => EmaTtsSynthesizer | null;
  /** Hand incoming messages to the host for routing to a companion. */
  dispatchToCompanion?: (
    req: EmaWorldCompanionDispatchRequest,
  ) => Promise<EmaWorldCompanionDispatchResult | null>;
  /** Patch the original pending row only. Never dispatch a second message. */
  enrichPendingMessage?: (
    req: EmaWorldMediaEnrichRequest,
  ) => Promise<{ updatedInPlace: boolean } | null>;
}

/** Exported by the installed module. Never sent across IPC. */
export type EmaWorldFactory = (deps: EmaWorldFactoryDeps) => Opaque<"EmaWorld", EmaWorld>;

type Fields = Record<string, unknown>;
type Router = Pick<EmaRouter, "read">;

/** Only the World knows its settings. The host owns the configuration write and live router. */
export type WorldSettings = {
  read(config: EmaGlobalConfig, agent: Fields): Fields;
  save(
    config: EmaGlobalConfig,
    input: Fields,
    commit: (patch: (section: Fields) => void, agent?: Fields) => void,
    test: boolean,
    router?: Router,
  ): Promise<Fields | void> | void;
  disconnect?(router: Router): Promise<unknown>;
  binding?(config: EmaGlobalConfig): string | undefined;
  setBinding?(world: Fields, target: string | null): void;
};

/** Installed code may decline to mount a World on this host by returning undefined. */
export type WorldSource = (owner: Opaque<"WorldOwnerFetch", (req: Request) => Promise<Response>>) => {
  moduleUrl: string;
  settings?: Opaque<"WorldSettings", WorldSettings>;
  contact?: Opaque<"WorldContact", WorldContact>;
  /** Only links approved for this mounted source, never the surrounding conversation. */
  media?: Opaque<"WorldMedia", (urls: readonly string[],
    run: (action: string, url: string) => Promise<unknown>) => World | undefined>;
  /** Reference to the module export. The host loads code only from the verified entry. */
  residence?: Opaque<"EmaResidence", Residence>;
  dispose?: () => void;
} | undefined;

export type LocalWorld = Readonly<Pick<NonNullable<ReturnType<WorldSource>>, "settings" | "contact" | "media">>;

/** Resolved external world plugin entry collected by `UseEmaPlugin`. */
export interface RegisteredWorldPluginEntry extends EmaWorldContribution {
  contributionId: string;
  /** Host provenance, never read from data or supplied by a request. */
  installation?: string;
  moduleUrl: string;
}

/** The paired-device plugin validates the plan. Only UseEma owns the process. */
export type RoomLaunch = (
  plan: { cwd: string; args: string[]; env: NodeJS.ProcessEnv; residence: string; reality?: string },
  port: number,
) => Promise<void>;
export type BindRoom = (start: Opaque<"RoomLaunch", RoomLaunch>) => () => void;

export interface EmaWorldPluginRegistrySlots {
  rooms: Slot<{}, BindRoom>;
  /** External worlds contributed by horizontal world plugin packages. */
  worlds: Slot<EmaWorldContribution, WorldSource>;
}

/** Read-only registry of horizontal world plugins collected by `UseEmaPlugin`. */
@Interface()
export abstract class EmaWorldPluginRegistry {
  abstract list(): readonly EmaWorldContribution[];
  abstract get(worldId: string): EmaWorldContribution | undefined;
}

/** Optional live correspondence. Only installed code resolves a paired peer or its reply window. */
export type WorldContact = {
  screen?(target: { actor: string; channel: string; account: string; people: readonly string[]; since: number },
    read: (uri: string) => Promise<unknown>): Promise<{ side: "self" | "peer"; at: number; text: string }[] | undefined>;
  delivery?(actor: string, readGrant: () => unknown, config: () => unknown,
    request: (path: string, init: RequestInit) => Promise<unknown>,
    prepare: (target: Pick<ContactTarget, "world" | "channel">) =>
      (confirmed: boolean, at: number, receipt: string, text: string) => void,
  ): ActorChannel | null;
  recipient(config: EmaGlobalConfig, channel: string): string | undefined;
  route(world: string, channel: string, persona: string, config?: EmaGlobalConfig):
    (import("@prism-shadow/ema-world/contact.js").SharedRoute & { device?: { account: string; pin: string } }) | undefined;
  passive?(router: Router, channel: string, actor: string, account?: string): Promise<"unknown" | "open" | "closed">;
};
