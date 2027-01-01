import { existsSync, mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse } from "yaml";
import { afterEach, expect, it, vi } from "vitest";
import { ensureEmaGlobalConfig } from "@prism-shadow/ema-penguin/project.js";
import { receiveWorld } from "@prism-shadow/ema-actor";
import { ActorMcp } from "@prism-shadow/ema-actor/mcp.js";
import type { Actors } from "@prism-shadow/ema-actor/host.js";
import { resolveActorContext, type ActorContext } from "@prism-shadow/ema-actor/connection.js";
import { createPersona } from "@prism-shadow/ema-persona/store.js";
import { getAgentStateDir } from "@prism-shadow/ema-penguin/paths.js";

const local = "http://127.0.0.1:7210/api/ema/mcp";
const audience = { world:"web", channel:"inbox" };
let root: string;
afterEach(() => {
  vi.unstubAllGlobals();
  rmSync(root, { recursive: true, force: true });
});

function fixture(id = "scene-demo") {
  root = realpathSync(mkdtempSync(join(tmpdir(), "ema-mcp-")));
  const cfg = ensureEmaGlobalConfig({ dataRoot: root });
  vi.stubGlobal("__EMA_WORLD_SKILL__", new URL("../skills/ema-world/SKILL.md", import.meta.url).href);
  createPersona({ id, name: "Demo", owner: "Fixture" }, cfg.personasDir, cfg);
  const state = getAgentStateDir(id, cfg), file = join(state, "system_config.yaml");
  const yaml = "# keep\nsystem_prompt: authored\ntools:\n  builtin: []\n  mcpServers:\n    - name: other\n      config: { command: other }\n";
  writeFileSync(file, yaml);
  const actors: Actors = { mcp: new ActorMcp(), status: () => ({ state: "unmanaged" as const }),
    port: () => undefined, managed: () => undefined };
  const runtime = { dataRoot: root, actors };
  vi.stubGlobal("fetch", vi.fn());
  let opened = 0;
  const host = {
    async createSession() { return { sessionId: "s" + ++opened }; },
    async run(sessionId: string) { return { sessionId, queued: true }; },
    async sessionResult() { return { status:"completed" as const, text:"", error:null }; },
  };
  const load = async (url?: string, projectId?: string) => {
    actors.mcpUrl = () => url;
    const actor = await resolveActorContext(id, cfg.personasDir, { globalCfg: cfg, runtime, projectId, provider: "fixture", modelId: "fixture" }, host);
    return actor.turn({ audience });
  };
  const skill = join(state, "skills", "ema-world", "SKILL.md");
  return { cfg, id, file, state, skill, load, yaml, read: () => readFileSync(file, "utf8") };
}

async function run(turn: ReturnType<ActorContext["turn"]>) {
  const { saved } = await receiveWorld(turn, { ...audience, defer:{ waitedSeconds: 60 }, options:{}, confirmed:[] });
  return saved.actorSession!;
}

it("refreshes a transport with obsolete argument shapes once without changing the Actor session", async () => {
  const f = fixture(), turn = await f.load(local);
  const before = JSON.parse(turn.identity);
  // The previous handle discovered the same tool names with different inputs.
  before[before.length - 1] = ["post", "act", "recall"];
  const first = await run({ ...turn, identity: JSON.stringify(before) });
  expect(await run(await f.load(local))).toMatchObject({ id: first.id, handle: "s2" });
  expect(await run(await f.load(local))).toMatchObject({ id: first.id, handle: "s2" });
});

it("adds the local tools to an existing unmanaged EMA persona and reconnects on endpoint changes", async () => {
  const f = fixture(), turn = await f.load();
  expect(f.read()).toBe(f.yaml);
  const first = await run(turn);
  const connect = async (url: string) => run(await f.load(url));
  expect(await connect(local)).toMatchObject({ id: first.id, handle: "s2" });
  const inode = statSync(f.file, { bigint: true }).ino;
  expect(await connect(local)).toMatchObject({ id: first.id, handle: "s2" });
  expect(statSync(f.file, { bigint: true }).ino).toBe(inode);
  const moved = "http://[::1]:7209/api/ema/mcp";
  expect(await connect(moved)).toMatchObject({ id: first.id, handle: "s3" });
  expect(f.read()).toContain("# keep");
  expect(parse(f.read())).toEqual({ system_prompt: "authored", tools: { builtin: [], mcpServers: [
    { name: "other", config: { command: "other" } },
    { name: "ema", config: { transport: "http", url: moved } },
  ] } });
  expect(fetch).not.toHaveBeenCalled();
});

it("keeps a published actor's authored prefix, skips a different project, misplaced URLs and Teacher", async () => {
  const f = fixture();
  rmSync(f.skill);
  writeFileSync(join(f.state, "AGENTS.md"), "authored");
  writeFileSync(join(f.cfg.personasDir, f.id, ".creation.json"), JSON.stringify({
    registered: true, instance: crypto.randomUUID(), syncResult: { personaId: f.id },
  }));
  writeFileSync(f.file, "[");
  expect((await f.load(local)).actions?.mcp).toBeUndefined();
  expect(f.read()).toBe("[");
  writeFileSync(f.file, f.yaml);
  await f.load(local, "elsewhere");
  expect(existsSync(f.skill)).toBe(false);
  await f.load("http://other.invalid:7209/api/ema/mcp");
  await f.load(local + "?override=1");
  expect(f.read()).toBe(f.yaml);
  expect((await f.load(local)).actions?.mcp).toBeDefined();
  expect(parse(f.read()).tools.mcpServers).toContainEqual({ name:"ema", config:{ transport:"http", url:local } });
  expect(existsSync(f.skill)).toBe(true);
  expect(fetch).not.toHaveBeenCalled();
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
    expect((await f.load(local)).actions?.mcp).toBeUndefined();
    expect(f.read()).toBe(yaml);
  }
});

it("never registers, rebuilds a missing prefix or upgrades a different agent during chat", async () => {
  const f = fixture();
  const prefix = join(f.state, "AGENTS.md");
  rmSync(f.skill);
  rmSync(prefix);
  rmSync(f.file);
  expect((await f.load(local)).actions?.mcp).toBeUndefined();
  expect(existsSync(f.file)).toBe(false);
  expect(existsSync(prefix)).toBe(false);
  writeFileSync(prefix, "another agent");
  writeFileSync(f.file, f.yaml);
  expect((await f.load(local)).actions?.mcp).toBeUndefined();
  expect(f.read()).toBe(f.yaml);
  expect(existsSync(f.skill)).toBe(false);
  expect(fetch).not.toHaveBeenCalled();
});

it.each(["system-agent", "default-agent"])("never configures the reserved agent %s", async id => {
  const f = fixture(id);
  expect((await f.load(local)).actions?.mcp).toBeUndefined();
  expect(f.read()).toBe(f.yaml);
});
