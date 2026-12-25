import type {
  AccessFrame, ContextNotice, EmaInput, EmaWorld, SharedWorldHub, SimpleEmaRouter, WorldAccess,
} from "@prism-shadow/EverMemoryArchive";
import type {
  EmaWorldCompanionDispatchRequest, EmaWorldCompanionDispatchResult,
  EmaWorldMediaEnrichRequest, RegisteredWorldPluginEntry,
} from "./world-contract.js";

export type StudioTurn = {
  personaId: string; personaName: string; userText: string; companionText: string; timestamp: number;
};
export type SetupFacts = ReturnType<NonNullable<EmaWorld["setupStatus"]>>;
export type RouteList = ReturnType<SharedWorldHub["listFormattedRoutes"]>;
export type WorldBoot = {
  dataRoot: string;
  configPath: string;
  entries: RegisteredWorldPluginEntry[];
  hostRoutes: ReturnType<SimpleEmaRouter["listRoutes"]>;
};
export type WireRequest = {
  id: number; method: string; url: string; headers: [string,string][]; body?: Uint8Array;
  /** Bound by an installed admin route, never taken from the URL. */
  owner?: string;
};
export type WireResponse = {
  status: number; statusText: string; headers: [string,string][]; stream: boolean;
};

export interface WorldCalls {
  boot(options: WorldBoot): {
    routes: RouteList;
    adapters: { id: string; setup: boolean; binding: boolean; enrich: boolean; upgrade: boolean }[];
  };
  request(input: WireRequest): WireResponse;
  pull(id: number): Uint8Array | undefined;
  cancel(id: number): void;
  inspect(id: string): SetupFacts | undefined;
  bind(id: string, personaId: string | null): void;
  studio(turn: StudioTurn): void;
  enrich(id: string, batch: readonly EmaInput[]): { batch: EmaInput[]; links: [object, number][] };
  reality(installation: string, fields?: readonly string[]): AccessFrame;
  leaveRoom(): void;
  listAccess: WorldAccess["list"];
  decide: WorldAccess["decide"];
}

export interface HostCalls {
  dispatch(input: EmaWorldCompanionDispatchRequest): EmaWorldCompanionDispatchResult | null;
  media(input: EmaWorldMediaEnrichRequest): { updatedInPlace: boolean } | null;
  observe(id: string, ref: number, notice: ContextNotice): void;
  drop(ref: number, superseded: boolean): void;
  available(id: string, channel: string): boolean;
  prepare(id: string, channel: string, passive: boolean, via?: "phone" | "computer"): number;
  valid(ref: number): boolean;
  finish(ref: number, posted: boolean): void;
}
