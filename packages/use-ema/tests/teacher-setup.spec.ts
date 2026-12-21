import { existsSync, mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync } from "node:fs";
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
  const command = teacherCommand({ dataRoot, worldHub }, worlds);
  let action!: (...args: unknown[]) => Promise<void>;
  let output = "",
    code = 0;
  const node = {
    argument() {
      return this;
    },
    option() {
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
  worlds.clear();
  vi.unstubAllGlobals();
  rmSync(dataRoot, { recursive: true, force: true });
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
