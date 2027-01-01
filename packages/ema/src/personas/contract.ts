/** Metadata for a read-only persona card supplied by an installation. */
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

/** Resolved built-in persona card available for import. */
export interface BuiltinPersonaEntry extends EmaPersonaCardContribution {
  contributionId: string;
  personaDir: string;
}
