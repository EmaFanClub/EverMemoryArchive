import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  checkPackageBoundaries,
  extractModuleReferencesFromSource,
} from "../../../scripts/check-governance.mjs";
import { loadEmaAgentConfig } from "#penguin/sandbox.js";
import { evaluateToolFirewallDecision } from "./e2e/worlds.js";
import { SqliteWorldStore } from "#world/worlds/sqlite-store.js";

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

  it("catches world-plugin /prompts imports, relative package escapes, non-literal dynamic imports, and missing world-sdk.d.ts", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ema-gov-s4-"));
    try {
      fs.mkdirSync(path.join(tmp, "packages/ema/src"), { recursive: true });
      fs.mkdirSync(path.join(tmp, "plugins/ema-world-demo/src"), { recursive: true });
      fs.writeFileSync(
        path.join(tmp, "packages/ema/package.json"),
        JSON.stringify({ name: "@prism-shadow/EverMemoryArchive" }),
      );
      fs.writeFileSync(
        path.join(tmp, "plugins/ema-world-demo/src/bad.ts"),
        `
          import { x } from "@prism-shadow/EverMemoryArchive/prompts";
          import { loadEmaAgentConfig } from "../../../packages/ema/src/index.js";
          export async function load(name: string) { return import(name); }
        `,
      );
      const errors: string[] = [];
      checkPackageBoundaries(
        ["plugins/ema-world-demo/src/bad.ts"],
        { allowedLegacyCoreWorlds: [] },
        errors,
        tmp,
      );
      expect(errors.some((e) => e.includes("/prompts"))).toBe(true);
      expect(errors.some((e) => e.includes("escapes into packages/ema"))).toBe(true);
      expect(errors.some((e) => e.includes("non-literal dynamic import"))).toBe(true);
      expect(errors.some((e) => e.includes("Missing packages/ema/dist/world-sdk.d.ts"))).toBe(true);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe("Wave S4 P2 core hardening", () => {
  it("blocks background & and mismatched --world-url in behavioral tool firewall", () => {
    const policy = { allowedWorldUrl: "http://127.0.0.1:43127" };
    expect(
      evaluateToolFirewallDecision(
        {
          toolName: "exec_command",
          command: "ema world ls --world-url http://127.0.0.1:17480",
        },
        policy,
      ).decision,
    ).toBe("deny");
    expect(
      evaluateToolFirewallDecision(
        {
          toolName: "exec_command",
          command: "ema world ls --url http://127.0.0.1:43127 & whoami",
        },
        policy,
      ).decision,
    ).toBe("deny");
    expect(
      evaluateToolFirewallDecision(
        {
          toolName: "exec_command",
          command: "ema world ls --world-url http://127.0.0.1:43127",
        },
        policy,
      ).decision,
    ).toBe("allow");
  });

  it("rejects path traversal agentId in loadEmaAgentConfig", () => {
    expect(() =>
      loadEmaAgentConfig("../../etc", { appDataDir: "/tmp/nonexistent-ema-app" }),
    ).toThrow(/Invalid agentId/);
  });

  it("supports refunding passive reply window and daily quota on pre-send failure", () => {
    const store = new SqliteWorldStore(":memory:");
    try {
      const now = Date.now();
      store.recordReplyWindow("qqbot:c2c:u1", "msg-1", 60_000, now, { maxReplies: 1 });
      const claimed = store.consumeReplyWindow("qqbot:c2c:u1", now, "msg-1");
      expect(claimed?.msgSeq).toBe(1);
      expect(store.consumeReplyWindow("qqbot:c2c:u1", now, "msg-1")).toBeNull();
      store.refundReplyWindow("qqbot:c2c:u1", "msg-1", 1);
      expect(store.consumeReplyWindow("qqbot:c2c:u1", now, "msg-1")?.msgSeq).toBe(1);

      expect(store.reserveDailyQuota("qqbot:app1", "2026-12-10", 1)).toBe(true);
      expect(store.reserveDailyQuota("qqbot:app1", "2026-12-10", 1)).toBe(false);
      store.refundDailyQuota("qqbot:app1", "2026-12-10");
      expect(store.reserveDailyQuota("qqbot:app1", "2026-12-10", 1)).toBe(true);
    } finally {
      store.close();
    }
  });
});
