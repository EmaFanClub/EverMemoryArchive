import { afterAll, afterEach, beforeEach, expect, test } from "vitest";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { createSandboxManifest, createSandboxScope } from "../runtime";
import {
  cleanupSandboxRun,
  janitor,
  manifestPath,
} from "../../../../../scripts/sandbox-runtime";

const workspaceRoot = path.resolve(__dirname, "../../../../../");
const parent = path.join(workspaceRoot, ".ema_sandbox-test");
let sandboxRoot: string;

beforeEach(async () => {
  await mkdir(parent, { recursive: true });
  sandboxRoot = await mkdtemp(path.join(parent, "case-"));
});
afterEach(async () => {
  await rm(sandboxRoot, { recursive: true, force: true });
});
afterAll(async () => {
  await rm(parent, { recursive: true, force: true });
});

async function fixture(run: string, expiresAt?: string) {
  const scope = createSandboxScope({
    workspaceRoot,
    sandboxRoot,
    testRunId: run,
    port: 3199,
  });
  await mkdir(scope.dataRoot, { recursive: true });
  await writeFile(path.join(scope.dataRoot, "sentinel"), "keep");
  const base = createSandboxManifest(
    scope,
    new Date("2026-07-24T00:00:00Z"),
    60_000,
  );
  const manifest = expiresAt ? { ...base, expiresAt } : base;
  await mkdir(path.dirname(manifestPath(sandboxRoot, run)), {
    recursive: true,
  });
  await writeFile(manifestPath(sandboxRoot, run), JSON.stringify(manifest));
  return manifest;
}

test("cleanup defaults to dry-run and apply is exactly idempotent", async () => {
  const manifest = await fixture("run-cleanup");
  expect(await cleanupSandboxRun({ sandboxRoot, manifest })).toMatchObject({
    mode: "dry-run",
    removed: false,
  });
  expect(
    await readFile(path.join(manifest.scope.dataRoot, "sentinel"), "utf8"),
  ).toBe("keep");
  expect(
    await cleanupSandboxRun({ sandboxRoot, manifest, apply: true }),
  ).toMatchObject({ mode: "apply", removed: true });
  const cleaned = JSON.parse(
    await readFile(manifestPath(sandboxRoot, manifest.testRunId), "utf8"),
  );
  expect(
    await cleanupSandboxRun({ sandboxRoot, manifest: cleaned, apply: true }),
  ).toMatchObject({ mode: "apply", removed: false });
});

test("cleanup rejects a forged formal data root", async () => {
  const manifest = await fixture("run-forged");
  const forged = {
    ...manifest,
    scope: {
      ...manifest.scope,
      dataRoot: path.join(workspaceRoot, ".ema_dev", "runtime"),
    },
  };
  await expect(
    cleanupSandboxRun({ sandboxRoot, manifest: forged, apply: true }),
  ).rejects.toThrow(/protected|child/);
});

test("TTL janitor selects only expired manifests and remains dry-run by default", async () => {
  const expired = await fixture("run-expired", "2026-07-24T01:00:00Z");
  const fresh = await fixture("run-fresh", "2026-07-26T01:00:00Z");
  expect(
    await janitor({ sandboxRoot, now: new Date("2026-07-25T00:00:00Z") }),
  ).toEqual([{ testRunId: "run-expired", mode: "dry-run", removed: false }]);
  expect(
    await readFile(path.join(expired.scope.dataRoot, "sentinel"), "utf8"),
  ).toBe("keep");
  expect(
    await readFile(path.join(fresh.scope.dataRoot, "sentinel"), "utf8"),
  ).toBe("keep");
});
