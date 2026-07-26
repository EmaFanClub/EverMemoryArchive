import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import * as publicController from "../index.js";
import { EmaController } from "../controller.js";
import * as historicalG2Adapter from "../g2_production_controller.js";

const controllerDirectory = fileURLToPath(new URL("..", import.meta.url));
const source = (name: string) =>
  readFileSync(new URL(`../${name}`, import.meta.url), "utf8");

describe("RB2 default composition containment", () => {
  it("enumerates the default controller surface without production G2", () => {
    const controller = new EmaController({} as never);

    expect(Object.keys(controller).sort()).toEqual([
      "actor",
      "channel",
      "chat",
      "life",
      "runtime",
      "schedule",
      "settings",
      "setup",
      "tokenUsage",
    ]);
    expect("g2Production" in controller).toBe(false);
    expect("G2ProductionController" in publicController).toBe(false);
  });

  it("keeps server and controller composition roots free of production provider and authority wiring", () => {
    const roots = [
      source("controller.ts"),
      source("index.ts"),
      readFileSync(new URL("../../server.ts", import.meta.url), "utf8"),
    ].join("\n");

    expect(roots).not.toMatch(
      /G2Production|g2Production|MongoLifeActivityFactAuthority|activity-fact-authority|g2-production/,
    );
  });

  it("keeps the historical adapter private and migration apply outside ordinary controllers", () => {
    const historicalAdapter = readFileSync(
      `${controllerDirectory}/g2_production_controller.ts`,
      "utf8",
    );

    expect(Object.keys(historicalG2Adapter)).toEqual([]);
    expect(historicalAdapter).not.toMatch(/export\s+(?:default\s+)?class/);
    expect(historicalAdapter).not.toMatch(/\b(?:async\s+)?migrate\s*\(/);
    expect(historicalAdapter).not.toMatch(/\.migrate\s*\(/);
  });
});
