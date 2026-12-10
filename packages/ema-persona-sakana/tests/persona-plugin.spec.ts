import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import plugin, {
  EmaPersonaSakanaPlugin,
  PACKAGE_NAME,
  PERSONA_ID,
  resolveSakanaPersonaDir,
} from "../src/index.js";

describe("@penguinharness/ema-persona-sakana plugin", () => {
  it("exports valid plugin metadata, persona directory, persona.toml, and avatar asset", () => {
    expect(PACKAGE_NAME).toBe("@penguinharness/ema-persona-sakana");
    expect(PERSONA_ID).toBe("sakana-kawaii");
    expect(plugin.modules).toContain(EmaPersonaSakanaPlugin);

    const personaDir = resolveSakanaPersonaDir();
    expect(fs.existsSync(personaDir)).toBe(true);
    expect(fs.existsSync(path.join(personaDir, "persona.toml"))).toBe(true);
    expect(fs.existsSync(path.resolve(personaDir, "../avatar.png"))).toBe(true);

    const instance = new EmaPersonaSakanaPlugin();
    const contributed = instance.persona();
    expect(contributed.packageName).toBe(PACKAGE_NAME);
    expect(contributed.personaDir).toBe(personaDir);
  });
});
