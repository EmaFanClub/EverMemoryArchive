import type { WorldClient } from "../src/world-client.js";
import { Hono } from "hono";
import * as penguin from "@prismshadow/penguin-core";
import { openScene, withHD0 } from "./hd0.js";
import { actorTools } from "./actor-tools.js";
import { ActorHost } from "../src/services/actor-host.js";
import { readSavedChat } from "../src/services/chat-session.js";
import { closeAllBudgetLedgers, getOrCreateBudgetLedgerForPersona } from "../src/services/budget-ledger.js";
import { assembleActorTurn } from "../src/studio-chat.js";
import { dirname } from "node:path";
import { parse, stringify } from "smol-toml";
import { existsSync, mkdtempSync, mkdirSync, readdirSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { beforeEach, afterEach, it, expect, vi } from "vitest";
import { EmaBudgetLedger } from "@prism-shadow/ema-budget";
import { hash } from "node:crypto";
import { readRuntimeCheckpoint } from "@prism-shadow/ema-penguin/runtime-lease.js";
import { PenguinServerLLMClient } from "@prism-shadow/ema-penguin/llm-client.js";
import { emptyMetrics } from "@prism-shadow/ema-penguin/pricing.js";
import type { EmaWorld } from "@prism-shadow/ema-world/interfaces.js";
import { updateEmaWorldConfig, updateEmaSensesSection } from "@prism-shadow/ema-penguin/project-write.js";
import { readLibraryPackage, installSkill } from "@prismshadow/penguin-core";
import { getAgentStateDir, resolveEmaConfig } from "../src/shared.js";
import { createUseEmaRoutes } from "../src/routes.js";
import { createSenseRuntime } from "../src/services/sense-runtime.js";
import { teacherCommand } from "../src/services/teacher-setup.js";

let dataRoot: string;
const caller = {
  isAdmin: true,
  userId: "owner",
  projectId: "default_project",
  agentId: "manager",
  sessionId: "s",
};
const worlds = new Map<string, Pick<EmaWorld, "setupStatus" | "setDefaultPersona"> & { binding: boolean }>();
let actor: Parameters<typeof teacherCommand>[1];
function mountActor() {
  type Status = ReturnType<NonNullable<typeof actor>["status"]>;
  const states = new Map<string, Status>();
  const change = async (id: string, enabled: boolean) => {
    const status: Status = enabled
      ? { state: "online", activity: "resting", attention: "ready", nextAt: 1770000000 }
      : { state: "paused" };
    states.set(id, status);
    return status;
  };
  const host = {
    create: vi.fn(change),
    status: vi.fn((id: string): Status => states.get(id) ?? { state: "unmanaged" }),
    setEnabled: vi.fn(change),
  };
  actor = host;
  return host;
}
const fetchMock = vi.fn<typeof fetch>();
const reload = vi.fn();
const cfg = () => resolveEmaConfig({ dataRoot });
function plantSkillCopy(id: string) {
  const dir = join(cfg().appDataDir, "agents", id, "agent_state", "skills", "ema-teacher");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "SKILL.md"), "fixture");
}
function expose(
  id: string,
  setupStatus?: EmaWorld["setupStatus"],
  setDefaultPersona?: EmaWorld["setDefaultPersona"],
) {
  worlds.set(id, { setupStatus, setDefaultPersona, binding: !!setDefaultPersona });
}
async function call(verb: string, id?: string, opts: Record<string, unknown> = {}, who = caller, installed?: ReturnType<typeof teacherCommand>) {
  const worldClient = {
    mounted: worlds,
    inspect: (id: string) => worlds.get(id)?.setupStatus?.(),
    bind: (id: string, persona: string | null) => worlds.get(id)?.setDefaultPersona?.(persona),
    router: { read: reload },
  } as unknown as WorldClient;
  const getTtsSynthesizer = () => createSenseRuntime(cfg().configPath).refreshSensesFromConfig();
  const command = installed ?? teacherCommand({ dataRoot, worldClient, getTtsSynthesizer }, actor);
  let action!: (...args: unknown[]) => Promise<void>;
  const flags = new Set<string>();
  let output = "",
    code = 0;
  const node = {
    argument() {
      return this;
    },
    option(flag: string) {
      flags.add(flag.split(" ")[0]);
      return this;
    },
    action(fn: typeof action) {
      action = fn;
    },
  };
  const stream = {
    write: (s: string) => {
      output += s;
    },
  };
  command.register(node as never, {
    caller: who,
    stdout: stream,
    stderr: stream,
    messages: { language: "en" },
    exit(n) {
      code = n;
    },
  });
  for (const flag of Object.keys(opts)) expect(flags).toContain("--" + flag.replace(/[A-Z]/g, c => "-" + c.toLowerCase()));
  await action(verb, id, opts);
  expect(output).not.toContain("ema-teacher-");
  expect(output).not.toContain("private-fixture");
  const result = JSON.parse(output);
  expect(code).toBe(result.ok ? 0 : 1);
  return result;
}
beforeEach(async () => {
  dataRoot = mkdtempSync(join(tmpdir(), "ema-teacher-"));
  const guide = readLibraryPackage(join(import.meta.dirname, "..")).skills.find(
    (skill) => skill.name === "ema-teacher",
  )!;
  expect(guide.version).toMatch(/^\d{4}\.\d{2}\.\d{2}\.\d+$/);
  expect(guide.description).toContain("penguin ema setup inspect");
  expect(guide.files?.["references/worlds.md"]).toContain("verify_delivery");
  expect(guide.files?.["references/room.md"]).toContain("pricing_missing");
  await installSkill(dataRoot, caller.projectId, caller.agentId, guide);
  reload.mockReset();
  vi.stubGlobal(
    "fetch",
    fetchMock.mockReset().mockImplementation(async (_, init) => {
      const { agentId } = JSON.parse(String(init?.body));
      // Penguin registration creates this file; EMA only attaches its tools to an existing agent.
      if (actor instanceof ActorHost && actor.actions.mcpUrl) {
        const state = getAgentStateDir(agentId, cfg());
        mkdirSync(state, { recursive: true });
        writeFileSync(join(state,"system_config.yaml"), "tools: { builtin: [] }\n", { flag:"wx" });
      }
      return Response.json({ agent: { agentId } }, { status: 201 });
    }),
  );
});
afterEach(() => {
  vi.restoreAllMocks();
  closeAllBudgetLedgers();
  actor = undefined;
  worlds.clear();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  rmSync(dataRoot, { recursive: true, force: true });
});

it("charges only the inspected companion's confirmed setup once, and preserves its ledger", async () => {
  const { personasDir, configPath } = cfg();
  updateEmaSensesSection(configPath, "tts", () => ({ provider: "minimax", api_key: "private-fixture" }));
  const dailyCostForSessions = vi.fn().mockResolvedValue([{ date: "2026-12-22", cost: 0.02 }]);
  const cmd = teacherCommand({
    dataRoot, getTtsSynthesizer: () => createSenseRuntime(configPath).refreshSensesFromConfig(),
  }, actor, { dailyCostForSessions });
  const run = (verb: string, id?: string, opts = {}, who = caller) => call(verb, id, opts, who, cmd);
  const clock = vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-12-22T04:00:00Z"));
  const tick = (ms = 1500) => clock.mockReturnValue(Date.now() + ms);
  try {
    const id = "river";
    const create = { name: "River", pause: true, confirm: true };
    await run("inspect");
    tick();
    await run("create", id, create);
    await run("inspect");
    tick();
    await run("create", id, create); // replay
    await run("create", "lake", { ...create, name: "Lake" });
    await run("inspect");
    await run("voice", id);
    await run("memory", id); // A read-only question must not claim the setup billing interval.
    tick();
    await run("voice", id, { select: "one", confirm: true });
    expect(dailyCostForSessions).toHaveBeenCalledTimes(2);
    expect(dailyCostForSessions.mock.calls[0]).toEqual([
      caller.projectId, [caller.sessionId], "2026-12-22T04:00:00.001Z", "2026-12-22T04:00:01.500Z",
    ]);
    await run("voice", id);
    tick();
    await run("voice", "lake", { select: "two", confirm: true }); // wrong actor
    await run("voice", id);
    tick();
    await run("voice", id, { select: "three", confirm: true }, { ...caller, sessionId: "other" });
    tick(121000);
    await run("voice", id, { select: "four", confirm: true }); // expired
    expect(dailyCostForSessions).toHaveBeenCalledTimes(2);
    closeAllBudgetLedgers();
    const ledger = getOrCreateBudgetLedgerForPersona(id, personasDir)!;
    const summary = ledger.getSummary();
    expect(summary.essential.todayBreakdown).toEqual([{ category: "teacher", count: 2, costUsd: 0.04 }]);
    expect(summary.leisure.todayUsd).toBe(0);
    expect(summary.essential.monthUsd).toBe(0.04);
    expect(JSON.stringify(summary.recentEntries)).not.toContain("private-fixture");
  } finally {
    clock.mockRestore();
    closeAllBudgetLedgers();
  }
});

it("does not invent Teacher charges or undo setup when pricing is unavailable", async () => {
  const host = mountActor();
  const dailyCostForSessions = vi.fn().mockRejectedValueOnce(Error("offline")).mockResolvedValue([]);
  const cmd = teacherCommand({ dataRoot }, host, { dailyCostForSessions });
  const run = (verb: string, id?: string, options = {}) => call(verb, id, options, caller, cmd);
  const clock = vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-12-22T15:59:59.800Z"));
  try {
    await run("inspect");
    clock.mockReturnValue(Date.parse("2026-12-22T15:59:59.900Z"));
    expect((await run("create", "river", { name: "River", confirm: true })).stage).toBe("ready");
    await run("actor", "river");
    clock.mockReturnValue(Date.parse("2026-12-22T16:00:00.200Z"));
    expect((await run("actor", "river", { pause: true, confirm: true })).stage).toBe("paused");
    expect(dailyCostForSessions.mock.calls.slice(1).map(c => c.slice(2))).toEqual([
      ["2026-12-22T15:59:59.901Z", "2026-12-22T15:59:59.999Z"],
      ["2026-12-22T16:00:00.000Z", "2026-12-22T16:00:00.200Z"],
    ]);
    expect(existsSync(join(cfg().personasDir, "river", "budget.sqlite"))).toBe(false);
  } finally {
    clock.mockRestore();
    closeAllBudgetLedgers();
  }
});

function studio(isAdmin = true, sessionVia = "desktop", deps: Parameters<typeof createUseEmaRoutes>[0] = {}) {
  const app = new Hono<{ Variables: { user: { isAdmin: boolean; userId: string }; sessionVia: string } }>();
  app.use("*", async (c, next) => {
    c.set("user", { isAdmin, userId: "owner" });
    c.set("sessionVia", sessionVia);
    await next();
  });
  return app.route("/api/plugins/@penguinharness/use-ema", createUseEmaRoutes({ dataRoot, ...deps }));
}

it("Studio companion settings read without acting, change only with consent and reject stale edits", async () => {
  const host = mountActor(), id = "quiet";
  await call("create", id, { name: "Reader", pause: true, confirm: true });
  fetchMock.mockClear();
  const { configPath } = cfg();
  updateEmaSensesSection(configPath, "tts", () => ({ provider: "minimax", api_key: "private-fixture" }));
  const app = studio(true, "password", {
    actors: { ...host, space: () => undefined, port: () => undefined },
    getTtsSynthesizer: () => createSenseRuntime(configPath).refreshSensesFromConfig(),
  });
  const root = "/api/plugins/@penguinharness/use-ema/persona/";
  const read = async (key: string) => (await app.request(root + key + "?id=" + id)).json();
  const write = (key: string, revision: string, change: object) => app.request(root + key, {
    method: "POST", headers: { "Content-Type": "application/json",
      "X-Ema-Edit": encodeURIComponent(JSON.stringify({ requestId: crypto.randomUUID() })) },
    body: JSON.stringify({ id, revision, confirm: true, ...change }),
  });
  for (const key of ["tone", "activity"]) {
    for (const other of [studio(false), studio(true, "token")])
      expect((await other.request(root + key + "?id=" + id)).status).toBe(403);
  }
  const tone = await read("tone"), activity = await read("activity");
  expect(tone.selected).toBeNull();
  expect(JSON.stringify(tone)).not.toContain("private-fixture");
  expect(activity.state).toBe("paused");
  expect((await write("activity", activity.revision, { enabled: true, confirm: false })).status).toBe(400);
  expect((await write("activity", activity.revision, { enabled: "true" })).status).toBe(400);
  const unchanged = await write("activity", activity.revision, { enabled: false });
  expect(unchanged.status).toBe(200);
  expect(unchanged.headers.has("X-Ema-Edit")).toBe(false);
  expect(host.setEnabled).not.toHaveBeenCalled();
  expect((await write("tone", tone.revision, { voice_id: "private-fixture" })).status).toBe(400);
  expect((await write("tone", tone.revision, { voice_id: "one", inherit: true })).status).toBe(400);
  const selected = await write("tone", tone.revision, { voice_id: "one" });
  expect(selected.status).toBe(200);
  expect(selected.headers.has("X-Ema-Edit")).toBe(true);
  expect((await call("voice", id)).selected).toBe("one");
  expect((await write("tone", tone.revision, { inherit: true })).status).toBe(409);
  expect((await write("tone", (await read("tone")).revision, { inherit: true })).status).toBe(200);
  expect((await read("tone")).selected).toBeNull();
  const resumed = await write("activity", activity.revision, { enabled: true });
  expect(resumed.status).toBe(200);
  expect(resumed.headers.has("X-Ema-Edit")).toBe(true);
  expect((await write("activity", activity.revision, { enabled: false })).status).toBe(409);
  expect((await write("activity", (await read("activity")).revision, { enabled: false })).status).toBe(200);
  expect(host.setEnabled.mock.calls).toEqual([[id, true], [id, false]]);
  expect(fetchMock).not.toHaveBeenCalled();
});

it("connects voice only through the admin UI, including on an empty installation, without ever auditioning", async () => {
  const root = "/api/plugins/@penguinharness/use-ema";
  const key = "private-fixture-voice";
  const setup = async (app: ReturnType<typeof studio>, action = "link", secret = key, revision?: string) => {
    const response = await app.request(root + "/settings/voice", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action, key: secret, revision }),
    });
    expect(await response.text()).not.toContain("private-fixture");
    return response.status;
  };
  for (const guest of [studio(false), studio(true, "token"), studio(true, "unknown")]) {
    expect(await setup(guest)).toBe(403);
    for (const target of ["/budget", "/api/budget/", "/budget/", "/api/settings/voice/"]) {
      expect((await guest.request(root + target, { method: "PUT" })).status).toBe(403);
    }
  }
  const app = studio(true, "password");
  const service = async () => (await app.request(root + "/settings/voice")).json();
  expect(await service()).toEqual({ service: "missing" });
  expect(await setup(app, "link", "bad key")).toBe(400);
  expect(await setup(app, "link", "a".repeat(5000))).toBe(413);
  expect(await setup(app)).toBe(200);
  const linked = await service();
  expect(linked).toEqual({ service: "linked", revision: expect.any(String) });
  expect(await setup(app, "link", "different-test-key")).toBe(409);
  const { configPath } = cfg();
  const senses = createSenseRuntime(configPath);
  expect(senses.refreshSensesFromConfig()).toMatchObject({ isConfigured: false, canSelectVoice: true });
  expect(await setup(app, "unlink", "")).toBe(409);
  expect(await setup(app, "unlink", "", linked.revision)).toBe(200);
  expect(await setup(app)).toBe(200);
  expect(await setup(app, "unlink", "", linked.revision)).toBe(409);
  expect(await setup(app, "unlink", "", (await service()).revision)).toBe(200);
  expect(senses.refreshSensesFromConfig()).toMatchObject({ canSelectVoice: false });
  updateEmaSensesSection(configPath, "tts", () => ({ provider: "minimax", api_key_file: "key-file", voice_id: "existing" }));
  const original = readFileSync(configPath);
  expect(await service()).toEqual({ service: "external" });
  for (const action of ["link", "unlink"]) expect(await setup(app, action)).toBe(409);
  expect(readFileSync(configPath)).toEqual(original);
  expect(fetchMock).not.toHaveBeenCalled();
});

it.each([true, false])("sets one Studio voice without audition (has default: %s)", async (hasDefault) => {
  const { configPath, personasDir } = cfg();
  const id = "reader";
  const opts = { select: "Chinese (Mandarin)_Test", confirm: true };
  const set = (flags: Record<string, unknown>) => call("voice", id, flags);
  for (const actor of [id, "other"]) {
    expect((await call("create", actor, { name: actor, pause: true, confirm: true })).ok).toBe(true);
    writeFileSync(join(personasDir, actor, "chat-session.json"), JSON.stringify({
      personaId: actor, messages: [{ id: "one", role: "companion", speaker: actor, text: "Hello." }],
    }));
  }
  fetchMock.mockClear();
  expect((await set(opts)).stage).toBe("not_configured");
  updateEmaSensesSection(configPath, "tts", () => ({
    provider: "minimax", api_key: "private-fixture", ...(hasDefault ? { voice_id: "default" } : {}),
  }));
  const original = readFileSync(configPath);
  expect((await call("voice", id, opts, { ...caller, isAdmin: false })).stage).toBe("access_denied");
  expect((await set({ select: opts.select })).stage).toBe("confirmation_required");
  expect((await set({ ...opts, inherit: true })).stage).toBe("invalid_request");
  expect((await set({ ...opts, select: "private-fixture" })).stage).toBe("invalid_voice");
  expect((await call("actor", id, opts)).stage).toBe("invalid_request");
  expect(await set({})).toMatchObject({ configured: hasDefault, canSelectVoice: true, selected: null });
  expect((await set(opts)).stage).toBe("selected");
  expect((await set(opts)).stage).toBe("unchanged");
  expect(await set({})).toMatchObject({ selected: opts.select, configured: true });
  expect(fetchMock).not.toHaveBeenCalled();

  fetchMock.mockImplementation(async () => Response.json({
    base_resp: { status_code: 0 }, data: { audio: "49443301020304050607" },
  }));
  const senses = createSenseRuntime(configPath);
  const app = createUseEmaRoutes({ dataRoot, getTtsSynthesizer: senses.refreshSensesFromConfig });
  for (const actor of [id, "other"]) {
    const response = await app.request("/api/plugins/@penguinharness/use-ema/persona/voice", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: actor, messageId: "one" }),
    });
    expect(response.status).toBe(actor === id || hasDefault ? 200 : 503);
  }
  expect(senses.senseRegistry.getPublicStatus().tts?.configured).toBe(hasDefault);
  expect(fetchMock.mock.calls.map(([, init]) => JSON.parse(String(init?.body)).voice_setting.voice_id))
    .toEqual(hasDefault ? [opts.select, "default"] : [opts.select]);
  expect((await set({ inherit: true })).stage).toBe("confirmation_required");
  expect((await set({ inherit: true, confirm: true })).stage).toBe("inherited");
  expect(await set({})).toMatchObject({ selected: null, configured: hasDefault });
  expect((await set(opts)).stage).toBe("selected");
  const file = join(personasDir, id, ".creation.json");
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), instance: crypto.randomUUID() }));
  expect(await set({})).toMatchObject({ selected: null, configured: hasDefault });
  expect(readFileSync(configPath)).toEqual(original);
  expect(fetchMock).toHaveBeenCalledTimes(hasDefault ? 2 : 1);
});

// A failed registration leaves an unpublished draft. A plain Studio request
// for the same persona must not silently drop its pause or confirmed cap.
async function retryQuiet(host: ReturnType<typeof mountActor>, input: Record<string, unknown>) {
  const app = studio(true, "desktop", {
    actors: { ...host, space: () => undefined, port: () => undefined },
  });
  fetchMock.mockResolvedValueOnce(Response.json({}, { status: 503 }));
  expect((await call("create", "quiet", input)).stage).toBe("registration_pending");
  const cross = await app.request("/api/plugins/@penguinharness/use-ema/persona/create", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ id: "quiet", name: input.name }),
  });
  expect(cross.status).toBe(409);
  return call("create", "quiet", input);
}

it("applies the approved allowance before the actor, shares it with Studio and leaves the other actor alone", async () => {
  const host = mountActor();
  const { configPath, personasDir } = cfg();
  const original = readFileSync(configPath);
  const before = vi.fn((id: string) => getOrCreateBudgetLedgerForPersona(id, personasDir)!.policy().leisureDailyCapUsd);
  host.create.mockImplementationOnce(async id => {
    expect(before(id)).toBe(0.0344); // ¥0.25 at 7.25, rounded down
    return { state: "online" };
  });
  const create = { name: "Quiet", dailyCny: "0.25", confirm: true };
  expect(await retryQuiet(host, create)).toMatchObject({ actor: { state: "online" } });
  expect(fetchMock).toHaveBeenCalledTimes(2); // one 503, one registration
  expect(host.create).toHaveBeenCalledOnce();
  expect(before).toHaveBeenCalledOnce();
  await call("create", "other", { name: "Other", pause: true, confirm: true });
  await call("create", "quiet", { ...create, dailyCny: "100" });
  const read = () => call("budget", "quiet");
  expect((await read()).leisure).toMatchObject({ dailyCny: 0.25, monthlyCny: 7.25 });
  const patch = { monthlyCny: "2.00", confirm: true };
  expect((await call("budget", "quiet", patch)).stage).toBe("saved");
  expect((await call("budget", "quiet", patch)).stage).toBe("unchanged");
  closeAllBudgetLedgers();
  const app = studio();
  const root = "/api/plugins/@penguinharness/use-ema/budget";
  const save = (personaId?: string) => app.request(root, {
    method: "PUT", headers: { "content-type": "application/json" },
    body: JSON.stringify({ personaId, policy: { leisureDailyCapUsd: 0 } }),
  });
  const response = await app.request(root + "?personaId=quiet");
  expect(await response.json()).toMatchObject({ summary: { policy: { leisureDailyCapUsd: 0.0344, leisureMonthlyCapUsd: 0.2758 } } });
  for (const id of [undefined, "", "../quiet", "absent"]) expect((await save(id)).status).toBeGreaterThanOrEqual(400);
  expect((await save("quiet")).status).toBe(200);
  expect((await read()).leisure).toMatchObject({ dailyCny: 0, monthlyCny: 2, dailyCapped: true });
  expect((await call("budget", "other")).leisure).toMatchObject({ dailyCny: 0.36, monthlyCny: 7.25 });
  expect(readFileSync(configPath)).toEqual(original);
});

it("keeps a published companion paused when its allowance cannot be saved", async () => {
  const host = mountActor();
  const input = { name: "Quiet", dailyCny: "0.01", confirm: true };
  const fail = vi.spyOn(EmaBudgetLedger.prototype, "updatePolicy").mockImplementationOnce(() => {
    throw Error("store unavailable");
  });
  try {
    expect(await call("create", "quiet", input)).toMatchObject({
      ok: false, stage: "budget_not_saved", actor: { state: "paused" },
    });
    expect(host.create).toHaveBeenCalledWith("quiet", false);
    expect(await call("create", "quiet", input)).toMatchObject({ replayed: true, actor: { state: "paused" } });
    expect(await call("budget", "quiet", { dailyCny: "0.01", confirm: true }))
      .toMatchObject({ stage: "saved", leisure: { dailyCny: 0.01 } });
    expect((await call("actor", "quiet")).actor.state).toBe("paused");
    expect(host.create).toHaveBeenCalledOnce();
    expect(host.setEnabled).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledOnce();
  } finally {
    fail.mockRestore();
  }
});

it("rejects invalid or unconfirmed allowances without creating a companion or starting the actor", async () => {
  const host = mountActor();
  for (const value of ["0.001", "", "-1", "72500.01", "1e2", "NaN", true])
    expect((await call("create", "no", { name: "No", dailyCny: value, confirm: true })).stage).toBe("invalid_cap");
  expect((await call("budget", "no", { dailyCny: "1" })).stage).toBe("confirmation_required");
  expect((await call("inspect", undefined, { dailyCny: "1" })).stage).toBe("invalid_request");
  expect((await call("budget", "no", { dailyCny: "1", confirm: true }, { ...caller, isAdmin: false })).stage).toBe("access_denied");
  expect(fetchMock).not.toHaveBeenCalled();
  expect(host.create).not.toHaveBeenCalled();
});

it("starts the actor only on first publication, reports each actor and keeps consent on replay", async () => {
  const host = mountActor();
  const opts = { name: "Reader", confirm: true };
  expect(await call("create", "Book-Worm", opts)).toMatchObject({
    ok: true,
    id: "book-worm",
    stage: "ready",
    replayed: false,
    actor: { state: "online" },
  });
  expect(await retryQuiet(host, { ...opts, pause: true })).toMatchObject({
    ok: true,
    actor: { state: "paused" },
  });
  expect(host.create.mock.calls).toEqual([
    ["book-worm", true],
    ["quiet", false],
  ]);
  expect(await call("create", "quiet", opts)).toMatchObject({
    replayed: true,
    actor: { state: "paused" },
  });
  expect(await call("create", "book-worm", { ...opts, pause: true })).toMatchObject({
    replayed: true,
    actor: { state: "online" },
  });
  const listing = await call("inspect");
  expect(listing).not.toHaveProperty("lifeStatus");
  expect(listing.personas).toEqual(
    expect.arrayContaining([
      { id: "quiet", name: "Reader", actor: { state: "paused" } },
      {
        id: "book-worm",
        name: "Reader",
        actor: { state: "online", activity: "resting", attention: "ready", nextAt: 1770000000 },
      },
    ]),
  );
  expect((await call("actor", "quiet")).actor).toEqual({ state: "paused" });
  expect(host.create).toHaveBeenCalledTimes(2);
  expect(host.setEnabled).not.toHaveBeenCalled();
  expect(fetchMock).toHaveBeenCalledTimes(3); // one 503, two distinct companions
});

it("requires a managed actor, authorized caller and explicit, unambiguous change", async () => {
  const host = mountActor();
  const opts = { name: "One", confirm: true };
  const pause = { pause: true, confirm: true };
  const resume = { resume: true, confirm: true };
  for (const [verb, args] of [
    ["create", { ...opts, resume: true }],
    ["create", { ...opts, persona: "other" }],
    ["inspect", pause],
    ["bind", { persona: "first", ...pause }],
    ["actor", { ...pause, resume: true }],
    ["actor", { ...resume, name: "Other" }],
    ["actor", { ...pause, persona: "other" }],
  ] as const)
    expect((await call(verb, "first", args)).stage).toBe("invalid_request");
  expect(fetchMock).not.toHaveBeenCalled();
  expect(host.create).not.toHaveBeenCalled();
  expect(host.setEnabled).not.toHaveBeenCalled();
  await call("create", "first", opts);
  expect((await call("actor", "missing", resume)).ok).toBe(false);
  expect((await call("actor", "first", { pause: true })).stage).toBe("confirmation_required");
  expect((await call("actor", "first", { resume: true })).stage).toBe("confirmation_required");
  expect((await call("actor", "first", pause, { ...caller, isAdmin: false })).stage).toBe(
    "access_denied",
  );
  expect(host.status).not.toHaveBeenCalled();
  host.status.mockReturnValueOnce({ state: "unmanaged" });
  expect(await call("actor", "first", resume)).toMatchObject({
    ok: false,
    actor: { state: "unmanaged" },
  });
  expect(host.setEnabled).not.toHaveBeenCalled();
  expect(await call("actor", "first", pause)).toMatchObject({ ok: true, actor: { state: "paused" } });
  expect(await call("actor", "first", resume)).toMatchObject({
    ok: true,
    actor: { state: "online" },
  });
  expect(host.setEnabled.mock.calls).toEqual([
    ["first", false],
    ["first", true],
  ]);
  host.setEnabled.mockResolvedValueOnce({ state: "offline", reason: "budget_limit" });
  expect(await call("actor", "first", resume)).toMatchObject({
    ok: false,
    actor: { state: "offline", reason: "budget_limit" },
  });
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it("reports missing or disconnected the actor independently of persona publication, without private diagnostics", async () => {
  const opts = { name: "Example", confirm: true };
  const absent = { state: "offline", reason: "host_missing" };
  expect(await call("create", "legacy", opts)).toMatchObject({ ok: true, actor: absent });
  expect((await call("inspect")).personas[0].actor).toEqual(absent);
  expect(await call("actor", "legacy", { resume: true, confirm: true })).toMatchObject({
    ok: false,
    actor: absent,
  });
  const host = mountActor();
  expect(await call("create", "legacy", opts)).toMatchObject({
    replayed: true,
    actor: { state: "unmanaged" },
  });
  fetchMock.mockResolvedValueOnce(Response.json({}, { status: 503 }));
  expect((await call("create", "new-user", opts)).stage).toBe("registration_pending");
  expect(host.create).not.toHaveBeenCalled();
  host.create.mockRejectedValueOnce(Error("private-fixture"));
  expect(await call("create", "new-user", opts)).toMatchObject({
    ok: true,
    stage: "ready",
    actor: { state: "offline", reason: "disconnected" },
  });
  host.status.mockImplementationOnce(() => ({
    state: "offline",
    reason: "pricing_missing",
    extra: "private-fixture",
  }));
  expect((await call("actor", "new-user")).actor).toEqual({
    state: "offline",
    reason: "pricing_missing",
  });
  host.status.mockImplementationOnce(() => {
    throw Error("private-fixture");
  });
  expect(await call("actor", "new-user", { resume: true, confirm: true })).toMatchObject({
    ok: false,
    actor: { state: "offline", reason: "disconnected" },
  });
  expect(host.setEnabled).not.toHaveBeenCalled();
  expect(host.create).toHaveBeenCalledTimes(1);
});

it("requires the correct project, installed management skill, authority and confirmation; never grants a companion teacher access", async () => {
  const opts = { name: "Example", confirm: true };
  for (const override of [
    { projectId: "other" },
    { isAdmin: false },
    { agentId: "other" },
    { agentId: "system_agent" },
  ]) {
    expect(await call("create", "test-role", opts, { ...caller, ...override })).toMatchObject({
      stage: "access_denied",
    });
  }
  expect(await call("create", "test-role", { name: "Example" })).toMatchObject({
    stage: "confirmation_required",
  });
  expect(fetchMock).not.toHaveBeenCalled();
  expect(await call("create", "test-role", opts)).toMatchObject({
    stage: "ready",
    replayed: false,
  });
  expect(await call("create", "test-role", opts)).toMatchObject({ stage: "ready", replayed: true });
  expect(await call("create", "test-role", { ...opts, name: "Other" })).toMatchObject({
    stage: "conflict",
  });
  expect(fetchMock).toHaveBeenCalledTimes(1);
  const skills = join(cfg().appDataDir, "agents/test_role/agent_state/skills");
  expect(existsSync(join(skills, "ema-world/SKILL.md"))).toBe(true);
  expect(existsSync(join(skills, "ema-teacher"))).toBe(false);
  plantSkillCopy("test_role");
  expect(await call("inspect", undefined, {}, { ...caller, agentId: "test_role" })).toMatchObject({
    stage: "access_denied",
  });
});

it("discovers an unrelated adapter; loading, setup and connectivity are independent and never imply delivery", async () => {
  updateEmaWorldConfig(cfg().configPath, (w) => {
    w.installed = ["qqbot"];
  });
  expect((await call("inspect", "qqbot")).worlds).toEqual([
    { id: "qqbot", mounted: false, next: "check_plugin" },
  ]);
  expose("bare");
  expose("failed", () => {
    throw Error("private-fixture");
  });
  expose("example", () => ({
    configured: true,
    connection: "waiting",
    private: "private-fixture",
  }));
  expect((await call("inspect")).worlds.map((x: { next: string }) => x.next)).toEqual([
    "manual_setup",
    "check_adapter",
    "check_connection",
  ]);
  expose("example", () => ({ configured: false, connection: "disabled" }));
  expect((await call("inspect", "example")).worlds[0].next).toBe("configure");
  expose("storage", () => ({ configured: true, connection: "ready" }));
  expect((await call("inspect", "storage")).worlds[0].next).toBe("manual_setup");
  expect(fetchMock).not.toHaveBeenCalled();
  expect(reload).not.toHaveBeenCalled();
});

it("checks saved AND active default, refuses a silent takeover and never resends on replay", async () => {
  let active: string | null = null;
  expose(
    "qqbot",
    () => ({
      configured: true,
      connection: "ready",
      defaultBinding: { personaId: active, hasOverrides: true },
      lastInboundSummary: "private-fixture",
    }),
    reload,
  );
  expect((await call("inspect", "qqbot")).worlds[0].next).toBe("create_persona");
  for (const id of ["first", "second"]) await call("create", id, { name: id, confirm: true });
  expect((await call("inspect", "qqbot")).worlds[0].next).toBe("choose_persona");
  const before = readFileSync(cfg().configPath);
  expect((await call("bind", "qqbot", { persona: "first" })).stage).toBe("confirmation_required");
  expect(readFileSync(cfg().configPath)).toEqual(before);
  // The adapter acknowledges the setter without reflecting the new state.
  const bind = (persona: string) => call("bind", "qqbot", { persona, confirm: true });
  expect(await bind("first")).toMatchObject({
    ok: false,
    stage: "binding_unverified",
    world: { saved: "first", active: null, next: "review_binding" },
  });
  expect((await bind("second")).ok).toBe(false);
  active = "first";
  expect(await bind("first")).toMatchObject({
    ok: true,
    stage: "unchanged",
    world: { hasOverrides: true, next: "verify_delivery" },
  });
  expect((await bind("second")).ok).toBe(false);
  expect(reload).toHaveBeenCalledTimes(1);
  expect(cfg().world.bindings?.qqbot).toBe("first");
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

it("binds via the existing configuration path and verifies the live adapter", async () => {
  await call("create", "first", { name: "One", confirm: true });
  let active: string | null = null;
  const status = () => ({
    configured: true,
    connection: "ready" as const,
    defaultBinding: { personaId: active, hasOverrides: false },
  });
  expose("sample", status);
  expect((await call("bind", "sample", { persona: "first", confirm: true })).ok).toBe(false);
  expect(cfg().world.bindings?.sample).toBeUndefined();
  expose("sample", () => { worlds.delete("sample"); return status(); }, reload);
  expect((await call("bind", "sample", { persona: "first", confirm: true })).ok).toBe(false);
  expect(cfg().world.bindings?.sample).toBeUndefined();
  reload.mockImplementation((id) => {
    active = id;
  });
  expose("sample", status, reload);
  expect(await call("bind", "sample", { persona: "first", confirm: true })).toMatchObject({
    ok: true,
    stage: "bound",
    world: { active: "first", saved: "first", next: "verify_delivery" },
  });
  expect(reload).toHaveBeenCalledTimes(1);
});

it("ships the actor in the plugin, without a second runtime or model protocol", () => {
  const dist=join(import.meta.dirname,"../dist");
  expect(readdirSync(dist)).not.toContain("life-runtime");
  expect(readFileSync(join(dist,"index.js"),"utf8")).not.toMatch(/life-runtime|lifeUpdate|openLifeTurn/);
});

function offlineHost(request?: ConstructorParameters<typeof ActorHost>[3], releaseActor?: ConstructorParameters<typeof ActorHost>[5]) {
  const host = withHD0(new ActorHost(dataRoot, cfg(), openScene, request, undefined, releaseActor));
  host.actions.mcpUrl = () => "http://localhost:17001/api/ema/mcp";
  return host;
}

function offlineActor(perform: (tools: ReturnType<typeof actorTools>, input: string) => Promise<void>) {
  return vi.spyOn(PenguinServerLLMClient.prototype,"runInPersistentSession").mockImplementation(async (prompt,opts) => {
    const sessionId=opts!.sessionId??"fixture-session";
    const input=typeof prompt==="function" ? await prompt(sessionId) : prompt;
    opts!.beforeSubmit!(sessionId);
    opts!.onSubmitted?.();
    await perform(actorTools((actor as ActorHost).actions,sessionId,input),input);
    return { sessionId, createdNewSession:!opts!.sessionId,
      text:"", thinking:"", toolCallsCount:1, metrics:{
        ...emptyMetrics(),promptTokens:200,responseTokens:30,totalTokens:230,
      } };
  });
}

it("runs the published actor from Teacher without a room, resumes once and respects pause with an empty PATH", async () => {
  vi.stubEnv("PATH", "");
  const id = "demo-reader";
  const project = penguin.projectConfigPath(dataRoot, caller.projectId);
  const model = { provider: "custom", model_id: "offline-model" };
  const pricing = { unit: "usd_per_mtok", cache_write: 2, cache_read: 0.2, output: 10 };
  const home = join(dirname(cfg().configPath), "actors", id, "state");
  const movement = offlineActor(async (tools, input) => {
    expect(input).not.toMatch(/<OS>|<Action|intent=/);
    expect(input).toContain('<Event kind="clock"');
    expect(input).toMatch(/^here: \S+ \([^)]*\broom\b/m);
    expect(input).not.toMatch(/"seconds"|reach:|lifeUpdate|<Input>/);
    expect(await tools.act("room", "move", { object: "desk" })).toMatchObject({stage:"completed"});
  });
  const {calls}=movement.mock;
  let host = offlineHost();
  actor = host;
  const rival = offlineHost();
  const create = { name: "Test Reader", confirm: true };
  try {
    writeFileSync(project, stringify({ default_model: model, models: [{ ...model, pricing }] }));
    expect((await call("create", id, create)).actor).toMatchObject({ state: "online", attention: "ready" });
    expect((await call("create", id, create)).replayed).toBe(true);
    expect((await rival.setEnabled(id, true))).toEqual({ state: "offline", reason: "busy" });
    await vi.waitFor(() => expect(calls).toHaveLength(1), { timeout: 12000 });
    await movement.mock.results[0].value;
    await vi.waitFor(() => expect(host.port(id)?.body()).toMatchObject({current:{place:"desk"}}), { timeout: 12000 });
    expect(calls).toHaveLength(1);
    expect(calls[0][1]?.approvalMode).toBeUndefined();
    expect(calls[0][1]).toMatchObject({agentId:"demo_reader",modelId:"offline-model"});
    expect(getOrCreateBudgetLedgerForPersona(id, cfg().personasDir)!.listRecentEntries()).toMatchObject([
      { world: "hd0", costUsd: 0.0007, promptTokens: 200, responseTokens: 30 },
    ]);
    await host.dispose();
    const saved = readRuntimeCheckpoint(home)!;
    expect(saved.habitat).toMatchObject({at:"desk"});
    expect((await call("actor", id)).actor.state).toBe("offline");
    closeAllBudgetLedgers();
    host = offlineHost();
    actor = host;
    host.restore();
    await vi.waitFor(() => expect(host.status(id)).toMatchObject({
      state: "online", nextAt: saved.next, attention: "ready",
    }), { timeout: 4000 });
    const role = join(cfg().personasDir, id);
    const turn = () => assembleActorTurn(role, caller.projectId, "message", Date.now(),
      { root: host.space(id), snapshot: host.snapshot });
    expect(turn()?.context).toContain("desk");
    expect((await call("actor", id, { pause: true, confirm: true })).actor.state).toBe("paused");
    expect(readRuntimeCheckpoint(home)?.habitat).toEqual(saved.habitat);
    const paused = turn();
    expect(paused?.context).not.toContain('"current":');
    expect(paused?.context).toContain("+move");
    await host.dispose();
    const gate = Promise.withResolvers<void>();
    const release = vi.fn((_id: string, _instance: string) => gate.promise);
    host = offlineHost(undefined, release);
    actor = host;
    host.restore();
    expect((await call("create", id, create)).actor.state).toBe("paused");
    expect((await call("actor", id, { resume: true, confirm: true })).actor.nextAt).toBe(saved.next);
    await host.setEnabled(id, true);
    expect(release).not.toHaveBeenCalled();
    const { instance } = JSON.parse(readFileSync(join(home, "..", "owner.json"), "utf8"));
    const closing = host.setEnabled(id, false);
    const reopening = host.setEnabled(id, true);
    try {
      await vi.waitFor(() => expect(release).toHaveBeenCalledExactlyOnceWith(id, instance));
      expect(host.port(id)).toBeUndefined();
    } finally { gate.resolve(); }
    await closing;
    expect(await reopening).toMatchObject({ state: "online", nextAt: saved.next });
    expect(calls).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  } finally {
    await Promise.all([host.dispose(), rival.dispose()]);
    closeAllBudgetLedgers();
  }
}, 45000);

it("a separately granted Teacher resident uses the same first-turn device proof and single delivery", async () => {
  const id = "demo-contact";
  const model = { provider: "custom", model_id: "offline-model" };
  const pricing = { unit: "usd_per_mtok", cache_write: 2, cache_read: 0.2, output: 10 };
  writeFileSync(penguin.projectConfigPath(dataRoot, caller.projectId),
    stringify({ default_model: model, models: [{ ...model, pricing }] }));
  const channel = "qqbot:group:fixture";
  const live = { configured: true, gatewayState: "ready", defaultPersona: id, appId: "123", proactiveGroupPermissions: [] };
  const seen: string[] = [];
  const sent: unknown[] = [];
  const request = async (path: string, init: RequestInit) => {
    seen.push(init.method + " " + path);
    if (init.method === "GET") return live;
    sent.push(JSON.parse(String(init.body)));
    return { ok: true, channelId: channel, result: { id: "fixture-ack" } };
  };
  const message = "一起去听弦乐吗？";
  let cold = "";
  const replyMock = offlineActor(async (tools, input) => {
    cold = input;
    const phone = tools.target(/用手机在 QQ 群里说话/);
    expect(await tools.post([message], phone)).toMatchObject({stage:"queued"});
  });
  const host = offlineHost(request);
  actor = host;
  try {
    const path = cfg().configPath, dir = join(dirname(path), "actors", id);
    expect((await call("create", id, { name:"Demo", confirm:true })).actor.state).toBe("online");
    await host.setEnabled(id, false);
    expect(seen).toEqual([]);
    const raw = parse(readFileSync(path, "utf8")) as any;
    raw.world = { ...raw.world, bindings: { qqbot: id }, qqbot: {
      default_persona: id, app_id: "123", observer_groups:["77"], observer_group_map:{fixture:"77"} } };
    raw.activities = { personas: { [id]: {world:"qqbot", channel_id:channel, allow_route_drift:false, initiative:"outgoing"} } };
    writeFileSync(path, stringify(raw));
    const { contact } = await import("../../ema-world-qqbot/src/contact.js");
    host.local = world => world === "qqbot" ? { contact } : undefined;
    const { routeFor } = await import("../../ema-world-qqbot/src/delivery.ts");
    const { instance } = JSON.parse(readFileSync(join(dir, "owner.json"),"utf8"));
    const { pin } = routeFor(id, raw, live)!;
    writeFileSync(join(dir, "outside-grant.json"), JSON.stringify({actor:id,instance,pin,anytime:true}), {mode:0o600});
    const persona = join(cfg().personasDir,id), archive = join(persona,"chat-session.json");
    const savedChat = () => readSavedChat(id,cfg().personasDir)!;
    const at = new Date().toISOString();
    writeFileSync(archive, JSON.stringify({personaId:id,agentId:"demo_contact",worldRouteSessionId:"old-world",
      updatedAt:at,messages:[
        {id:"q1",role:"user",world:"qqbot",channel,text:"以后叫我阿南吧",speaker:"player",at},
        {id:"q2",role:"companion",world:"qqbot",channel,text:"好呀，阿南",speaker:id,at},
        {id:"s1",role:"user",world:"studio",channel:"studio:chat",senderId:"player",speaker:"player",text:"private-text",at},
        {id:"s2",role:"companion",world:"studio",channel:"studio:chat",speaker:id,text:"private-reply",os:"raw-os",at},
        {id:"q3",role:"companion",world:"qqbot",channel,speaker:"someone-else",text:"foreign-reply",at},
        {id:"s3",role:"user",world:"studio",channel:"studio:chat",senderId:"player",speaker:"player",text:"orphan-input",at},
      ]}));
    writeFileSync(join(persona,"cognitive-state.json"),JSON.stringify({agentId:"demo_contact",memoryIndex:[
      {scope:channel,sceneId:"a",summary:"我答应了叫她阿南。"},
      {scope:channel+"other",sceneId:"b",summary:"other-channel"},
      {scope:"studio:chat",sceneId:"c",summary:"private-scene"},
      {sceneId:"d",summary:"unscoped-scene"},
    ]}));
    vi.useFakeTimers({ now: Date.now() });
    expect((await host.setEnabled(id, true)).state).toBe("online");
    await vi.advanceTimersByTimeAsync(6000);
    await vi.waitFor(() => expect(host.status(id).attention).not.toBe("deciding"), {timeout:12000});
    expect(replyMock).toHaveBeenCalledOnce();
    await replyMock.mock.results[0].value;
    const [,options] = replyMock.mock.calls[0];
    expect(options).toMatchObject({agentId:"demo_contact"});
    expect(options?.sessionId).toBeUndefined(); // no verified actor binding on the legacy transport
    expect(cold).toContain("对方欢迎你主动来聊天。");
    expect(cold).toContain("我答应了叫她阿南。");
    expect(cold).toContain("以后叫我阿南吧");
    // Her own history can inform the decision. It is neither a new input nor a delivery.
    const contexts = Array.from(cold.matchAll(/<ActorContext>(.*?)<\/ActorContext>/gs), m => JSON.parse(m[1]));
    expect(contexts).toHaveLength(2);
    const [history, scene] = contexts;
    expect(history.dialogue[0]).toEqual([expect.stringContaining("qqbot"),"","以后叫我阿南吧"]);
    expect(history.dialogue[1].slice(1)).toEqual(["","","好呀，阿南"]);
    expect(history.dialogue.at(-1)).toEqual([expect.stringContaining("studio"),"","private-text","private-reply"]);
    expect(cold).toContain("private-scene");
    expect(cold).toContain("other-channel");
    expect(cold).toContain("<Observation>");
    expect(history.current).toBeUndefined();
    expect(scene.current).toBeDefined();
    expect(scene.dialogue).toBeUndefined();
    expect(cold).not.toMatch(/raw-os|foreign-reply|orphan-input|unscoped-scene|<Input\b/);
    expect(cold).not.toContain(pin);
    expect(sent).toEqual([]);
    expect(savedChat().messages).toHaveLength(6);
    await vi.advanceTimersByTimeAsync(13000);
    expect(seen).toEqual(["GET /world/qqbot/status","GET /world/qqbot/status","POST /world/qqbot/actions/message.post"]);
    expect(sent).toEqual([{ channelId: channel, content: message, proactive: true }]);
    await host.setEnabled(id, false);
    const saved = readRuntimeCheckpoint(join(dir, "state"))!;
    expect(saved.outbound).toBeNull();
    expect(saved).not.toHaveProperty("course");
    expect(JSON.stringify(saved)).not.toContain(message);
    await host.setEnabled(id, true);
    await vi.advanceTimersByTimeAsync(20000);
    expect(seen).toHaveLength(3);
    expect(savedChat().messages).toHaveLength(7);
    expect(savedChat().messages.at(-1)).toMatchObject({world:"qqbot",channel,role:"companion",text:message});
    expect(savedChat()).not.toHaveProperty("worldRouteSessionId");
    expect(savedChat().actorSession?.handle).toBe("fixture-session");
    expect(replyMock).toHaveBeenCalledOnce();
  } finally {
    await host.dispose();
    vi.useRealTimers();
    closeAllBudgetLedgers();
  }
}, 30000);

it("honours an existing archive grant without enrolling a new actor under the retired root",async()=>{
  mountActor();
  const prior="prior", fresh="fresh", root=dirname(cfg().configPath);
  for (const id of [prior,fresh]) expect((await call("create",id,{name:id,confirm:true})).ok).toBe(true);
  const old=join(root,"life",prior), home=join(old,"state"), role=join(cfg().personasDir,prior);
  const key=hash("sha256", role), grant=join(old,"spaces",key);
  const {instance}=JSON.parse(readFileSync(join(role,".creation.json"),"utf8"));
  mkdirSync(home,{recursive:true,mode:0o700});
  mkdirSync(grant,{recursive:true,mode:0o700});
  writeFileSync(join(old,"owner.json"),JSON.stringify({instance,enabled:false}),{mode:0o600});
  writeFileSync(join(grant,"grant.json"),JSON.stringify({v:1,key,actor:prior,space:"studio:chat",
    project:caller.projectId,source:hash("sha256", home)}),{mode:0o600});
  const host=new ActorHost(dataRoot,cfg(),openScene);
  try {
    host.restore();
    expect(host.status(prior)).toEqual({state:"paused"});
    expect(host.space(prior)).toBe(join(old,"spaces"));
    expect(await host.create(fresh,false)).toEqual({state:"paused"});
    expect(host.space(fresh)).toBe(join(root,"actors",fresh,"spaces"));
    expect(readdirSync(join(root,"life"))).toEqual([prior]);
    expect(readdirSync(join(root,"actors"))).toEqual([fresh]);
  } finally { await host.dispose(); }
});

it("keeps the published companion, refuses unpriced calls and rejects stale identity on restart", async () => {
  const boot = () => new ActorHost(dataRoot, cfg(), openScene);
  const project = penguin.projectConfigPath(dataRoot, caller.projectId);
  const id = "demo-offline";
  const model = { provider: "custom", model_id: "offline-model" };
  writeFileSync(project, stringify({ default_model: model, models: [model] }));
  const host = boot();
  actor = host;
  const opts = { name: "Offline", confirm: true };
  const meter = vi.spyOn(await import("../src/services/budget-ledger.js"), "leisureMeter");
  const reply = offlineActor(async () => {});
  vi.useFakeTimers();
  try {
    expect(await call("create", id, opts)).toMatchObject({
      stage: "ready", actor: { state: "online", attention: "ready" },
    });
    expect(meter).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(meter).toHaveBeenCalledOnce();
    await expect(meter.mock.results[0].value).rejects.toThrow("pricing_missing");
    expect((await call("actor", id)).actor).toMatchObject({
      state: "online", attention: "deferred", reason: "setup",
    });
    await vi.advanceTimersByTimeAsync(300_000);
    expect(meter).toHaveBeenCalledTimes(2);
    await expect(meter.mock.results[1].value).rejects.toThrow("pricing_missing");
    expect(reply).not.toHaveBeenCalled();
    expect(existsSync(join(cfg().personasDir, id, "budget.sqlite"))).toBe(false);
    await host.dispose();
    const file = join(cfg().personasDir, id, ".creation.json");
    writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), instance: crypto.randomUUID() }));
    const next = boot();
    actor = next;
    next.restore();
    expect((await call("actor", id)).actor).toEqual({ state: "offline", reason: "invalid_binding" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(existsSync(join(cfg().personasDir, id, "budget.sqlite"))).toBe(false);
    await next.dispose();
  } finally {
    await host.dispose();
    vi.useRealTimers();
  }
});

it("reports only this companion's live memory totals without starting or charging anything", async () => {
  const id = "river", role = join(cfg().personasDir, id);
  mkdirSync(role, { recursive: true });
  const host = mountActor(), read = vi.fn(), dailyCostForSessions = vi.fn();
  const cmd = teacherCommand({ dataRoot }, host, { dailyCostForSessions }, read);
  const query = (target?: string, opts = {}, who = caller) => call("memory", target, opts, who, cmd);
  for (const override of [{ isAdmin: false }, { projectId: "other" }, { agentId: "other" }])
    expect((await query(id, {}, { ...caller, ...override })).stage).toBe("access_denied");
  for (const opts of [{ confirm: true }, { pause: true }, { persona: "other" }, { dailyCny: "1" }])
    expect((await query(id, opts)).stage).toBe("invalid_request");
  expect((await query()).stage).toBe("invalid_request");
  expect((await query("missing")).stage).toBe("invalid_request");
  expect((await query("../river")).stage).toBe("invalid_id");
  expect(read).not.toHaveBeenCalled();
  expect(await query(id)).toEqual({ ok: true, available: false });
  const status = { running: false, indexBytes: 900, activeL0Count: 2, l1Count: 1,
    routeSessionId: "private-fixture", agentId: "private-fixture", lastD0: null, lastD1: null };
  const current = { ok: true, available: true, running: false, indexBytes: 900, scenes: 2, periods: 1 };
  read.mockReturnValueOnce(status);
  expect(await query(id)).toEqual(current);
  for (const accepted of [true, false]) {
    const bytesAfter = accepted ? 900 : 1200;
    read.mockReturnValueOnce({ ...status, indexBytes: bytesAfter,
      lastD0: { status: accepted ? "committed" : "rejected_invalid_output", archivedTurnsCount: 4, summary: "private-fixture" },
      lastD1: { accepted, bytesBefore: 1200, bytesAfter, rejectReason: "private-fixture" } });
    expect(await query(id)).toEqual({ ...current, indexBytes: bytesAfter,
      lastConsolidation: { committed: accepted, turns: 4 },
      lastCompression: { accepted, bytesBefore: 1200, bytesAfter } });
  }
  read.mockReturnValueOnce({ ...status, indexBytes: "private-fixture" })
    .mockImplementationOnce(() => { throw Error("private-fixture"); });
  for (let n = 0; n < 2; n++) expect(await query(id)).toEqual({ ok: false, stage: "setup_failed" });
  expect(read.mock.calls).toEqual(Array(6).fill([id]));
  expect(host.status).not.toHaveBeenCalled();
  expect(host.create).not.toHaveBeenCalled();
  expect(dailyCostForSessions).not.toHaveBeenCalled();
  expect(fetchMock).not.toHaveBeenCalled();
  expect(readdirSync(role)).toEqual([]);
});
