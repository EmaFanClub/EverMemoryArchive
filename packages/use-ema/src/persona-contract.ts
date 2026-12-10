/**
 * Persona card contribution contract for `@local/ema-beta`.
 *
 * Companion character card plugins (such as `@penguinharness/ema-persona-aoi-rei` and
 * `@penguinharness/ema-persona-sakana`) contribute entries to the `EmaBetaPlugin.personas`
 * slot and bind a resolver returning the package's bundled `persona/` directory.
 */

import { Interface, type Slot } from "@prismshadow/penguin-core/kernel";

/** Data half of a `EmaBetaPlugin.personas` slot contribution (emitted into `ifaces.json`). */
export interface EmaPersonaCardContribution {
  /** Persona directory and API identifier (e.g. `"aoi_rei"`, `"sakana-kawaii"`). */
  personaId: string;
  /** Short canonical character name (e.g. `"苍星怜"`, `"大肥鱼"`). */
  name: string;
  /** Display name shown in the Studio companion selector. */
  displayName: string;
  /** Optional short description for the character card. */
  description?: string;
  /** Optional npm package name contributing this persona card. */
  packageName?: string;
}

/** Runtime bundle returned by a persona card contributor's `@Bind` function. */
export interface EmaPersonaCardBundle {
  /** Absolute path to the package's read-only persona directory (`persona.toml`, `script/`, `avatar.png`). */
  personaDir: string;
  /** Optional npm package name for attribution. */
  packageName?: string;
}

/** Code half bound by a persona card contributor on `EmaBetaPlugin.personas`. */
export type EmaPersonaCardSource = () => EmaPersonaCardBundle;

/** Resolved built-in persona card registered with `UseEmaPlugin`. */
export interface BuiltinPersonaEntry extends EmaPersonaCardContribution {
  contributionId: string;
  personaDir: string;
}

export interface EmaBetaPersonaRegistrySlots {
  /** Built-in persona cards contributed by external character card plugin packages. */
  personas: Slot<EmaPersonaCardContribution, EmaPersonaCardSource>;
}

/** Read-only registry of built-in persona cards collected by `UseEmaPlugin`. */
@Interface()
export abstract class EmaBetaPersonaRegistry {
  abstract list(): readonly BuiltinPersonaEntry[];
  abstract get(personaId: string): BuiltinPersonaEntry | undefined;
}
