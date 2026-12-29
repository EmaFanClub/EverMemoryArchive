import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished, vi } from "vitest";
import { actorDigest, EmaMediaScratchpad, emptyMetrics, ensureEmaGlobalConfig, PenguinServerLLMClient } from "@prism-shadow/EverMemoryArchive";
import { ActorActions } from "../src/services/actor-actions.js";
import { ActorHost } from "../src/services/actor-host.js";
import { runObservation } from "../src/services/actor-runner.js";
import { closeAllBudgetLedgers, getOrCreateBudgetLedgerForPersona } from "../src/services/budget-ledger.js";
import { getPersonaChatState } from "../src/services/chat-session.js";
import { createCompanionRuntime } from "../src/services/companion-runtime.js";
import { MemoryReaders } from "../src/services/memory-reader.js";
import { createPersona } from "../src/services/persona-store.js";
import { defaultMemory, noMemory, type Memory } from "../src/services/session-memory.js";
import { dispatchWorldInputToAgentSession } from "../src/services/world-dispatch.js";
import { actorTools } from "./actor-tools.js";

const failingLine = "private-commit-error";
// One volatile last line per audience. Neither a model nor a private archive is needed.
function pocket(): Memory {
  const notes = new Map<string, string>();
  return { id: "nop", open(input) {
    const { audience, projectId, instance, log } = input;
    for (const key of ["directory", "connection", "binding", "snapshot"]) expect(input).not.toHaveProperty(key);
    if (log) expect(log).not.toHaveProperty("messages");
    const key = audience && JSON.stringify([projectId, instance, log?.resetId, audience.world, audience.channel]);
    const prior = key && notes.get(key);
    return { context: prior ? "memo:" + prior : "", commit(lines) {
      if (lines[0]?.text === failingLine) throw Error(failingLine);
      if (key && lines.length) notes.set(key, lines[0].text);
    } };
  } };
}

it("swaps memory without replacing the actor, its live senses or its task grants", async () => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "ema-port-")));
  const actions = new ActorActions();
  const mediaScratchpad = new EmaMediaScratchpad({ dir: join(home, "scratchpad") });
  onTestFinished(() => {
    actions.dispose();
    mediaScratchpad.dispose();
    closeAllBudgetLedgers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    rmSync(home, { recursive: true, force: true, maxRetries: 3 });
  });
  vi.stubGlobal("fetch", () => { throw Error("offline"); });
  const cfg = ensureEmaGlobalConfig({ dataRoot: home }), id = "resident", dir = cfg.personasDir;
  const world = "qqbot", channel = "qqbot:group:example", model = { provider: "custom", model_id: "offline" };
  function register(id: string) {
    const role = join(dir, id), agent = join(cfg.appDataDir, "agents", id, "agent_state");
    createPersona({ id, name: "Reader", summary: "test", owner: "Reader" }, dir, cfg);
    writeFileSync(join(role, ".creation.json"), JSON.stringify({ registered: true, instance: crypto.randomUUID(), syncResult: { personaId: id } }));
    mkdirSync(agent, { recursive: true });
    writeFileSync(join(agent, "system_config.yaml"), "{}");
    const key = actorDigest(role), space = join(home, key);
    const grant = { v: 1, actor: id, key, source: actorDigest(join(home, "state", id)), space: "studio:chat", project: "default_project" };
    mkdirSync(space, { mode: 0o700 });
    writeFileSync(join(space, "grant.json"), JSON.stringify(grant), { mode: 0o600 });
    return { role, grant };
  }
  const { role, grant } = register(id);
  const at = new Date().toISOString();
  writeFileSync(join(role, "chat-session.json"), JSON.stringify({ ...getPersonaChatState(id, dir), messages: [
    { id: "old", speaker: "player", role: "user", at, world, channel, text: "old-sentinel" },
  ] }));
  const index = JSON.stringify({ memoryIndex: [{ sceneId: "one", scope: channel, summary: "prior-scene" }] });
  writeFileSync(join(role, "cognitive-state.json"), index);
  cfg.cognition = { personas: { [id]: { dialogue: "assisted", memory: "actor" } } };
  writeFileSync(cfg.configPath, '\n[cognition.personas.resident]\nmemory="actor"\n[model.personas.resident]\nprovider="custom"\nmodel_id="offline"\n', { flag: "a" });

  const first = "Meet at the green bench", second = "Which bench?";
  let expectedActor = id;
  const history = vi.fn(), select = vi.spyOn(MemoryReaders.prototype, "slot");
  const body = { ...grant, at: Date.now(), current: { place: "desk", activity: "reading", book: "live-book", page: 314 },
    events: [{ kind: "reflection", at: Date.now(), text: "old-body" }] };
  const settle = vi.fn();
  const act = vi.fn(async () => ({ stage: "completed" }));
  const turns: { text: string; sessionId: string; from?: string }[] = [];
  actions.mcpUrl = () => "http://127.0.0.1:7364/api/ema/mcp";
  // Keep session selection, MCP authorization and archive writes real; do not contact Penguin.
  vi.spyOn(PenguinServerLLMClient.prototype, "runInPersistentSession").mockImplementation(async (prompt, options = {}) => {
    const sessionId = options.sessionId ?? "h" + turns.length;
    const text = typeof prompt === "function" ? await prompt(sessionId) : options.resumedPrompt ?? prompt;
    expect(options.agentId).toBe(expectedActor);
    options.beforeSubmit?.(sessionId);
    options.onSubmitted?.();
    const tools = actorTools(actions, sessionId, text);
    if (text.includes("drop-this-turn")) throw Error("simulated disconnect");
    if (!tools.from && turns[0]?.from) await expect(tools.recall("question", turns[0].from)).rejects.toThrow("No matching EMA call");
    turns.push({ text, sessionId, from: tools.from });
    if (text.includes("live-light")) await tools.act(tools.choice("rest"));
    return { sessionId, createdNewSession: !options.sessionId, text: "", thinking: "", toolCallsCount: 0, metrics: emptyMetrics() };
  });

  for (const memory of [defaultMemory, pocket, noMemory]) {
    // Replacing open on a spread built-in must not inherit access to the private archive.
    const host = new ActorHost(home, cfg, () => { throw Error("offline"); }, undefined,
      actor => actor === "other" ? { ...defaultMemory(), ...pocket() } : memory());
    onTestFinished(() => host.dispose());
    const actors = { actions, memory: host.memory.bind(host), port: () => undefined, ownsClock: () => true,
      space: () => home, status: () => ({ state: "online" as const }),
      snapshot: () => ({ get recorded() { history(); return undefined; }, body }) };
    const owner = { actors, role, dataRoot: home, configPath: cfg.configPath, model,
      signal: new AbortController().signal, reserve: vi.fn(), settle };
    select.mockClear();
    history.mockClear();
    const send = (content: string, partId = channel, persona = id) => {
      expectedActor = persona;
      const item = { id: crypto.randomUUID(), world, partId, sender: { id: "visitor", name: "Reader" }, content, timestamp: Date.now() };
      return dispatchWorldInputToAgentSession(persona, [item], dir, {
        globalCfg: cfg, runtime: { dataRoot: home, actors }, provider: model.provider, modelId: model.model_id,
      });
    };
    await send(first);
    await send(second);
    await runObservation(owner, { act, event: "clock", offers: [{ id: "rest", label: "rest" }], facts: { lamp: "live-light" } });
    const [cold, warm, alone] = turns.slice(-3);
    expect(cold.text).toContain(first);
    expect(warm.text).toContain(second);
    expect(alone.text).toContain("live-light");
    expect(cold.sessionId).not.toBe(turns.at(-4)?.sessionId);
    for (const turn of [cold, warm, alone]) {
      expect(turn.sessionId).toBe(cold.sessionId);
      expect(!!turn.from).toBe(memory === defaultMemory);
      expect(turn.text.match(/live-book/g)).toHaveLength(1);
      expect(turn.text).toContain('"page":314');
    }
    expect(cold.text.includes("old-sentinel")).toBe(memory === defaultMemory);
    if (memory === defaultMemory) {
      expect(history).toHaveBeenCalled();
      expect(select).toHaveBeenCalled();
    } else {
      expect(history).not.toHaveBeenCalled();
      expect(select).not.toHaveBeenCalled();
      expect(cold.text + warm.text + alone.text).not.toMatch(/old-sentinel|prior-scene|old-body/);
      if (memory === pocket) register("other");
      const runtime = createCompanionRuntime({ actors, mediaScratchpad, dataRoot: home, emaConfig: cfg });
      try {
        expect(runtime.getOrCreateMicroDreamCoordinator(id, cfg)).toBeNull();
        if (memory === pocket) expect(runtime.getOrCreateMicroDreamCoordinator("other", cfg)).toBeNull();
        expect(runtime.activitySchedulers.size).toBe(0);
      } finally { await runtime.dispose(); }
      expect(alone.text).not.toContain("memo:");
      if (memory === pocket) {
        expect(warm.text).toContain("memo:" + first);
        await send("another resident", channel, "other");
        expect(turns.at(-1)!.text).not.toContain("memo:");
        await send("another audience", "qqbot:group:other");
        expect(turns.at(-1)!.text).not.toContain("memo:");
        await expect(send("drop-this-turn")).rejects.toThrow("simulated disconnect");
        vi.stubEnv("EMA_DEBUG_NONFATAL", "1");
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
        await send(failingLine);
        const committed = turns.at(-1)!;
        expect(committed.text).toContain("memo:" + second);
        await send("after failure");
        expect(turns.at(-1)).toMatchObject({ sessionId: committed.sessionId, text: expect.stringContaining("memo:" + second) });
        const warnings = warn.mock.calls.map(call => call.join(" "));
        expect(warnings.filter(line => line.startsWith("[use-ema:memory]"))).toHaveLength(1);
        expect(warnings.join(" ")).not.toContain(failingLine);
        warn.mockRestore();
        vi.unstubAllEnvs();
      } else {
        expect(warm.text).not.toContain(first);
        expect(cold.text + warm.text).not.toContain("memo:");
      }
    }
  }
  expect(readFileSync(join(role, "cognitive-state.json"), "utf8")).toBe(index);
  const chat = getPersonaChatState(id, dir);
  expect(chat.messages.map(m => m.text)).toEqual(["old-sentinel", first, second, first, second,
    "another audience", failingLine, "after failure", first, second]);
  const charges = getOrCreateBudgetLedgerForPersona(id, dir)!.listRecentEntries(10);
  expect(charges.filter(row => /^(dream_d[01]|memory_recall)$/.test(row.category))).toEqual([]);
  expect(act).toHaveBeenCalledTimes(3);
  expect(settle).toHaveBeenCalledTimes(3);
}, 20_000);
