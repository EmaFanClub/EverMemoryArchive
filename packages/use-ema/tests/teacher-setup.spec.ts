import * as penguin from "@prismshadow/penguin-core";
import { penguinCore, planner } from "../src/services/life-model.js";
import { LifeHost } from "../src/services/life-host.js";
import { closeAllBudgetLedgers, getOrCreateBudgetLedgerForPersona } from "../src/services/budget-ledger.js";
import { assembleActorTurn } from "../src/studio-chat.js";
import { dirname } from "node:path";
import { parse, stringify } from "smol-toml";
import { existsSync, mkdtempSync, mkdirSync, readdirSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { beforeEach, afterEach, it, expect, vi } from "vitest";
import {
  type EmaWorld,
  type SharedWorldHub,
  updateEmaWorldConfig,
} from "@prism-shadow/EverMemoryArchive";
import { readLibraryPackage, installSkill } from "@prismshadow/penguin-core";
import { resolveEmaConfig } from "../src/shared.js";
import { teacherCommand } from "../src/services/teacher-setup.js";

let dataRoot: string;
const caller = {
  isAdmin: true,
  userId: "owner",
  projectId: "default_project",
  agentId: "manager",
  sessionId: "s",
};
const worlds = new Map<string, EmaWorld>();
let life: Parameters<typeof teacherCommand>[2];
function mountLife() {
  type Status = ReturnType<NonNullable<typeof life>["status"]>;
  const states = new Map<string, Status>();
  const change = async (id: string, enabled: boolean) => {
    const status: Status = enabled
      ? { state: "online", activity: "resting", planner: "ready", nextAt: 1770000000 }
      : { state: "paused" };
    states.set(id, status);
    return status;
  };
  const host = {
    create: vi.fn(change),
    status: vi.fn((id: string): Status => states.get(id) ?? { state: "unmanaged" }),
    setEnabled: vi.fn(change),
  };
  life = host;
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
  worlds.set(id, { setupStatus, setDefaultPersona } as EmaWorld);
}
async function call(verb: string, id?: string, opts: Record<string, unknown> = {}, who = caller) {
  const worldHub = {
    registry: { get: (id: string) => worlds.get(id) },
    router: { read: reload },
  } as unknown as SharedWorldHub;
  const command = teacherCommand({ dataRoot, worldHub }, worlds, life);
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
  for (const flag of Object.keys(opts)) expect(flags).toContain("--" + flag);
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
      return Response.json({ agent: { agentId } }, { status: 201 });
    }),
  );
});
afterEach(() => {
  life = undefined;
  worlds.clear();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  rmSync(dataRoot, { recursive: true, force: true });
});

it("starts Life only on first publication, reports each actor and keeps consent on replay", async () => {
  const host = mountLife();
  const opts = { name: "Reader", confirm: true };
  expect(await call("create", "Book-Worm", opts)).toMatchObject({
    ok: true,
    id: "book-worm",
    stage: "ready",
    replayed: false,
    life: { state: "online" },
  });
  expect(await call("create", "quiet", { ...opts, pause: true })).toMatchObject({
    ok: true,
    life: { state: "paused" },
  });
  expect(host.create.mock.calls).toEqual([
    ["book-worm", true],
    ["quiet", false],
  ]);
  expect(await call("create", "quiet", opts)).toMatchObject({
    replayed: true,
    life: { state: "paused" },
  });
  expect(await call("create", "book-worm", { ...opts, pause: true })).toMatchObject({
    replayed: true,
    life: { state: "online" },
  });
  const listing = await call("inspect");
  expect(listing).not.toHaveProperty("lifeStatus");
  expect(listing.personas).toEqual(
    expect.arrayContaining([
      { id: "quiet", name: "Reader", life: { state: "paused" } },
      {
        id: "book-worm",
        name: "Reader",
        life: { state: "online", activity: "resting", planner: "ready", nextAt: 1770000000 },
      },
    ]),
  );
  expect((await call("life", "quiet")).life).toEqual({ state: "paused" });
  expect(host.create).toHaveBeenCalledTimes(2);
  expect(host.setEnabled).not.toHaveBeenCalled();
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

it("requires a managed actor, authorized caller and explicit, unambiguous change", async () => {
  const host = mountLife();
  const opts = { name: "One", confirm: true };
  const pause = { pause: true, confirm: true };
  const resume = { resume: true, confirm: true };
  for (const [verb, args] of [
    ["create", { ...opts, resume: true }],
    ["create", { ...opts, persona: "other" }],
    ["inspect", pause],
    ["bind", { persona: "first", ...pause }],
    ["life", { ...pause, resume: true }],
    ["life", { ...resume, name: "Other" }],
    ["life", { ...pause, persona: "other" }],
  ] as const)
    expect((await call(verb, "first", args)).stage).toBe("invalid_request");
  expect(fetchMock).not.toHaveBeenCalled();
  expect(host.create).not.toHaveBeenCalled();
  expect(host.setEnabled).not.toHaveBeenCalled();
  await call("create", "first", opts);
  expect((await call("life", "missing", resume)).ok).toBe(false);
  expect((await call("life", "first", { pause: true })).stage).toBe("confirmation_required");
  expect((await call("life", "first", { resume: true })).stage).toBe("confirmation_required");
  expect((await call("life", "first", pause, { ...caller, isAdmin: false })).stage).toBe(
    "access_denied",
  );
  expect(host.status).not.toHaveBeenCalled();
  host.status.mockReturnValueOnce({ state: "unmanaged" });
  expect(await call("life", "first", resume)).toMatchObject({
    ok: false,
    life: { state: "unmanaged" },
  });
  expect(host.setEnabled).not.toHaveBeenCalled();
  expect(await call("life", "first", pause)).toMatchObject({ ok: true, life: { state: "paused" } });
  expect(await call("life", "first", resume)).toMatchObject({
    ok: true,
    life: { state: "online" },
  });
  expect(host.setEnabled.mock.calls).toEqual([
    ["first", false],
    ["first", true],
  ]);
  host.setEnabled.mockResolvedValueOnce({ state: "offline", reason: "budget_limit" });
  expect(await call("life", "first", resume)).toMatchObject({
    ok: false,
    life: { state: "offline", reason: "budget_limit" },
  });
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it("reports missing or disconnected Life independently of persona publication, without private diagnostics", async () => {
  const opts = { name: "Example", confirm: true };
  const absent = { state: "offline", reason: "runtime_missing" };
  expect(await call("create", "legacy", opts)).toMatchObject({ ok: true, life: absent });
  expect((await call("inspect")).personas[0].life).toEqual(absent);
  expect(await call("life", "legacy", { resume: true, confirm: true })).toMatchObject({
    ok: false,
    life: absent,
  });
  const host = mountLife();
  expect(await call("create", "legacy", opts)).toMatchObject({
    replayed: true,
    life: { state: "unmanaged" },
  });
  fetchMock.mockResolvedValueOnce(Response.json({}, { status: 503 }));
  expect((await call("create", "new-user", opts)).stage).toBe("registration_pending");
  expect(host.create).not.toHaveBeenCalled();
  host.create.mockRejectedValueOnce(Error("private-fixture"));
  expect(await call("create", "new-user", opts)).toMatchObject({
    ok: true,
    stage: "ready",
    life: { state: "offline", reason: "disconnected" },
  });
  host.status.mockImplementationOnce(() => ({
    state: "offline",
    reason: "pricing_missing",
    extra: "private-fixture",
  }));
  expect((await call("life", "new-user")).life).toEqual({
    state: "offline",
    reason: "pricing_missing",
  });
  host.status.mockImplementationOnce(() => {
    throw Error("private-fixture");
  });
  expect(await call("life", "new-user", { resume: true, confirm: true })).toMatchObject({
    ok: false,
    life: { state: "offline", reason: "disconnected" },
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

it("ships the managed Life runtime without Python scripts", () => {
  const runtime = join(import.meta.dirname, "../dist/life-runtime");
  const files = readdirSync(runtime, { recursive: true });
  expect(files.filter((file) => /\.py$/i.test(file))).toEqual([]);
});

it("runs the shipped Life writer from Teacher without a room, resumes once and respects pause with an empty PATH", async () => {
  vi.stubEnv("PATH", "");
  const id = "demo-reader";
  const image = join(import.meta.dirname, "../dist/life-runtime/life");
  const project = penguin.projectConfigPath(dataRoot, caller.projectId);
  const model = { provider: "custom", model_id: "offline-model" };
  const pricing = { unit: "usd_per_mtok", cache_write: 2, cache_read: 0.2, output: 10 };
  const file = join(dirname(cfg().configPath), "life", id, "state", "resume.json");
  const snapshot = () => JSON.parse(readFileSync(file, "utf8"));
  const calls: string[] = [];
  const engine = await penguinCore(image);
  const fake = async () => ({ ...engine, async *streamProjectModel(request, finish) {
    calls.push(request.uniConfig.system_prompt);
    yield { content_items: [{ type: "text.done", text: '{"action":"move","to":"desk","seconds":1800}' }] };
    yield { event_type: "stop", finish_reason: "stop" };
    finish({ status: "completed", usage: { prompt_tokens: 200, response_tokens: 30 } });
  } } as typeof penguin);
  const boot = () => new LifeHost(dataRoot, cfg(), image, fake);
  let host = boot();
  life = host;
  const rival = boot();
  const create = { name: "Test Reader", confirm: true };
  try {
    writeFileSync(project, stringify({ default_model: model, models: [{ ...model, pricing }] }));
    expect((await call("create", id, create)).life).toMatchObject({ state: "online", planner: "ready" });
    expect((await call("create", id, create)).replayed).toBe(true);
    expect((await rival.setEnabled(id, true))).toEqual({ state: "offline", reason: "busy" });
    await vi.waitFor(() => expect(snapshot().habitat.at).toBe("desk"), { timeout: 12000 });
    const saved = snapshot();
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain("Test Reader");
    // A local view error must not leave a hold for a stream that never started.
    const local = planner(dataRoot, cfg(), id, dirname(dirname(file)), new AbortController().signal, await fake());
    expect(await local({ event: "invalid" }, image)).toEqual({ error: "setup" });
    expect(calls).toHaveLength(1);
    expect(getOrCreateBudgetLedgerForPersona(id, cfg().personasDir)!.listRecentEntries()).toMatchObject([
      { world: "life", costUsd: 0.0007, promptTokens: 200, responseTokens: 30 },
    ]);
    await host.dispose();
    expect((await call("life", id)).life.state).toBe("offline");
    closeAllBudgetLedgers();
    host = boot();
    life = host;
    host.restore();
    await vi.waitFor(() => expect(host.status(id)).toMatchObject({
      state: "online", nextAt: saved.next, planner: "ready",
    }), { timeout: 4000 });
    const role = join(cfg().personasDir, id);
    const turn = assembleActorTurn(role, caller.projectId, "message", Date.now(), { root: host.space(id) });
    expect(turn?.context).toContain("desk");
    const offline = assembleActorTurn(role, caller.projectId, "message", Date.now(),
      { root: host.space(id), offline: true });
    expect(offline?.context).not.toContain('"current":');
    expect(snapshot().habitat).toEqual(saved.habitat);
    expect((await call("life", id, { pause: true, confirm: true })).life.state).toBe("paused");
    await host.dispose();
    host = boot();
    life = host;
    host.restore();
    expect((await call("create", id, create)).life.state).toBe("paused");
    expect((await call("life", id, { resume: true, confirm: true })).life.nextAt).toBe(saved.next);
    const closing = host.setEnabled(id, false);
    const reopening = host.setEnabled(id, true);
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
  const id = "demo-contact", image = join(import.meta.dirname, "../dist/life-runtime/life");
  const model = { provider: "custom", model_id: "offline-model" };
  const pricing = { unit: "usd_per_mtok", cache_write: 2, cache_read: 0.2, output: 10 };
  writeFileSync(penguin.projectConfigPath(dataRoot, caller.projectId),
    stringify({ default_model: model, models: [{ ...model, pricing }] }));
  const channel = "qqbot:group:fixture";
  const live = { configured: true, gatewayState: "ready", defaultPersona: id, appId: "123", proactiveGroupPermissions: [] };
  const seen: string[] = [];
  const request = async (method: string, endpoint: string, body?: object) => {
    seen.push(method + " " + endpoint);
    if (method === "GET") return live;
    expect(body).toMatchObject({ channelId: channel, proactive: true });
    return { ok: true, channelId: channel, result: { id: "fixture-ack" } };
  };
  const engine = await penguinCore(image);
  const message = { action: "rest", seconds: 1800, via: "phone", reach: {choose:"try"}, outsideLine: "一起去听弦乐吗？" };
  const fake = async () => ({ ...engine, async *streamProjectModel(_request, finish) {
    yield { content_items: [{ type: "text.done", text: JSON.stringify(message) }] };
    yield { event_type: "stop", finish_reason: "stop" };
    finish({ status: "completed", usage: { prompt_tokens: 200, response_tokens: 30 } });
  } } as typeof penguin);
  const host = new LifeHost(dataRoot, cfg(), image, fake, request);
  life = host;
  try {
    const path = cfg().configPath, dir = join(dirname(path), "life", id);
    expect((await call("create", id, { name:"Demo", confirm:true })).life.state).toBe("online");
    await host.setEnabled(id, false);
    expect(seen).toEqual([]);
    const raw = parse(readFileSync(path, "utf8")) as any;
    raw.world = { ...raw.world, bindings: { qqbot: id }, qqbot: {
      default_persona: id, app_id: "123", observer_groups:["77"], observer_group_map:{fixture:"77"} } };
    raw.activities = { personas: { [id]: {world:"qqbot", channel_id:channel, allow_route_drift:false} } };
    writeFileSync(path, stringify(raw));
    const { routeFor } = await import("../dist/life-runtime/life/private-route.mjs");
    const { instance } = JSON.parse(readFileSync(join(dir, "owner.json"),"utf8"));
    const { pin } = routeFor(id, raw, live);
    writeFileSync(join(dir, "outside-grant.json"), JSON.stringify({actor:id,instance,pin,anytime:true}), {mode:0o600});
    vi.useFakeTimers({ now: Date.now() });
    expect((await host.setEnabled(id, true)).state).toBe("online");
    await vi.advanceTimersByTimeAsync(6000);
    await vi.waitFor(() => expect(host.status(id).planner).not.toBe("deciding"), {timeout:12000});
    await vi.advanceTimersByTimeAsync(13000);
    const saved = JSON.parse(readFileSync(join(dir, "state", "resume.json"), "utf8"));
    expect({calls:seen, error:saved.fault, receipt:saved.course.last?.result}).toMatchObject({
      calls:["GET status","GET status","POST actions/message.post"], receipt:"sent"
    });
    await host.setEnabled(id, false);
    await host.setEnabled(id, true);
    await vi.advanceTimersByTimeAsync(20000);
    expect(seen).toHaveLength(3);
  } finally {
    await host.dispose();
    vi.useRealTimers();
    closeAllBudgetLedgers();
  }
}, 30000);

it("keeps the published companion, refuses unpriced calls and rejects stale identity on restart", async () => {
  const image = join(import.meta.dirname, "../dist/life-runtime/life");
  const boot = () => new LifeHost(dataRoot, cfg(), image);
  const project = penguin.projectConfigPath(dataRoot, caller.projectId);
  const id = "demo-offline";
  const model = { provider: "custom", model_id: "offline-model" };
  writeFileSync(project, stringify({ default_model: model, models: [model] }));
  const host = boot();
  life = host;
  const opts = { name: "Offline", confirm: true };
  try {
    expect(await call("create", id, opts)).toMatchObject({
      stage: "ready", life: { state: "offline", reason: "pricing_missing" },
    });
    await host.dispose();
    const file = join(cfg().personasDir, id, ".creation.json");
    writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), instance: crypto.randomUUID() }));
    const next = boot();
    life = next;
    next.restore();
    expect((await call("life", id)).life).toEqual({ state: "offline", reason: "invalid_binding" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(existsSync(join(cfg().personasDir, id, "budget.sqlite"))).toBe(false);
    await next.dispose();
  } finally {
    await host.dispose();
  }
});
