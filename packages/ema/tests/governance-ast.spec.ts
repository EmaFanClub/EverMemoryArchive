import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  checkPackageBoundaries,
  extractModuleReferencesFromSource,
} from "../../../scripts/check-governance.mjs";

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
        import.meta.resolve("@penguinharness/ema-world-qqbot");
      }
      import { createRequire as cr } from "node:module";
      const req = cr(import.meta.url);
      req("@penguinharness/use-ema");
      cr(import.meta.url)("@penguinharness/ema-world-bilibili");
      cr(import.meta.url).resolve("@prism-shadow/EverMemoryArchive/prompts");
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
        {
          kind: "dynamic",
          specifier: "@penguinharness/ema-world-qqbot",
          expressionText: '"@penguinharness/ema-world-qqbot"',
        },
        { kind: "static", specifier: "node:module" },
        {
          kind: "dynamic",
          specifier: "@penguinharness/use-ema",
          expressionText: '"@penguinharness/use-ema"',
        },
        {
          kind: "dynamic",
          specifier: "@penguinharness/ema-world-bilibili",
          expressionText: '"@penguinharness/ema-world-bilibili"',
        },
        {
          kind: "dynamic",
          specifier: "@prism-shadow/EverMemoryArchive/prompts",
          expressionText: '"@prism-shadow/EverMemoryArchive/prompts"',
        },
      ]),
    );
    // Ensure plain string literal route prefix is NOT misclassified as a module import
    expect(refs.filter((r) => r.specifier === "/api/plugins/@penguinharness/use-ema")).toHaveLength(
      0,
    );
  });

  it("checks World imports against real package exports and built declarations", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ema-gov-s4-"));
    try {
      fs.mkdirSync(path.join(tmp, "packages/ema/src"), { recursive: true });
      fs.mkdirSync(path.join(tmp, "packages/ema-world"), { recursive: true });
      fs.mkdirSync(path.join(tmp, "plugins/ema-world-demo/src"), { recursive: true });
      fs.writeFileSync(
        path.join(tmp, "packages/ema/package.json"),
        JSON.stringify({ name: "@prism-shadow/EverMemoryArchive" }),
      );
      fs.writeFileSync(
        path.join(tmp, "packages/ema-world/package.json"),
        JSON.stringify({ name: "@prism-shadow/ema-world", private: true, exports: { ".": "./dist/index.js" } }),
      );
      fs.writeFileSync(
        path.join(tmp, "plugins/ema-world-demo/package.json"),
        JSON.stringify({ name: "@penguinharness/ema-world-demo", devDependencies: { "@prism-shadow/ema-world": "workspace:*" } }),
      );
      fs.writeFileSync(
        path.join(tmp, "plugins/ema-world-demo/src/bad.ts"),
        `
          import { x } from "@prism-shadow/EverMemoryArchive/prompts";
          import { World } from "@prism-shadow/ema-world";
          import { hidden } from "@prism-shadow/ema-world/dist/private.js";
          import { loadEmaAgentConfig } from "../../../packages/ema/src/index.js";
          export async function load(name: string) { return import(name); }
        `,
      );
      const errors: string[] = [];
      checkPackageBoundaries(
        ["plugins/ema-world-demo/package.json", "plugins/ema-world-demo/src/bad.ts"],
        { allowedLegacyCoreWorlds: [] },
        errors,
        tmp,
      );
      expect(errors.some((e) => e.includes("/prompts"))).toBe(true);
      expect(errors.some((e) => e.includes("escapes into packages/ema"))).toBe(true);
      expect(errors.some((e) => e.includes("non-literal dynamic import"))).toBe(true);
      expect(errors.some((e) => e.includes("Missing packages/ema-world/dist/index.d.ts"))).toBe(true);
      expect(errors.some((e) => e.includes("@prism-shadow/ema-world/dist/private.js"))).toBe(true);
      expect(errors.some((e) => e.includes('"@prism-shadow/ema-world"'))).toBe(false);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
