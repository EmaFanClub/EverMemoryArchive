// node scripts/check-packages.mjs --smoke-use-ema (after build, Node 24+).
// Pass either built plugin directory to check it without packing. All host calls are in-memory doubles.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";

const root = path.resolve("data");
const pluginDir = path.resolve(process.argv[2] ?? "package");
const read = (file) => readFileSync(path.join(pluginDir, file), "utf8");
const pkg = JSON.parse(read("package.json"));
const table = JSON.parse(read("ifaces.json"));
if (pkg.name === "@penguinharness/ema-studio") {
  assert.deepEqual(table.plugin.modules, ["EmaStudioPlugin"]);
  const entries = table.modules.EmaStudioPlugin.contributes;
  assert.deepEqual(entries["PluginLibraryModule.deps"].flatMap((item) => item.deps), [
    { package: "@penguinharness/use-ema" },
  ]);
  assert.deepEqual(entries["PluginLibraryModule.cards"].map((c) => c.onboarding), ["ema"]);
  assert.deepEqual(entries["PluginLibraryModule.workbenches"].map((w) => w.name), ["ema"]);
  assert.equal(entries["HttpModule.routes"], undefined);
  assert.equal(entries["PluginLibraryModule.skills"], undefined);
  assert.equal(entries["PluginCliCommandsProvider.commands"], undefined);
  const studio = await import(pathToFileURL(path.resolve(pluginDir, pkg.main)));
  assert.deepEqual(studio.default.modules, [studio.EmaStudioPlugin]);
  const workbench = entries["PluginLibraryModule.workbenches"][0].path;
  assert.equal(workbench, "workbenches/ema");
  assert.match(read(entries["PluginLibraryModule.cards"][0].icon), /<svg\b/);
  assert.match(read(workbench + "/ui/index.html"), /<script[^>]+src=/i);
  // This standalone entry has only type imports. Node won't strip .ts under node_modules.
  const source = stripTypeScriptTypes(read(workbench + "/index.ts"));
  const wb = await import("data:text/javascript," + encodeURIComponent(source));
  const { main } = wb.default.modules.Workbench.create({ use: { host: {} } }).api;
  assert.deepEqual((await main.handle({ method: "GET", path: "/health" })).body, {
    ok: true,
    workbench: "ema",
  });
  console.log(`[install] ${pkg.name}@${pkg.version} workbench=ema onboarding=ema`);
  process.exit(0);
}
assert.equal(pkg.name, "@penguinharness/use-ema");
assert.deepEqual(table.plugin.modules, ["UseEmaPlugin"]);
const entries = table.modules.UseEmaPlugin.contributes;
assert.deepEqual(entries["PluginLibraryModule.cards"].map((c) => c.onboarding), [undefined]);
assert.equal(entries["PluginLibraryModule.workbenches"], undefined);
assert.equal(entries["PluginLibraryModule.deps"], undefined);
const teacher = entries["PluginLibraryModule.skills"].find((s) => s.name === "ema-teacher");
const guide = read(teacher.path + "/SKILL.md");
assert.match(guide, /penguin ema setup inspect/);
assert.match(guide, /^version: \d{4}\.\d{2}\.\d{2}\.\d+$/m);
for (const ref of ["persona", "worlds", "room"]) {
  assert.ok(read(teacher.path + "/references/" + ref + ".md").trim());
}
const commands = entries["PluginCliCommandsProvider.commands"];
assert.equal(commands.length, 1);
const [setup] = commands;
assert.equal(setup.key, "ema.setup");
assert.equal(setup.access, "member");
assert.equal(setup.tokenCaller, "session-driver");
assert.equal(setup.requiresProjectListing, true);
const prefix = "/api/plugins/" + pkg.name;
assert.deepEqual(
  entries["HttpModule.routes"].map(({ prefix, auth }) => [prefix, auth]),
  [["/api/ema/mcp", "none"], [prefix, "user"]],
);

// Exercise the registered command in the extracted package, not a source import.
async function manage(plugin, verb, id, opts = {}) {
  let run, out = "";
  const command = {
    argument() { return this; },
    option() { return this; },
    action(fn) { run = fn; },
  };
  plugin.teacher.register(command, {
    caller: { isAdmin: true, userId: "owner", projectId: "default_project" },
    stdout: { write(s) { out += s; } },
    exit(code) { assert.fail(verb + " failed (" + code + "): " + out); },
  });
  await run(verb, id, opts);
  const receipt = JSON.parse(out);
  assert.equal(receipt.ok, true);
  return receipt;
}

const calls = [];
globalThis.fetch = async (url, init) => {
  calls.push([init?.method, String(url), JSON.parse(init.body).agentId]);
  return Response.json({ agent: { agentId: "first_demo" } }, { status: 201 });
};
const draft = { id: "first-demo", name: "Test" };
for (const pass of [1, 2]) {
  const entry = pathToFileURL(path.resolve(pluginDir, pkg.main));
  entry.searchParams.set("load", pass);
  const ema = await import(entry);
  assert.deepEqual(ema.default.modules, [ema.UseEmaPlugin]);
  const plugin = new ema.UseEmaPlugin();
  plugin.paths = { root };
  plugin.pluginConfig = { get(name) { assert.equal(name, "use-ema"); return {}; } };
  const starts = [], effects = [];
  plugin.memory = id => { starts.push(id); return ema.defaultMemory(id); };
  try {
    await plugin.setup({ contributions: {}, effect: (fn) => effects.push(fn) });
    assert.deepEqual(plugin.worldPluginRegistry.list(), []);
    const tools = await plugin.mcp.request("/", {
      method: "POST",
      headers: { accept: "application/json, text/event-stream", "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    assert.deepEqual((await tools.json()).result.tools.map(t => t.name).sort(), ["act", "post", "recall"]);
    const request = async (route) => {
      const res = await plugin.routes.request(prefix + route);
      assert.equal(res.status, 200, route);
      return res.json();
    };
    const health = await request("/health");
    assert.equal(health.status, "ok");
    assert.equal(health.version, pkg.version);
    assert.deepEqual(await request("/persona-cards"), { cards: [] });
    if (pass === 1) assert.deepEqual((await manage(plugin, "inspect")).personas, []);
    const created = await manage(plugin, "create", draft.id, {
      name: draft.name, pause: true, dailyCny: pass === 1 ? "0.25" : "3", confirm: true,
    });
    assert.equal(created.replayed, pass === 2);
    assert.equal(created.actor.state, "paused");
    if (pass === 1) await manage(plugin, "budget", draft.id, { monthlyCny: "2", confirm: true });
    const { leisure } = await manage(plugin, "budget", draft.id);
    assert.equal(leisure.dailyCny, 0.25);
    assert.equal(leisure.monthlyCny, 2);
    assert.equal((await manage(plugin, "voice", draft.id)).configured, false);
    assert.equal((await manage(plugin, "actor", draft.id)).actor.state, "paused");
    const activity = await request("/world/activity/status?persona=" + draft.id);
    assert.equal(activity.status.state, "paused");
    const persona = "/personas/" + draft.id;
    assert.equal((await request(persona + "/budget")).summary.policy.leisureDailyCapUsd, 0.0344);
    if (pass === 1) {
      const host = {
        createSession: async ({ agentId }) => ({ sessionId: agentId }),
        run: async (session, inputs) => {
          assert.equal(session, "first_demo");
          assert.match(inputs[0].text, /hello/);
        },
        sessionResult: async () => ({ status: "completed", text: "hi" }),
      };
      // A host with no running tool grant cannot speak on a companion's behalf.
      const turn = await ema.sendPersonaChatMessage(draft.id, "hello", host, health.personasDir);
      assert.equal(turn.reply.text, "");
    } else {
      // Penguin supplies the desktop session outside the plugin, not in the request body.
      const create = (user) => {
        const app = new plugin.routes.constructor();
        app.use("*", async (c, next) => {
          c.set("user", user);
          c.set("sessionVia", "desktop");
          await next();
        });
        return app.route(prefix, plugin.routes).request(prefix + "/personas", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(draft),
        });
      };
      assert.equal((await create({ userId: "member", isAdmin: false })).status, 403);
      const res = await create({ userId: "owner", isAdmin: true });
      assert.equal(res.status, 200);
      const replay = await res.json();
      assert.equal(replay.replayed, true);
      assert.equal(replay.persona.agentId, "first_demo");
    }
    assert.deepEqual((await request("/personas")).personas.map((p) => p.id), [draft.id]);
    const { chat } = await request(persona + "/messages");
    assert.deepEqual(
      chat.messages.slice(-2).map((m) => m.text),
      ["hello", ""],
    );
    assert.deepEqual(starts, [], "A paused actor must not open memory on create or replay");
    console.log(
      `[install] ${pkg.name}@${pkg.version} health=${health.version} node=${process.version} pass=${pass} text=ok`,
    );
  } finally {
    for (const dispose of effects.reverse()) await dispose();
  }
  const { baseUrl } = ema.resolvePenguinServerConnection(root);
  assert.deepEqual(calls, [["POST", baseUrl + "/api/projects/default_project/agents", "first_demo"]]);
}
console.log("[install] offline: 2 loads, 1 mock registration, paused actor, voice, personal caps, three tools and a silent turn");
