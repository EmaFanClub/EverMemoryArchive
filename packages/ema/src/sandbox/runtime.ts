import path from "node:path";
import { randomUUID } from "node:crypto";

export type SandboxModelMode = "blocked" | "mock" | "real-probe";
export type SandboxLifecycleState =
  | "prepared"
  | "starting"
  | "running"
  | "stopped"
  | "failed"
  | "cleaned";

/** Server-enforced capabilities shared by the future clock/domain APIs and WebUI. */
export interface SandboxCapabilities {
  readonly realm: "sandbox";
  readonly mutable: true;
  readonly virtualClock: "domain-only";
  readonly realChannels: false;
  readonly proactiveOutbound: false;
  readonly modelMode: SandboxModelMode;
  readonly realProviderProbeRequiresAdmission: true;
}

export interface SandboxRuntimeScope {
  readonly schemaVersion: 1;
  readonly realm: "sandbox";
  readonly testRunId: string;
  readonly resourceNamespace: string;
  readonly dataRoot: string;
  readonly mongoDb: string;
  readonly agendaCollection: string;
  readonly lanceDir: string;
  readonly workspaceDir: string;
  readonly http: { readonly host: "127.0.0.1"; readonly port: number };
  readonly capabilities: SandboxCapabilities;
}

export interface SandboxResourceManifest {
  readonly schemaVersion: 1;
  readonly testRunId: string;
  readonly createdAt: string;
  readonly expiresAt: string;
  readonly updatedAt: string;
  readonly state: SandboxLifecycleState;
  readonly scope: SandboxRuntimeScope;
  readonly resources: readonly [
    { readonly kind: "data-root"; readonly path: string },
    { readonly kind: "mongo-db"; readonly name: string },
    { readonly kind: "agenda-collection"; readonly name: string },
    { readonly kind: "lance-directory"; readonly path: string },
    { readonly kind: "workspace-directory"; readonly path: string },
    {
      readonly kind: "http-listener";
      readonly host: string;
      readonly port: number;
    },
  ];
  readonly process?: { readonly pid: number };
  readonly failure?: string;
  readonly cleanup?: {
    readonly mode: "dry-run" | "apply";
    readonly completedAt: string;
    readonly removed: boolean;
  };
}

const RUN_ID = /^[a-z0-9][a-z0-9_-]{2,63}$/;

export function assertSandboxRunId(testRunId: string): void {
  if (!RUN_ID.test(testRunId)) {
    throw new Error("testRunId must match /^[a-z0-9][a-z0-9_-]{2,63}$/.");
  }
}

export function canonicalPath(value: string): string {
  return path.resolve(value);
}

export function isPathInside(parent: string, candidate: string): boolean {
  const relative = path.relative(
    canonicalPath(parent),
    canonicalPath(candidate),
  );
  return (
    relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative)
  );
}

/** Rejects production/default development roots and any path outside sandboxRoot. */
export function assertSafeSandboxDataRoot(
  workspaceRoot: string,
  sandboxRoot: string,
  dataRoot: string,
): void {
  const resolvedWorkspace = canonicalPath(workspaceRoot);
  const resolvedSandbox = canonicalPath(sandboxRoot);
  const resolvedData = canonicalPath(dataRoot);
  const protectedRoots = [
    path.join(resolvedWorkspace, ".ema_dev", "runtime"),
    path.join(resolvedWorkspace, ".ema"),
  ];
  if (!isPathInside(resolvedWorkspace, resolvedSandbox)) {
    throw new Error("Sandbox root must be inside the EMA workspace.");
  }
  if (!isPathInside(resolvedSandbox, resolvedData)) {
    throw new Error("Sandbox data root must be a child of the sandbox root.");
  }
  if (
    protectedRoots.some(
      (root) => resolvedData === root || isPathInside(root, resolvedData),
    )
  ) {
    throw new Error("Sandbox data root overlaps a protected EMA runtime.");
  }
}

export function createSandboxScope(input: {
  workspaceRoot: string;
  sandboxRoot?: string;
  testRunId: string;
  port: number;
  modelMode?: SandboxModelMode;
}): SandboxRuntimeScope {
  assertSandboxRunId(input.testRunId);
  if (!Number.isInteger(input.port) || input.port < 1 || input.port > 65535) {
    throw new Error("Sandbox HTTP port must be an integer from 1 to 65535.");
  }
  const sandboxRoot = canonicalPath(
    input.sandboxRoot ?? path.join(input.workspaceRoot, ".ema_sandbox"),
  );
  const dataRoot = path.join(sandboxRoot, "runs", input.testRunId);
  assertSafeSandboxDataRoot(input.workspaceRoot, sandboxRoot, dataRoot);
  const resourceNamespace = `sandbox_${input.testRunId.replace(/-/g, "_")}`;
  const modelMode = input.modelMode ?? "blocked";
  return {
    schemaVersion: 1,
    realm: "sandbox",
    testRunId: input.testRunId,
    resourceNamespace,
    dataRoot,
    mongoDb: `ema_${resourceNamespace}`,
    agendaCollection: `agenda_${resourceNamespace}`,
    lanceDir: path.join(dataRoot, "lancedb"),
    workspaceDir: path.join(dataRoot, "workspace"),
    http: { host: "127.0.0.1", port: input.port },
    capabilities: {
      realm: "sandbox",
      mutable: true,
      virtualClock: "domain-only",
      realChannels: false,
      proactiveOutbound: false,
      modelMode,
      realProviderProbeRequiresAdmission: true,
    },
  };
}

export function createSandboxManifest(
  scope: SandboxRuntimeScope,
  now = new Date(),
  ttlMs = 24 * 60 * 60 * 1000,
): SandboxResourceManifest {
  if (!Number.isFinite(ttlMs) || ttlMs <= 0)
    throw new Error("TTL must be positive.");
  const timestamp = now.toISOString();
  return {
    schemaVersion: 1,
    testRunId: scope.testRunId,
    createdAt: timestamp,
    updatedAt: timestamp,
    expiresAt: new Date(now.getTime() + ttlMs).toISOString(),
    state: "prepared",
    scope,
    resources: [
      { kind: "data-root", path: scope.dataRoot },
      { kind: "mongo-db", name: scope.mongoDb },
      { kind: "agenda-collection", name: scope.agendaCollection },
      { kind: "lance-directory", path: scope.lanceDir },
      { kind: "workspace-directory", path: scope.workspaceDir },
      { kind: "http-listener", host: scope.http.host, port: scope.http.port },
    ],
  };
}

export function newSandboxRunId(): string {
  return `run-${randomUUID().slice(0, 12)}`;
}
