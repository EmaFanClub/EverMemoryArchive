// node scripts/check-packages.mjs --smoke-use-ema (after build, Node 24+).
// Only the extracted package runs. Penguin DI, registration and generation are in-memory doubles.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const root = path.resolve("data");
const read = (file) => readFileSync(path.join("package", file), "utf8");
const pkg = JSON.parse(read("package.json"));
assert.equal(pkg.name, "@penguinharness/use-ema");
const table = JSON.parse(read("ifaces.json"));
assert.deepEqual(table.plugin.modules, ["UseEmaPlugin"]);
const entries = table.modules.UseEmaPlugin.contributes;
assert.deepEqual(
  entries["PluginLibraryModule.cards"].map((c) => c.onboarding),
  ["ema"],
);
assert.deepEqual(
  entries["PluginLibraryModule.workbenches"].map((w) => w.name),
  ["ema"],
);
const teacher = entries["PluginLibraryModule.skills"].find((s) => s.name === "ema-teacher");
const guide = read(teacher.path + "/SKILL.md");
assert.match(guide, /penguin ema setup inspect/);
assert.match(guide, /^version: \d{4}\.\d{2}\.\d{2}\.\d+$/m);
for (const ref of ["persona", "worlds", "room"]) {
  assert.ok(read(teacher.path + "/references/" + ref + ".md").trim());
}
const [setup] = entries["PluginCliCommandsProvider.commands"];
assert.equal(setup.key, "ema.setup");
assert.equal(setup.access, "member");
assert.equal(setup.tokenCaller, "session-driver");
assert.equal(setup.requiresProjectListing, true);
const prefix = "/api/plugins/" + pkg.name;
assert.deepEqual(
  entries["HttpModule.routes"].map((r) => r.prefix),
  [prefix],
);
const workbench = entries["PluginLibraryModule.workbenches"][0].path;
const html = read(workbench + "/ui/index.html");
assert.match(html, /<script[^>]+src=/i);

const calls = [];
globalThis.fetch = async (url, init) => {
  calls.push([init?.method, String(url), JSON.parse(init.body).agentId]);
  return Response.json({ agent: { agentId: "first_demo" } }, { status: 201 });
};
const wb = await import(pathToFileURL(path.resolve("package", workbench, "index.ts")));
const { main } = wb.default.modules.Workbench.create({ use: { host: {} } }).api;
assert.deepEqual((await main.handle({ method: "GET", path: "/health" })).body, {
  ok: true,
  workbench: "ema",
});
const draft = { id: "first-demo", name: "Test" };
for (const pass of [1, 2]) {
  const entry = pathToFileURL(path.resolve("package", pkg.main));
  entry.searchParams.set("load", pass);
  const ema = await import(entry);
  assert.deepEqual(ema.default.modules, [ema.UseEmaPlugin]);
  const plugin = new ema.UseEmaPlugin();
  plugin.paths = { root };
  const effects = [];
  try {
    await plugin.setup({ contributions: {}, effect: (fn) => effects.push(fn) });
    assert.deepEqual(plugin.worldPluginRegistry.list(), []);
    assert.equal(typeof plugin.teacher.register, "function");
    const request = async (route, body) => {
      const res = await plugin.routes.request(
        prefix + route,
        body && {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
      );
      assert.equal(res.status, 200, route);
      return res.json();
    };
    const health = await request("/health");
    assert.equal(health.status, "ok");
    assert.equal(health.version, pkg.version);
    assert.deepEqual(await request("/persona-cards"), { cards: [] });
    if (pass === 1) assert.deepEqual(await request("/personas"), { personas: [] });
    const created = await request("/persona/create", draft);
    assert.equal(created.persona.agentId, "first_demo");
    if (pass === 1) {
      const host = {
        createSession: async ({ agentId }) => ({ sessionId: agentId }),
        run: async (session, inputs) => {
          assert.equal(session, "first_demo");
          assert.match(inputs[0].text, /hello/);
        },
        sessionResult: async () => ({ status: "completed", text: "<Action>hi</Action>" }),
      };
      await ema.sendPersonaChatMessage(draft.id, "hello", host, health.personasDir);
    } else assert.equal(created.replayed, true);
    assert.deepEqual(
      (await request("/personas")).personas.map((p) => p.id),
      [draft.id],
    );
    const { chat } = await request("/persona/chat?id=" + draft.id);
    assert.deepEqual(
      chat.messages.slice(-2).map((m) => m.text),
      ["hello", "hi"],
    );
    console.log(
      `[install] ${pkg.name}@${pkg.version} health=${health.version} node=${process.version} pass=${pass} text=ok`,
    );
  } finally {
    for (const dispose of effects.reverse()) await dispose();
  }
}
assert.deepEqual(calls, [
  ["POST", "https://penguin.invalid/api/projects/default_project/agents", "first_demo"],
]);
console.log("[install] offline: 2 loads, 1 mock registration, 1 persisted text turn");
