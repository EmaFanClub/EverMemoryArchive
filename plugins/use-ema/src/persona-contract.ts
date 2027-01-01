/** The card source and stable, named registry types form the Penguin boundary. */
import { Interface, type Slot } from "@prismshadow/penguin-core/plugin";
import type * as App from "@prism-shadow/EverMemoryArchive/personas/contract";

export interface EmaPersonaCardContribution extends App.EmaPersonaCardContribution {}
export interface BuiltinPersonaEntry extends App.BuiltinPersonaEntry {}

/** Runtime bundle returned by a persona card contributor's `@Bind` function. */
export interface EmaPersonaCardBundle {
  /** Absolute path to the package's read-only persona directory (`persona.toml`, `script/`, `avatar.png`). */
  personaDir: string;
  /** Optional npm package name for attribution. */
  packageName?: string;
}

/** Code half bound by a persona card contributor on `UseEmaPlugin.personas`. */
export type EmaPersonaCardSource = () => EmaPersonaCardBundle;

export interface EmaPersonaRegistrySlots {
  /** Built-in persona cards contributed by external character card plugin packages. */
  personas: Slot<EmaPersonaCardContribution, EmaPersonaCardSource>;
}

/** Read-only registry of built-in persona cards collected by `UseEmaPlugin`. */
@Interface()
export abstract class EmaPersonaRegistry {
  abstract list(): readonly BuiltinPersonaEntry[];
  abstract get(personaId: string): BuiltinPersonaEntry | undefined;
}
