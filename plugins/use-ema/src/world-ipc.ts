import type { AccessFrame, WorldAccess } from "@prism-shadow/ema-world";
import type { ContextNotice, EmaInput, EmaWorld } from "@prism-shadow/ema-world/interfaces.js";
import type { SimpleEmaRouter } from "@prism-shadow/ema-world/router.js";
import type { ActionReceipt } from "@prism-shadow/ema-world/scene";
import type {
  EmaWorldCompanionDispatchRequest, EmaWorldCompanionDispatchResult,
  EmaWorldMediaEnrichRequest, RegisteredWorldPluginEntry,
} from "./world-contract.js";

export type SetupFacts = ReturnType<NonNullable<EmaWorld["setupStatus"]>>;
export type InstalledWorld = {
  setup: boolean; binding: boolean; enrich: boolean; upgrade: boolean; actions: boolean;
};
export type WorldOwner = "actor" | { world: string };
export type WorldBoot = {
  dataRoot: string;
  configPath: string;
  entries: RegisteredWorldPluginEntry[];
  /** A single verified installation selected by the host, never by contribution data. */
  residence?: string;
  hostRoutes: ReturnType<SimpleEmaRouter["listRoutes"]>;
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
