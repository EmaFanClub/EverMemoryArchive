import { describe, expect, it } from "vitest";
import path from "node:path";
import fs from "node:fs";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { verifyModelExitSourceCoverage } from "./source-verifier.js";
import {
  productionStageApproval,
  resolveModelProviderAdmission,
} from "./registry.js";
describe("model provider admission", () => {
  it("derives bidirectional coverage and low-level bypass=0 from the real source AST", () => {
    const result = verifyModelExitSourceCoverage(
      path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../.."),
    );
    expect(result.observed.length).toBeGreaterThan(0);
    expect(result.missingRegistrations).toEqual([]);
    expect(result.unusedRegistrations).toEqual([]);
    expect(result.lowLevelDispatchBypasses).toEqual([]);
  });
  it("detects mutation callsites and aliased low-level provider bypasses independently", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "ema-registry-source-"));
    try {
      fs.mkdirSync(path.join(root, "feature"), { recursive: true });
      fs.writeFileSync(
        path.join(root, "feature", "bypass.ts"),
        `const admission = { exitId: "ema.unregistered.text", kind: "text" };\n` +
          `sdk.generateContent({ prompt: "x" });\n`,
      );
      const result = verifyModelExitSourceCoverage(root);
      expect(result.missingRegistrations).toContain("ema.unregistered.text");
      expect(result.lowLevelDispatchBypasses).toEqual(["feature/bypass.ts"]);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
  it("requires the closed id/kind/natural-key/stage approval tuple", () => {
    expect(
      resolveModelProviderAdmission({
        exitId: "ema.actor.chat.text",
        kind: "text",
        naturalKey: "conversation:1:turn:2",
        stage: "production",
        stageApproval: productionStageApproval("ema.actor.chat.text"),
      }).id,
    ).toBe("ema.actor.chat.text");
    for (const bad of [
      {
        exitId: "ema.unknown",
        kind: "text",
        naturalKey: "k",
        stage: "production",
        stageApproval: "x",
      },
      {
        exitId: "ema.actor.chat.text",
        kind: "embedding",
        naturalKey: "k",
        stage: "production",
        stageApproval: productionStageApproval("ema.actor.chat.text"),
      },
      {
        exitId: "ema.actor.chat.text",
        kind: "text",
        naturalKey: "",
        stage: "production",
        stageApproval: productionStageApproval("ema.actor.chat.text"),
      },
    ] as const)
      expect(() => resolveModelProviderAdmission(bad)).toThrow();
  });
  it.each(["rb2", "g2"] as const)(
    "fails closed in %s even with a syntactically matching approval",
    (stage) =>
      expect(() =>
        resolveModelProviderAdmission({
          exitId: "ema.s1.g2-runner.tool-call",
          kind: "tool_call",
          naturalKey: "run:1",
          stage,
          stageApproval: `ema-stage-approval:${stage}:ema.s1.g2-runner.tool-call`,
        }),
      ).toThrow("model_exit_stage_not_approved"),
  );
});
