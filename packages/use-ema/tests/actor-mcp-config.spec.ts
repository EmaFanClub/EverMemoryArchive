import { existsSync, mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse } from "yaml";
import { afterEach, expect, it, vi } from "vitest";
import { ensureEmaGlobalConfig, runActorSession } from "@prism-shadow/EverMemoryArchive";
import { ActorActions } from "../src/services/actor-actions.js";
import { resolveActorContext } from "../src/services/actor-context.js";
import { createPersona } from "../src/services/persona-store.js";
import { getAgentStateDir } from "../src/shared.js";

const local = "http://127.0.0.1:7210/api/ema/mcp";
let root: string;
afterEach(() => {
  vi.unstubAllGlobals();
  rmSync(root, { recursive: true, force: true });
});

function fixture(id = "scene-demo") {
  root = realpathSync(mkdtempSync(join(tmpdir(), "ema-mcp-")));
  const cfg = ensureEmaGlobalConfig({ dataRoot: root });
  createPersona({ id, name: "Demo", owner: "Fixture" }, cfg.personasDir, cfg);
  const state = getAgentStateDir(id, cfg), file = join(state, "system_config.yaml");
  const yaml = "# keep\nsystem_prompt: authored\ntools:\n  builtin: []\n  mcpServers:\n    - name: other\n      config: { command: other }\n";
  writeFileSync(file, yaml);
  const actions = new ActorActions();
  const actors = { actions, status: () => ({ state: "unmanaged" as const }),
    port: () => undefined, space: () => undefined, ownsClock: () => false };
  const runtime = { dataRoot: root, actors };
  vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 409 })));
  const load = (url?: string, projectId?: string) => {
    actions.mcpUrl = () => url;
    return resolveActorContext(id, cfg.personasDir, { globalCfg: cfg, runtime, projectId, provider: "fixture", modelId: "fixture" });
  };
  return { cfg, id, file, state, load, yaml, read: () => readFileSync(file, "utf8") };
}

it("refreshes a transport with obsolete argument shapes once without changing the Actor session", async () => {
  const f = fixture();
  const { chat, projectId: project, identity } = await f.load(local);
  const before = JSON.parse(identity);
  // The previous handle discovered the same tool names with different inputs.
  before[before.length - 1] = ["post", "act", "recall"];
  let opened = 0;
  async function run(key: string) {
    const turn = await runActorSession(chat, { transport: "penguin", project, identity: key },
      async active => ({ sessionId: active?.handle ?? "s" + ++opened }));
    turn.commit(chat, () => {});
    return chat.actorSession!;
  }
  const first = await run(JSON.stringify(before));
  expect(first.handle).toBe("s1");
  expect(await run(identity)).toMatchObject({ id: first.id, handle: "s2" });
  expect(await run((await f.load(local)).identity)).toMatchObject({ id: first.id, handle: "s2" });
});

it("adds the local tools to an existing unmanaged EMA persona and reconnects on endpoint changes", async () => {
  const f = fixture();
  const log = (await f.load()).chat;
  expect(f.read()).toBe(f.yaml);
  let opened = 0;
  async function run(url?: string) {
    const ctx = await f.load(url);
    const turn = await runActorSession(log, { transport: "penguin", project: ctx.projectId, identity: ctx.identity },
      async active => ({ sessionId: active?.handle ?? "s" + ++opened }));
    turn.commit(log, () => {});
    return log.actorSession!;
  }
  const first = await run();
  expect(await run(local)).toMatchObject({ id: first.id, handle: "s2" });
  const inode = statSync(f.file, { bigint: true }).ino;
  expect(await run(local)).toMatchObject({ id: first.id, handle: "s2" });
  expect(statSync(f.file, { bigint: true }).ino).toBe(inode);
  const moved = "http://[::1]:7209/api/ema/mcp";
  expect(await run(moved)).toMatchObject({ id: first.id, handle: "s3" });
  expect(f.read()).toContain("# keep");
  expect(parse(f.read())).toEqual({ system_prompt: "authored", tools: { builtin: [], mcpServers: [
    { name: "other", config: { command: "other" } },
    { name: "ema", config: { transport: "http", url: moved } },
  ] } });
  expect(fetch).not.toHaveBeenCalled();
});

it("keeps a published actor's authored prefix, skips a different project, misplaced URLs and Teacher", async () => {
  const f = fixture();
  writeFileSync(join(f.state, "AGENTS.md"), "authored");
  expect((await f.load(local)).mcpUrl).toBeUndefined();
  writeFileSync(join(f.cfg.personasDir, f.id, ".creation.json"), JSON.stringify({
    registered: true, instance: crypto.randomUUID(), syncResult: { personaId: f.id },
  }));
  await f.load(local, "elsewhere");
  await f.load("http://other.invalid:7209/api/ema/mcp");
  await f.load(local + "?override=1");
  expect(f.read()).toBe(f.yaml);
  expect((await f.load(local)).mcpUrl).toBe(local);
  expect(readFileSync(join(f.state, "AGENTS.md"), "utf8")).toBe("authored");
  const folder = join(f.state, "skills", "ema-teacher");
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "SKILL.md"), "teacher");
  writeFileSync(f.file, f.yaml);
  await f.load(local);
  expect(f.read()).toBe(f.yaml);
});

it("does not take over unrelated, malformed or customized MCP entries", async () => {
  const f = fixture();
  for (const config of ["{command: mine}", "{transport: http, url: 'http://localhost:7000/other'}",
    "{transport: http, url: '" + local + "', headers: {custom: keep}}", "["]) {
    const yaml = f.yaml + "    - name: ema\n      config: " + config + "\n";
    writeFileSync(f.file, yaml);
    expect((await f.load(local)).mcpUrl).toBeUndefined();
    expect(f.read()).toBe(yaml);
  }
});

it("does not create a missing system config or treat a registration collision as ownership", async () => {
  const f = fixture();
  writeFileSync(join(f.state, "AGENTS.md"), "another agent");
  rmSync(f.file);
  expect((await f.load(local)).mcpUrl).toBeUndefined();
  expect(fetch).toHaveBeenCalledOnce();
  expect(existsSync(f.file)).toBe(false);
  writeFileSync(f.file, f.yaml);
  expect((await f.load(local)).mcpUrl).toBeUndefined();
  expect(f.read()).toBe(f.yaml);
});

it.each(["system-agent", "default-agent"])("never configures the reserved agent %s", async id => {
  const f = fixture(id);
  expect((await f.load(local)).mcpUrl).toBeUndefined();
  expect(f.read()).toBe(f.yaml);
});
