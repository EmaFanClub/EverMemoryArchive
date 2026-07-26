import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  assertCanonicalG2RunDirectory,
  resolveG2CredentialFile,
} from "./index.js";

const REPOSITORY_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../..",
);
const SANDBOX_RUNS_ROOT = path.join(REPOSITORY_ROOT, ".ema_sandbox", "runs");
const PROTECTED_RUNTIME = path.join(REPOSITORY_ROOT, ".ema_dev", "runtime");

const created: string[] = [];
afterEach(async () => {
  await Promise.all(
    created
      .splice(0)
      .map((entry) => fs.rm(entry, { recursive: true, force: true })),
  );
});

async function runDir(prefix: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(SANDBOX_RUNS_ROOT, `${prefix}-`));
  created.push(dir);
  return dir;
}

describe("G2 canonical path and credential containment", () => {
  it("accepts only a canonical directory strictly beneath .ema_sandbox/runs", async () => {
    const dir = await runDir("containment-ok");
    await expect(assertCanonicalG2RunDirectory(dir)).resolves.toBe(
      await fs.realpath(dir),
    );
    await expect(
      assertCanonicalG2RunDirectory(SANDBOX_RUNS_ROOT),
    ).rejects.toThrow(/strictly beneath/u);
    await expect(
      assertCanonicalG2RunDirectory(PROTECTED_RUNTIME),
    ).rejects.toThrow(/strictly beneath|protected/u);
  });

  it("rejects runDir symlink escapes and protected ancestors/descendants", async () => {
    const outside = await fs.mkdtemp(path.join(os.tmpdir(), "g2-outside-"));
    created.push(outside);
    const link = path.join(SANDBOX_RUNS_ROOT, "g2-symlink-escape-test");
    await fs.rm(link, { recursive: true, force: true });
    await fs.symlink(outside, link);
    created.push(link);
    await expect(assertCanonicalG2RunDirectory(link)).rejects.toThrow(
      /strictly beneath/u,
    );
    await expect(
      assertCanonicalG2RunDirectory(path.dirname(PROTECTED_RUNTIME)),
    ).rejects.toThrow(/strictly beneath|protected/u);
    await expect(
      assertCanonicalG2RunDirectory(path.join(PROTECTED_RUNTIME, "missing-child")),
    ).rejects.toThrow();
  });

  it("accepts only a regular credential file strictly beneath canonical runDir", async () => {
    const dir = await runDir("credential-ok");
    await fs.mkdir(path.join(dir, "secrets"));
    const credential = path.join(dir, "secrets", "provider.json");
    await fs.writeFile(credential, "{}\n", { mode: 0o600 });
    await expect(
      resolveG2CredentialFile(dir, "file:secrets/provider.json"),
    ).resolves.toBe(await fs.realpath(credential));

    for (const reference of [
      "provider.json",
      "file:",
      "file:../provider.json",
      "file:/tmp/provider.json",
      "file:secrets/provider.json#apiKey",
    ])
      await expect(resolveG2CredentialFile(dir, reference)).rejects.toThrow();
  });

  it("rejects credential symlink escapes, directories, and missing files", async () => {
    const dir = await runDir("credential-negative");
    const outside = path.join(os.tmpdir(), `g2-credential-${process.pid}.json`);
    created.push(outside);
    await fs.writeFile(outside, "{}\n");
    await fs.symlink(outside, path.join(dir, "escaped.json"));
    await fs.mkdir(path.join(dir, "directory.json"));
    await expect(
      resolveG2CredentialFile(dir, "file:escaped.json"),
    ).rejects.toThrow(/strictly beneath/u);
    await expect(
      resolveG2CredentialFile(dir, "file:directory.json"),
    ).rejects.toThrow(/regular file/u);
    await expect(
      resolveG2CredentialFile(dir, "file:missing.json"),
    ).rejects.toThrow();
  });
});
