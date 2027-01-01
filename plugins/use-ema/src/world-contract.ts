/** The named interfaces and opaque markers belong to the published Penguin slots. */
import { Interface, type Opaque, type Slot } from "@prismshadow/penguin-core/plugin";
import type * as App from "@prism-shadow/EverMemoryArchive/world/world-main";
import type * as Actor from "@prism-shadow/ema-actor/host.js";
import type * as World from "@prism-shadow/ema-world/world-ipc.js";
import type { RoomLaunch as Launch } from "@prism-shadow/ema-world/children.js";
import type { WorldSettings as Settings } from "@prism-shadow/ema-penguin/project.js";
import type { Residence } from "@prism-shadow/ema-actor/clock.js";

export type { Residence };
export type {
  EmaWorldCompanionDispatchRequest, EmaWorldCompanionDispatchResult, EmaWorldMediaEnrichRequest,
  RegisteredWorldPluginEntry,
} from "@prism-shadow/ema-world/world-ipc.js";
export type { LocalWorld } from "@prism-shadow/ema-actor/host.js";

// Keep the declaring package (and thus each existing ifaces.json identity).
export interface RoomLaunch extends Launch {}
export interface WorldSettings extends Settings {}
export interface WorldContact extends Actor.WorldContact {}
interface WorldMedia extends NonNullable<Actor.LocalWorld["media"]> {}
export interface EmaWorldConfigField extends World.EmaWorldConfigField {}
export interface EmaWorldContribution extends World.EmaWorldContribution<EmaWorldConfigField> {}

export interface EmaWorldFactoryDeps extends App.EmaWorldFactoryDeps {
  store: Opaque<"SqliteWorldStore", App.EmaWorldFactoryDeps["store"]>;
}
export type EmaWorldFactory = (deps: EmaWorldFactoryDeps) => Opaque<"EmaWorld", ReturnType<App.EmaWorldFactory>>;

/** Installed code may decline to mount a World on this host by returning undefined. */
export type WorldSource = (owner: Opaque<"WorldOwnerFetch", (req: Request) => Promise<Response>>) => {
  moduleUrl: string;
  settings?: Opaque<"WorldSettings", WorldSettings>;
  contact?: Opaque<"WorldContact", WorldContact>;
  media?: Opaque<"WorldMedia", WorldMedia>;
  /** Only the verified installed module may provide the implementation. */
  residence?: Opaque<"EmaResidence", Residence>;
  dispose?: () => void;
} | undefined;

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
