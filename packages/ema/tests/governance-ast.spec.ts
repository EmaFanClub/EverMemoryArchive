import { describe, expect, it } from "vitest";
import { extractModuleReferencesFromSource } from "../../../scripts/check-governance.mjs";

describe("Governance AST module reference extractor (G-5)", () => {
  it("extracts static, multiline re-export, type import, dynamic import, const alias, and createRequire", () => {
    const code = `
      // Comment mentioning from "@prism-shadow/EverMemoryArchive" should be ignored
      const route = "/api/plugins/@penguinharness/use-ema";
      import {
        foo,
      } from "@prism-shadow/EverMemoryArchive";
      export * from "@prism-shadow/EverMemoryArchive";
      type T = import("@prism-shadow/EverMemoryArchive").EmaWorld;
      const dynPkg = "@penguinharness/ema-world-web";
      async function load(x: string) {
        await import(dynPkg);
        await import(x);
        await import("@prism-shadow/EverMemoryArchive" as string);
      }
      import { createRequire } from "node:module";
      const req = createRequire(import.meta.url);
      req("@penguinharness/use-ema");
    `;

    const refs = extractModuleReferencesFromSource("sample.ts", code);
    expect(refs).toEqual(
      expect.arrayContaining([
        { kind: "static", specifier: "@prism-shadow/EverMemoryArchive" },
        { kind: "type", specifier: "@prism-shadow/EverMemoryArchive" },
        { kind: "dynamic", specifier: "@penguinharness/ema-world-web", expressionText: "dynPkg" },
        { kind: "dynamic", specifier: null, expressionText: "x" },
        {
          kind: "dynamic",
          specifier: "@prism-shadow/EverMemoryArchive",
          expressionText: '"@prism-shadow/EverMemoryArchive" as string',
        },
        { kind: "static", specifier: "node:module" },
        {
          kind: "dynamic",
          specifier: "@penguinharness/use-ema",
          expressionText: '"@penguinharness/use-ema"',
        },
      ]),
    );
    // Ensure plain string literal route prefix is NOT misclassified as a module import
    expect(refs.filter((r) => r.specifier === "/api/plugins/@penguinharness/use-ema")).toHaveLength(
      0,
    );
  });
});
