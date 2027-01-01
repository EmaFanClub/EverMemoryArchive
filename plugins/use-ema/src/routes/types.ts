import type { SessionHost } from "@prism-shadow/ema-actor/connection.js";
import type { Actors, LocalWorld } from "@prism-shadow/ema-actor/host.js";
import type { EmaTtsSynthesizer } from "@prism-shadow/ema-cognition/senses/index.js";
import type { EmaGlobalConfig, EmaPaths } from "@prism-shadow/ema-penguin/project.js";
import type { StudioScope } from "@prism-shadow/ema-penguin/studio-store.js";
import type { BuiltinPersonaEntry } from "@prism-shadow/ema-persona/card.js";
import type { WorldClient } from "@prism-shadow/ema-world/world-client.js";
import type { EmaWorldContribution } from "@prism-shadow/ema-world/world-ipc.js";
import type { StudioPin } from "@prism-shadow/ema-transcript/studio.js";

export type WorkbenchHost = Partial<SessionHost>;
export interface UseEmaRuntimeOptions extends EmaPaths {
  actors?: Actors;
  builtinPersonas?: readonly BuiltinPersonaEntry[];
  worldPlugins?: readonly EmaWorldContribution[];
  worldClient?: WorldClient<LocalWorld>;
}

export interface WorkbenchRequest {
  method: string;
  path: string;
  query?: Record<string, string>;
  headers?: Record<string, string>;
  body?: unknown;
}

export interface WorkbenchResponse {
  status?: number;
  headers?: Record<string, string>;
  body?: unknown;
}

export interface OperationContext extends WorkbenchRequest,
  Pick<UseEmaRuntimeOptions, "dataRoot" | "actors" | "builtinPersonas" | "worldClient" | "worldPlugins"> {
  params: Record<string, string>;
  query: Record<string, string>;
  body: Record<string, unknown>;
  globalCfg: EmaGlobalConfig;
  host?: WorkbenchHost;
  studio?: StudioScope;
  studioEdit?: Readonly<{ requestId: string; sessionId?: string; proposal?: StudioPin; fingerprint: string }>;
  onMotion?: (motion: object) => void;
  getTtsSynthesizer?: () => EmaTtsSynthesizer | null;
}

export type Operation = (ctx: OperationContext) => WorkbenchResponse | Promise<WorkbenchResponse>;
export type Route = {
  access?: "admin" | "scope" | "project" | "world";
  edit?: boolean;
  motion?: boolean;
  maxBytes?: number;
} & ({ studioOnly?: false; handle: Operation } |
     { studioOnly: true; handle: Operation | ((ctx: OperationContext) => Promise<Response>) });
export type Routes = Record<`${"GET" | "POST" | "PUT" | "PATCH" | "DELETE"} /${string}`, Operation | Route>;
