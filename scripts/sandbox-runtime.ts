import { constants } from "node:fs";
import {
  access,
  mkdir,
  open,
  readFile,
  rename,
  rm,
  stat,
} from "node:fs/promises";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import spawn from "cross-spawn";
import {
  assertSafeSandboxDataRoot,
  createSandboxManifest,
  createSandboxScope,
  newSandboxRunId,
  type SandboxResourceManifest,
} from "../packages/ema/src/sandbox/runtime";

const workspaceRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const defaultSandboxRoot = path.join(workspaceRoot, ".ema_sandbox");

async function writeJsonAtomic(file: string, value: unknown): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.tmp`;
  const handle = await open(temporary, "wx", 0o600);
  try {
    await handle.writeFile(`${JSON.stringify(value, null, 2)}\n`);
    await handle.sync();
  } finally {
    await handle.close();
  }
  await rename(temporary, file);
}

export function manifestPath(sandboxRoot: string, testRunId: string): string {
  return path.join(sandboxRoot, "manifests", `${testRunId}.json`);
}

export async function readManifest(
  file: string,
): Promise<SandboxResourceManifest> {
  return JSON.parse(await readFile(file, "utf8")) as SandboxResourceManifest;
}

export async function cleanupSandboxRun(input: {
  sandboxRoot: string;
  manifest: SandboxResourceManifest;
  apply?: boolean;
  now?: Date;
}): Promise<{ mode: "dry-run" | "apply"; removed: boolean; dataRoot: string }> {
  const { manifest } = input;
  assertSafeSandboxDataRoot(
    workspaceRoot,
    input.sandboxRoot,
    manifest.scope.dataRoot,
  );
  const expected = createSandboxScope({
    workspaceRoot,
    sandboxRoot: input.sandboxRoot,
    testRunId: manifest.testRunId,
    port: manifest.scope.http.port,
    modelMode: manifest.scope.capabilities.modelMode,
  });
  if (
    expected.dataRoot !== manifest.scope.dataRoot ||
    expected.mongoDb !== manifest.scope.mongoDb
  ) {
    throw new Error(
      "Manifest scope does not match its testRunId; cleanup refused.",
    );
  }
  if (manifest.process && isProcessAlive(manifest.process.pid)) {
    throw new Error(
      `Sandbox process ${manifest.process.pid} is still alive; stop it explicitly before cleanup.`,
    );
  }
  const mode = input.apply ? "apply" : "dry-run";
  let removed = false;
  if (input.apply) {
    try {
      const info = await stat(manifest.scope.dataRoot);
      if (!info.isDirectory())
        throw new Error("Manifest data root is not a directory.");
      await rm(manifest.scope.dataRoot, { recursive: true });
      removed = true;
    } catch (error) {
      if (!isNotFound(error)) throw error;
    }
    const now = (input.now ?? new Date()).toISOString();
    const updated: SandboxResourceManifest = {
      ...manifest,
      updatedAt: now,
      state: "cleaned",
      cleanup: { mode, completedAt: now, removed },
    };
    await writeJsonAtomic(
      manifestPath(input.sandboxRoot, manifest.testRunId),
      updated,
    );
  }
  return { mode, removed, dataRoot: manifest.scope.dataRoot };
}

export async function janitor(input: {
  sandboxRoot: string;
  apply?: boolean;
  now?: Date;
}): Promise<
  Array<{ testRunId: string; mode: "dry-run" | "apply"; removed: boolean }>
> {
  const directory = path.join(input.sandboxRoot, "manifests");
  try {
    await access(directory, constants.R_OK);
  } catch {
    return [];
  }
  const { readdir } = await import("node:fs/promises");
  const files = (await readdir(directory))
    .filter((name) => name.endsWith(".json"))
    .sort();
  const now = input.now ?? new Date();
  const results = [];
  for (const name of files) {
    const manifest = await readManifest(path.join(directory, name));
    if (
      manifest.state === "cleaned" ||
      Date.parse(manifest.expiresAt) > now.getTime()
    )
      continue;
    const result = await cleanupSandboxRun({ ...input, manifest, now });
    results.push({
      testRunId: manifest.testRunId,
      mode: result.mode,
      removed: result.removed,
    });
  }
  return results;
}

async function prepare(values: Record<string, unknown>, reusePrepared = false) {
  const testRunId = String(values.run ?? newSandboxRunId());
  const port = Number(values.port ?? 3100);
  const sandboxRoot = path.resolve(String(values.root ?? defaultSandboxRoot));
  const scope = createSandboxScope({
    workspaceRoot,
    sandboxRoot,
    testRunId,
    port,
  });
  await assertPortAvailable(scope.http.host, scope.http.port);
  const file = manifestPath(sandboxRoot, testRunId);
  try {
    const existing = await readManifest(file);
    if (reusePrepared && existing.state === "prepared") {
      if (
        existing.scope.dataRoot !== scope.dataRoot ||
        existing.scope.http.port !== scope.http.port
      ) {
        throw new Error(
          `Prepared manifest ${testRunId} does not match the requested scope.`,
        );
      }
      return { file, manifest: existing };
    }
    if (existing.state !== "cleaned")
      throw new Error(`testRunId ${testRunId} already has a live manifest.`);
  } catch (error) {
    if (!isNotFound(error)) throw error;
  }
  await Promise.all([
    mkdir(path.join(scope.dataRoot, "mongodb"), { recursive: true }),
    mkdir(scope.lanceDir, { recursive: true }),
    mkdir(scope.workspaceDir, { recursive: true }),
    mkdir(path.join(scope.dataRoot, "logs"), { recursive: true }),
  ]);
  const manifest = createSandboxManifest(
    scope,
    new Date(),
    Number(values.ttl ?? 86_400_000),
  );
  await writeJsonAtomic(file, manifest);
  return { file, manifest };
}

async function start(values: Record<string, unknown>) {
  const prepared = await prepare(values, true);
  const { scope } = prepared.manifest;
  const starting: SandboxResourceManifest = {
    ...prepared.manifest,
    updatedAt: new Date().toISOString(),
    state: "starting",
  };
  await writeJsonAtomic(prepared.file, starting);
  const args = [
    "--filter",
    "ema-webui",
    "dev",
    "--hostname",
    scope.http.host,
    "--port",
    String(scope.http.port),
  ];
  const env = {
    ...process.env,
    EMA_SERVER_MODE: "dev",
    EMA_SERVER_MONGO_KIND: "memory",
    EMA_SERVER_MONGO_URI: "",
    EMA_SERVER_MONGO_DB: scope.mongoDb,
    EMA_SERVER_DATA_ROOT: scope.dataRoot,
    EMA_SERVER_PERSIST_DEV_DB: "true",
    EMA_SERVER_RESTORE_DEFAULT_SNAPSHOT: "false",
    EMA_RUNTIME_REALM: "sandbox",
    EMA_SANDBOX_ROOT: path.dirname(path.dirname(scope.dataRoot)),
    EMA_SANDBOX_TEST_RUN_ID: scope.testRunId,
    EMA_AGENDA_COLLECTION: scope.agendaCollection,
    EMA_WORKSPACE_ROOT: workspaceRoot,
    EMA_NEXT_DIST_DIR: path.relative(
      path.join(workspaceRoot, "packages", "ema-webui"),
      path.join(scope.dataRoot, "next"),
    ),
  };
  const child = spawn("pnpm", args, {
    cwd: workspaceRoot,
    env,
    stdio: "inherit",
  });
  const launched: SandboxResourceManifest = {
    ...starting,
    updatedAt: new Date().toISOString(),
    process: { pid: child.pid! },
  };
  await writeJsonAtomic(prepared.file, launched);
  void markRunningWhenReady(prepared.file, launched);
  child.on("exit", async (code) => {
    const current = await readManifest(prepared.file);
    await writeJsonAtomic(prepared.file, {
      ...current,
      updatedAt: new Date().toISOString(),
      state: code === 0 ? "stopped" : "failed",
      ...(code === 0
        ? {}
        : { failure: `Process exited with code ${code ?? "unknown"}.` }),
    });
  });
}

async function markRunningWhenReady(
  file: string,
  starting: SandboxResourceManifest,
): Promise<void> {
  const deadline = Date.now() + 60_000;
  const url = `http://${starting.scope.http.host}:${starting.scope.http.port}/api/v1beta1/initialization`;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(1_000) });
      if (response.ok) {
        const current = await readManifest(file);
        if (
          current.state === "starting" &&
          current.process?.pid === starting.process?.pid
        ) {
          await writeJsonAtomic(file, {
            ...current,
            updatedAt: new Date().toISOString(),
            state: "running",
          });
        }
        return;
      }
    } catch {
      // The child has not bound its isolated port yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}
function isNotFound(error: unknown): boolean {
  return Boolean(
    error &&
    typeof error === "object" &&
    "code" in error &&
    error.code === "ENOENT",
  );
}
async function assertPortAvailable(host: string, port: number): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const server = net.createServer();
    server.once("error", () =>
      reject(
        new Error(
          `Sandbox port ${host}:${port} is unavailable; choose another port.`,
        ),
      ),
    );
    server.listen(port, host, () =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  });
}

async function main() {
  const [command = "help", ...args] = process.argv.slice(2);
  const { values } = parseArgs({
    args,
    options: {
      run: { type: "string" },
      port: { type: "string" },
      root: { type: "string" },
      ttl: { type: "string" },
      apply: { type: "boolean", default: false },
    },
  });
  if (command === "prepare")
    console.log(JSON.stringify((await prepare(values)).manifest, null, 2));
  else if (command === "start") await start(values);
  else if (command === "cleanup") {
    if (!values.run) throw new Error("cleanup requires --run <testRunId>.");
    const root = path.resolve(String(values.root ?? defaultSandboxRoot));
    console.log(
      JSON.stringify(
        await cleanupSandboxRun({
          sandboxRoot: root,
          manifest: await readManifest(manifestPath(root, String(values.run))),
          apply: values.apply,
        }),
        null,
        2,
      ),
    );
  } else if (command === "janitor") {
    const root = path.resolve(String(values.root ?? defaultSandboxRoot));
    console.log(
      JSON.stringify(
        await janitor({ sandboxRoot: root, apply: values.apply }),
        null,
        2,
      ),
    );
  } else {
    console.log(
      "Usage: pnpm sandbox <prepare|start|cleanup|janitor> [--run id] [--port n] [--ttl ms] [--apply]\nCleanup and janitor default to dry-run. Stop sandbox processes yourself before apply cleanup.",
    );
  }
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main().catch((error) => {
    console.error(
      `EMA sandbox error: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exitCode = 1;
  });
}
