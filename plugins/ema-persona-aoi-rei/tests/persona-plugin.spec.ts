import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import plugin, {
  EmaPersonaAoiReiPlugin,
  PACKAGE_NAME,
  PERSONA_ID,
  resolveAoiReiPersonaDir,
} from "../src/index.js";

describe("@penguinharness/ema-persona-aoi-rei plugin", () => {
  it("exports valid plugin metadata, persona directory, persona.toml, and avatar asset", () => {
    expect(PACKAGE_NAME).toBe("@penguinharness/ema-persona-aoi-rei");
    expect(PERSONA_ID).toBe("aoi_rei");
    expect(plugin.modules).toContain(EmaPersonaAoiReiPlugin);

    const personaDir = resolveAoiReiPersonaDir();
    expect(fs.existsSync(personaDir)).toBe(true);
    expect(fs.existsSync(path.join(personaDir, "persona.toml"))).toBe(true);
    expect(fs.existsSync(path.resolve(personaDir, "../avatar.png"))).toBe(true);

    const instance = new EmaPersonaAoiReiPlugin();
    const contributed = instance.persona();
    expect(contributed.packageName).toBe(PACKAGE_NAME);
    expect(contributed.personaDir).toBe(personaDir);
  });
});
