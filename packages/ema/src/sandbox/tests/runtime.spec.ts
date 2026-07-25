import { describe, expect, test } from "vitest";
import { createBootstrapConfig } from "../../config/global_config";
import path from "node:path";
import {
  assertSafeSandboxDataRoot,
  createSandboxManifest,
  createSandboxScope,
} from "../runtime";

describe("sandbox runtime scope", () => {
  const workspaceRoot = "/workspace/ema";
  const sandboxRoot = path.join(workspaceRoot, ".ema_sandbox");

  test("derives physically separate, run-scoped resources and closed capabilities", () => {
    const scope = createSandboxScope({
      workspaceRoot,
      sandboxRoot,
      testRunId: "run-alpha",
      port: 3101,
    });
    expect(scope).toMatchObject({
      realm: "sandbox",
      mongoDb: "ema_sandbox_run_alpha",
      agendaCollection: "agenda_sandbox_run_alpha",
      http: { host: "127.0.0.1", port: 3101 },
      capabilities: {
        realChannels: false,
        proactiveOutbound: false,
        modelMode: "blocked",
        virtualClock: "domain-only",
      },
    });
    expect(scope.lanceDir).toBe(path.join(scope.dataRoot, "lancedb"));
    expect(scope.workspaceDir).toBe(path.join(scope.dataRoot, "workspace"));
  });

  test.each([
    path.join(workspaceRoot, ".ema_dev", "runtime"),
    path.join(workspaceRoot, ".ema_dev", "runtime", "sandbox"),
    path.join(workspaceRoot, ".ema"),
    path.join(workspaceRoot, "elsewhere"),
  ])("refuses protected or out-of-root data root %s", (dataRoot) => {
    expect(() =>
      assertSafeSandboxDataRoot(workspaceRoot, sandboxRoot, dataRoot),
    ).toThrow();
  });

  test("creates a stable persistent resource manifest", () => {
    const scope = createSandboxScope({
      workspaceRoot,
      sandboxRoot,
      testRunId: "run-beta",
      port: 3110,
    });
    const manifest = createSandboxManifest(
      scope,
      new Date("2026-07-25T00:00:00.000Z"),
      60_000,
    );
    expect(manifest.expiresAt).toBe("2026-07-25T00:01:00.000Z");
    expect(manifest.resources.map((resource) => resource.kind)).toEqual([
      "data-root",
      "mongo-db",
      "agenda-collection",
      "lance-directory",
      "workspace-directory",
      "http-listener",
    ]);
  });
});

describe("sandbox bootstrap enforcement", () => {
  const envValues: Record<string, string> = {
    EMA_RUNTIME_REALM: "sandbox",
    EMA_SANDBOX_TEST_RUN_ID: "run-config",
    EMA_AGENDA_COLLECTION: "agenda_sandbox_run_config",
    EMA_WORKSPACE_ROOT: process.cwd(),
    EMA_SANDBOX_ROOT: path.join(process.cwd(), ".ema_sandbox"),
  };
  const env = (name: string) => envValues[name];

  test("accepts only a run-owned sandbox data root", () => {
    const root = path.join(process.cwd(), ".ema_sandbox", "runs", "run-config");
    expect(
      createBootstrapConfig({ mode: "dev", dataRoot: root }, env).isolation,
    ).toMatchObject({
      realm: "sandbox",
      channelsEnabled: false,
      proactiveOutboundEnabled: false,
      modelMode: "blocked",
    });
  });

  test("refuses the formal development data root even with sandbox realm", () => {
    expect(() =>
      createBootstrapConfig(
        {
          mode: "dev",
          dataRoot: path.join(process.cwd(), ".ema_dev", "runtime"),
        },
        env,
      ),
    ).toThrow(/Unsafe sandbox data root/);
  });
});
