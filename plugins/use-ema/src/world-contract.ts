/** The named interfaces and opaque markers belong to the published Penguin slots. */
import { Interface, type Opaque, type Slot } from "@prismshadow/penguin-core/plugin";
import type * as App from "@prism-shadow/EverMemoryArchive/world/contract";

export type {
  Residence, EmaWorldCompanionDispatchRequest, EmaWorldCompanionDispatchResult, EmaWorldMediaEnrichRequest,
  LocalWorld, RegisteredWorldPluginEntry,
} from "@prism-shadow/EverMemoryArchive/world/contract";

// Keep the declaring package (and thus each existing ifaces.json identity).
export interface RoomLaunch extends App.RoomLaunch {}
export interface WorldSettings extends App.WorldSettings {}
export interface WorldContact extends App.WorldContact {}
interface WorldMedia extends NonNullable<App.LocalWorld["media"]> {}
export interface EmaWorldConfigField extends App.EmaWorldConfigField {}
export interface EmaWorldContribution extends App.EmaWorldContribution<EmaWorldConfigField> {}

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
  residence?: Opaque<"EmaResidence", App.Residence>;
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
