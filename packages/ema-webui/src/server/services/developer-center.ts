import "server-only";

import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";

import { GlobalConfig, boundedSandboxTick, SandboxDomainClock } from "ema";

import { ensureEmaServer } from "@/server/ema-server";
import {
  readAccessTokenCookie,
  verifyAccessToken,
} from "@/server/services/access-token";

export const DEVELOPER_MODE_COOKIE = "ema_developer_mode";
export const DEVELOPER_SCHEMA_VERSION = 1 as const;
export const FIXED_TEST_TYPES = [
  "diagnostic_snapshot",
  "message_state_snapshot",
  "life_read_model_snapshot",
] as const;
export type FixedTestType = (typeof FIXED_TEST_TYPES)[number];

type RuntimeRealm = "default" | "sandbox";
type TestRunStatus = "queued" | "running" | "passed" | "failed";
export interface TestRunRecord {
  schemaVersion: 1;
  id: string;
  type: FixedTestType;
  status: TestRunStatus;
  realm: "sandbox";
  requestId: string;
  createdAt: string;
  updatedAt: string;
  result?: { summary: string; counts?: Record<string, number> };
  error?: { code: string; message: string };
}

export interface DeveloperCapabilitiesDTO {
  schemaVersion: 1;
  realm: RuntimeRealm;
  isolation: {
    proven: boolean;
    testRunId?: string;
    resourceNamespace?: string;
  };
  access: {
    diagnostics: true;
    productionDomain: "read_only";
    writeTests: boolean;
  };
  sandbox: {
    virtualClock: "domain-only" | "unavailable";
    realChannels: false;
    proactiveOutbound: false;
    modelMode: "blocked" | "mock" | "real-probe" | "unavailable";
  };
  fixedTestTypes: readonly FixedTestType[];
}

export function requestIdFrom(request: Request) {
  const supplied = request.headers.get("x-request-id")?.trim();
  return supplied && supplied.length <= 128 ? supplied : randomUUID();
}

export function envelope<T>(requestId: string, data: T) {
  return {
    schemaVersion: DEVELOPER_SCHEMA_VERSION,
    requestId,
    ok: true as const,
    data,
  };
}

export function errorEnvelope(
  requestId: string,
  code: string,
  message: string,
) {
  return {
    schemaVersion: DEVELOPER_SCHEMA_VERSION,
    requestId,
    ok: false as const,
    error: { code, message },
  };
}

export async function authorizeDeveloperRequest(
  request: Request,
  options: { modeRequired?: boolean } = {},
) {
  const server = await ensureEmaServer();
  const [setup, config] = await Promise.all([
    server.controller.setup.getStatus(),
    server.dbService.globalConfigDB.getGlobalConfig(),
  ]);
  if (
    !setup.complete ||
    !setup.owner ||
    !config ||
    !verifyAccessToken(readAccessTokenCookie(request), config)
  ) {
    return {
      ok: false as const,
      status: 401,
      code: "OWNER_REQUIRED",
      message: "Owner authentication is required.",
    };
  }
  if (options.modeRequired && !hasDeveloperModeCookie(request)) {
    return {
      ok: false as const,
      status: 403,
      code: "DEVELOPER_MODE_DISABLED",
      message: "Developer Mode is not enabled for this session.",
    };
  }
  return { ok: true as const, server };
}

export function createDeveloperModeCookie(requestUrl: string) {
  return [
    `${DEVELOPER_MODE_COOKIE}=enabled`,
    "Max-Age=28800",
    "Path=/",
    "HttpOnly",
    "SameSite=Strict",
    new URL(requestUrl).protocol === "https:" ? "Secure" : "",
  ]
    .filter(Boolean)
    .join("; ");
}

function hasDeveloperModeCookie(request: Request) {
  return (request.headers.get("cookie") ?? "")
    .split(";")
    .some((item) => item.trim() === `${DEVELOPER_MODE_COOKIE}=enabled`);
}

export function getDeveloperCapabilities(): DeveloperCapabilitiesDTO {
  let bootstrap: ReturnType<typeof readBootstrap> | null;
  try {
    bootstrap = readBootstrap();
  } catch {
    bootstrap = null;
  }
  const isolation = bootstrap ? proveSandboxIsolation(bootstrap) : false;
  return {
    schemaVersion: 1,
    realm: isolation ? "sandbox" : "default",
    isolation: {
      proven: isolation,
      ...(isolation && bootstrap?.isolation.testRunId
        ? {
            testRunId: bootstrap.isolation.testRunId,
            resourceNamespace: `sandbox_${bootstrap.isolation.testRunId.replace(/-/g, "_")}`,
          }
        : {}),
    },
    access: {
      diagnostics: true,
      productionDomain: "read_only",
      writeTests: isolation,
    },
    sandbox: {
      virtualClock: isolation ? "domain-only" : "unavailable",
      realChannels: false,
      proactiveOutbound: false,
      modelMode: isolation
        ? bootstrap!.isolation.modelMode === "blocked"
          ? "blocked"
          : "real-probe"
        : "unavailable",
    },
    fixedTestTypes: FIXED_TEST_TYPES,
  };
}

function readBootstrap() {
  return GlobalConfig.bootstrapConfig;
}

type Bootstrap = ReturnType<typeof readBootstrap>;
function proveSandboxIsolation(bootstrap: Bootstrap) {
  const id = bootstrap.isolation.testRunId;
  const namespace = id ? `sandbox_${id.replace(/-/g, "_")}` : "";
  const normalized = path.resolve(bootstrap.paths.dataRoot);
  return (
    bootstrap.isolation.realm === "sandbox" &&
    Boolean(id && /^[a-z0-9][a-z0-9_-]{2,63}$/.test(id)) &&
    bootstrap.mongo.dbName === `ema_${namespace}` &&
    bootstrap.isolation.agendaCollection === `agenda_${namespace}` &&
    normalized.includes(
      `${path.sep}.ema_sandbox${path.sep}runs${path.sep}${id}`,
    ) &&
    bootstrap.isolation.channelsEnabled === false &&
    bootstrap.isolation.proactiveOutboundEnabled === false
  );
}

function requireSandboxScope() {
  const capabilities = getDeveloperCapabilities();
  if (!capabilities.isolation.proven) {
    throw Object.assign(new Error("Sandbox isolation could not be proven."), {
      code: "SANDBOX_ISOLATION_REQUIRED",
    });
  }
  return { capabilities, bootstrap: readBootstrap() };
}

function controlDirectory() {
  const { bootstrap } = requireSandboxScope();
  return path.join(bootstrap.paths.dataRoot, "developer-control");
}

async function readRuns(): Promise<TestRunRecord[]> {
  try {
    const value = JSON.parse(
      await readFile(path.join(controlDirectory(), "test-runs.json"), "utf8"),
    );
    return Array.isArray(value) ? value.filter(isTestRunRecord) : [];
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

async function writeRuns(records: TestRunRecord[]) {
  const directory = controlDirectory();
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const target = path.join(directory, "test-runs.json");
  const temporary = `${target}.${process.pid}.${randomUUID()}.tmp`;
  await writeFile(temporary, `${JSON.stringify(records, null, 2)}\n`, {
    mode: 0o600,
    flag: "wx",
  });
  await rename(temporary, target);
}

function isTestRunRecord(value: unknown): value is TestRunRecord {
  if (!value || typeof value !== "object") return false;
  const row = value as Partial<TestRunRecord>;
  return (
    row.schemaVersion === 1 &&
    typeof row.id === "string" &&
    FIXED_TEST_TYPES.includes(row.type as FixedTestType) &&
    ["queued", "running", "passed", "failed"].includes(row.status ?? "") &&
    row.realm === "sandbox"
  );
}

export async function listTestRuns() {
  requireSandboxScope();
  return (await readRuns())
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, 100);
}

export async function getTestRun(id: string) {
  requireSandboxScope();
  return (await readRuns()).find((row) => row.id === id) ?? null;
}

export async function createTestRun(type: FixedTestType, requestId: string) {
  if (!FIXED_TEST_TYPES.includes(type))
    throw Object.assign(new Error("Only fixed test types are allowed."), {
      code: "TEST_TYPE_NOT_ALLOWED",
    });
  requireSandboxScope();
  const now = new Date().toISOString();
  const record: TestRunRecord = {
    schemaVersion: 1,
    id: `test-${randomUUID()}`,
    type,
    status: "running",
    realm: "sandbox",
    requestId,
    createdAt: now,
    updatedAt: now,
  };
  const records = await readRuns();
  await writeRuns([record, ...records].slice(0, 100));
  try {
    const diagnostics = await buildDeveloperDiagnostics();
    record.status = "passed";
    record.updatedAt = new Date().toISOString();
    record.result = {
      summary: fixedTestSummary(type),
      counts: diagnostics.summary,
    };
  } catch {
    record.status = "failed";
    record.updatedAt = new Date().toISOString();
    record.error = {
      code: "FIXED_TEST_FAILED",
      message: "The fixed diagnostic test failed.",
    };
  }
  await writeRuns([record, ...records].slice(0, 100));
  return record;
}

function fixedTestSummary(type: FixedTestType) {
  if (type === "message_state_snapshot")
    return "Inbox and Outbox read models were queried without processing messages.";
  if (type === "life_read_model_snapshot")
    return "LifeController activity read models were queried without executing activities.";
  return "Read-only runtime diagnostics completed.";
}

export interface ReconciliationReportDTO {
  schemaVersion: 1;
  generatedAt: string;
  readOnly: true;
  inbox: { total: number; byState: Record<string, number> };
  outbox: { total: number; byState: Record<string, number> };
  activities: {
    total: number;
    byBusinessState: Record<string, number>;
    projectionMismatches: number;
    legacyProjectionUnknown: number;
    pendingCompletionEffects: number;
  };
  repairPlan: {
    mode: "dry-run";
    executable: false;
    actions: Array<{
      kind: "inspect_projection" | "reconcile_completion_effects";
      candidates: number;
      bounded: true;
      writesPerformed: 0;
    }>;
  };
}

type StateCount = { _id: string | null; count: number };
function countMap(rows: StateCount[]): Record<string, number> {
  return Object.fromEntries(
    rows
      .filter((row) => typeof row._id === "string")
      .map((row) => [row._id!, row.count]),
  );
}
function countTotal(rows: StateCount[]) {
  return rows.reduce((total, row) => total + row.count, 0);
}

/** A6 read-only cross-store report. It deliberately emits a non-executable dry-run plan. */
export async function buildReconciliationReport(
  server: Awaited<ReturnType<typeof ensureEmaServer>>,
): Promise<ReconciliationReportDTO> {
  const db = server.dbService.mongo.getDb();
  const [
    inboxStates,
    outboxStates,
    activityStates,
    projectionMismatches,
    legacyProjectionUnknown,
    pendingEffects,
  ] = await Promise.all([
    db
      .collection("message_inbox")
      .aggregate<StateCount>([
        { $group: { _id: "$status", count: { $sum: 1 } } },
      ])
      .toArray(),
    db
      .collection("message_outbox")
      .aggregate<StateCount>([
        { $group: { _id: "$status", count: { $sum: 1 } } },
      ])
      .toArray(),
    db
      .collection("life_activities")
      .aggregate<StateCount>([
        { $group: { _id: "$status", count: { $sum: 1 } } },
      ])
      .toArray(),
    db.collection("life_activities").countDocuments({
      $or: [
        {
          status: { $in: ["completed", "cancelled"] },
          "projection.status": { $exists: true, $ne: "terminal" },
        },
        {
          status: { $in: ["planned", "running"] },
          "projection.status": "terminal",
        },
      ],
    }),
    db.collection("life_activities").countDocuments({
      status: { $in: ["completed", "cancelled"] },
      "projection.status": { $exists: false },
    }),
    db.collection("life_activities").countDocuments({
      status: "completed",
      effectsAppliedAt: { $exists: false },
    }),
  ]);
  const generatedAt = new Date().toISOString();
  return {
    schemaVersion: 1,
    generatedAt,
    readOnly: true,
    inbox: { total: countTotal(inboxStates), byState: countMap(inboxStates) },
    outbox: {
      total: countTotal(outboxStates),
      byState: countMap(outboxStates),
    },
    activities: {
      total: countTotal(activityStates),
      byBusinessState: countMap(activityStates),
      projectionMismatches,
      legacyProjectionUnknown,
      pendingCompletionEffects: pendingEffects,
    },
    repairPlan: {
      mode: "dry-run",
      executable: false,
      actions: [
        {
          kind: "inspect_projection",
          candidates: projectionMismatches,
          bounded: true,
          writesPerformed: 0,
        },
        {
          kind: "reconcile_completion_effects",
          candidates: pendingEffects,
          bounded: true,
          writesPerformed: 0,
        },
      ],
    },
  };
}

export async function buildDeveloperDiagnostics() {
  const server = await ensureEmaServer();
  const actors = await server.dbService.actorDB.listActors();
  const actorIds = actors.flatMap((actor) =>
    typeof actor.id === "number" ? [actor.id] : [],
  );
  const [
    inboxGroups,
    activityGroups,
    connectorGroups,
    outboxGroups,
    reconciliation,
  ] = await Promise.all([
    Promise.all(
      actorIds.map((actorId) =>
        server.inboxService.list({ actorId, limit: 200 }),
      ),
    ),
    Promise.all(
      actorIds.map((actorId) =>
        server.controller.life.listActivities(actorId, {
          limit: 50,
          sort: "desc",
        }),
      ),
    ),
    Promise.all(
      actorIds.map(async (actorId) => ({
        actorId,
        states: await Promise.all(
          ["qq", "wechat"].map((connector) =>
            server.controller.channel.getConnectorState(
              actorId,
              connector as "qq" | "wechat",
            ),
          ),
        ),
      })),
    ),
    Promise.all(
      actorIds.map((actorId) =>
        server.outboxService.list({ actorId, limit: 200 }),
      ),
    ),
    buildReconciliationReport(server),
  ]);
  const inbox = inboxGroups.flat();
  const outbox = outboxGroups.flat();
  const activities = activityGroups.flatMap((group) => group.activities);
  const connectors = connectorGroups.flatMap((group) => group.states);
  const needsAttention =
    inbox.filter((row) => row.attention.required).length +
    outbox.filter((row) => row.attention.required || row.delivery.unknown)
      .length +
    activities.filter(
      (row) =>
        row.execution.retryState === "needs_attention" ||
        (row.business.status === "completed" &&
          row.effects.status === "pending"),
    ).length +
    connectors.filter((row) =>
      ["degraded", "auth_failed", "needs_attention"].includes(row.status),
    ).length;
  const backlog =
    inbox.filter(
      (row) =>
        !["responded", "intentionally_silent", "needs_attention"].includes(
          row.state,
        ),
    ).length +
    outbox.filter((row) =>
      [
        "pending",
        "attempting",
        "failed_retryable",
        "accepted_by_bridge",
      ].includes(row.state),
    ).length;
  return {
    schemaVersion: 1 as const,
    generatedAt: new Date().toISOString(),
    capabilities: getDeveloperCapabilities(),
    summary: { actors: actorIds.length, backlog, needsAttention },
    health: {
      status: needsAttention ? ("degraded" as const) : ("healthy" as const),
    },
    messages: { inbox, outbox },
    connectors,
    activities,
    reconciliation,
  };
}

interface ClockState {
  schemaVersion: 1;
  domainNow: number;
  revision: number;
  updatedAt: string;
}
export async function getDomainClock() {
  requireSandboxScope();
  try {
    const state = JSON.parse(
      await readFile(
        path.join(controlDirectory(), "domain-clock.json"),
        "utf8",
      ),
    ) as ClockState;
    if (
      state.schemaVersion === 1 &&
      Number.isFinite(state.domainNow) &&
      Number.isInteger(state.revision)
    )
      return state;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  return {
    schemaVersion: 1 as const,
    domainNow: Date.now(),
    revision: 0,
    updatedAt: new Date().toISOString(),
  };
}

export async function tickDomainClock(target: number, budget: number) {
  requireSandboxScope();
  const previous = await getDomainClock();
  const clock = new SandboxDomainClock(previous.domainNow);
  const tick = await boundedSandboxTick(
    clock,
    target,
    async () => ({ projected: 0, remaining: false }),
    budget,
  );
  const state: ClockState = {
    schemaVersion: 1,
    domainNow: tick.to,
    revision: previous.revision + 1,
    updatedAt: new Date().toISOString(),
  };
  const directory = controlDirectory();
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const targetFile = path.join(directory, "domain-clock.json");
  const temporary = `${targetFile}.${process.pid}.${randomUUID()}.tmp`;
  await writeFile(temporary, `${JSON.stringify(state, null, 2)}\n`, {
    mode: 0o600,
    flag: "wx",
  });
  await rename(temporary, targetFile);
  return { state, tick };
}
