import { mkdtempSync, readdirSync, readFileSync, writeFileSync, mkdirSync, rmSync, existsSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Hono } from "hono";
import { ActorStore } from "@prism-shadow/ema-transcript/store.js";
import { ACTOR_STORE_FILE } from "@prism-shadow/ema-transcript/reader.js";
import { createUseEmaRoutes } from "../src/routes.js";
import { resolveEmaConfig } from "../src/shared.js";
import { importPersonaCard } from "../src/services/persona-store.js";

let dataRoot: string;
const prefix = "/api/plugins/@penguinharness/use-ema";
const input = { id: "first-demo", name: "Example", traits: ["reading"] };
const registry = vi.fn<typeof fetch>();
const restart = (sessionVia = "desktop", isAdmin = true) => {
  const app = new Hono<{ Variables: { user: { userId: string; isAdmin: boolean }; sessionVia: string } }>();
  app.use("*", async (c, next) => {
    c.set("user", { userId: "alex", isAdmin });
    c.set("sessionVia", sessionVia);
    await next();
  });
  return app.route(prefix, createUseEmaRoutes({ dataRoot }));
};
const create = (draft: Record<string, unknown> = input, app = restart()) =>
  app.request(prefix + "/persona/create", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(draft),
  });
beforeEach(() => {
  dataRoot = mkdtempSync(join(tmpdir(), "ema-onboard-"));
  vi.stubGlobal(
    "fetch",
    registry
      .mockReset()
      .mockImplementation(async () =>
        Response.json({ agent: { agentId: "first_demo" } }, { status: 201 }),
      ),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  rmSync(dataRoot, { recursive: true, force: true });
});

it("requires an interactive administrator even without a Studio edit header", async () => {
  const token = restart("token");
  expect((await create(input, token)).status).toBe(403);
  expect((await create(input, restart("desktop", false))).status).toBe(403);
  expect((await token.request(prefix + "/persona/import", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ cardId: "rei" }),
  })).status).toBe(403);
  expect((await create({ ...input, projectId: "other" })).status).toBe(403);
  expect(registry).not.toHaveBeenCalled();
});

it("publishes one persona after failed registration, reload and concurrent retries", async () => {
  registry.mockResolvedValueOnce(new Response("upstream private detail", { status: 503 }));
  const failed = await create();
  expect(failed.status).toBe(503);
  expect(await failed.json()).toMatchObject({
    success: false,
    stage: "registration_pending",
    retryable: true,
  });
  const app = restart();
  const list = async () => (await app.request(prefix + "/personas")).json();
  expect(await list()).toEqual({ personas: [] });
  expect((await create({ ...input, id: "first_demo" })).status).toBe(409);
  expect((await create({ ...input, name: "Someone else" })).status).toBe(409);
  const results = await Promise.all([create(input, app), create(input, app)]);
  const [first, retry] = await Promise.all(results.map((r) => r.json()));
  expect(first).toMatchObject({
    stage: "ready",
    replayed: false,
    persona: { agentId: "first_demo" },
  });
  expect(retry).toEqual({ ...first, replayed: true });
  expect((await list()).personas.map((p: { id: string }) => p.id)).toEqual([input.id]);
  expect(existsSync(first.syncResult.personaAgentsMdPath)).toBe(true);
  // A lost response must not recompile the role over later edits or replace the archive.
  writeFileSync(first.syncResult.syncedAgentPath, "edited");
  const memory = join(first.persona.path, ACTOR_STORE_FILE);
  const at = new Date().toISOString();
  new ActorStore(first.persona.path).update(
    { personaId: input.id, agentId: first.persona.agentId, title: "", updatedAt: at, messages: [] },
    chat => {
      chat.messages.push({ id: "one", role: "user", speaker: "player", at, text: "existing archive" });
      return "write";
    },
  );
  const original = readFileSync(memory);
  expect((await create()).status).toBe(200);
  expect(readFileSync(first.syncResult.syncedAgentPath, "utf8")).toBe("edited");
  expect(readFileSync(memory)).toEqual(original);
  expect(registry).toHaveBeenCalledTimes(2);
});

it("imports only card assets and never overwrites actor data, including legacy archives", () => {
  const { personasDir } = resolveEmaConfig({ dataRoot });
  const personaDir = join(dataRoot, "card"), target = join(personasDir, "example");
  const cards = [{ personaId: "example", personaDir, contributionId: "fixture", name: "card", displayName: "Example" }];
  const files = [
    ACTOR_STORE_FILE, ACTOR_STORE_FILE + "-wal", ".actor-00000000-0000-4000-8000-000000000000.sqlite-journal",
    ".actor-turn.sqlite", ".chat-session.lock.sqlite", ".creation.json", "chat-session.json",
  ];
  mkdirSync(join(personaDir, ".turns"), { recursive: true });
  writeFileSync(join(personaDir, ".turns", "receipt"), "done");
  writeFileSync(join(personaDir, "persona.toml"), '[persona]\nid="example"\n');
  for (const name of files) writeFileSync(join(personaDir, name), "must not copy");
  importPersonaCard("example", personasDir, cards);
  expect(readdirSync(target)).toEqual(["persona.toml"]);
  const overwrite = () => importPersonaCard("example", personasDir, cards, undefined, { overwrite: true });
  expect(overwrite().success).toBe(true);
  for (const name of files) {
    const existing = join(target, name);
    writeFileSync(existing, "original");
    expect(overwrite).toThrow(/聊天或投递记录/);
    expect(readFileSync(existing, "utf8")).toBe("original");
    rmSync(existing);
  }
  mkdirSync(join(target, ".turns"));
  expect(overwrite).toThrow(/聊天或投递记录/);
  expect(existsSync(join(target, ".turns"))).toBe(true);
});

it("resumes a failed local sync without registering a second time", async () => {
  const { appDataDir } = resolveEmaConfig({ dataRoot });
  const dir = join(appDataDir, "agents", "first_demo", "agent_state");
  registry.mockImplementationOnce(async () => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "skills"), "temporary obstruction");
    return Response.json({ agent: { agentId: "first_demo" } }, { status: 201 });
  });
  expect(await (await create()).json()).toMatchObject({ stage: "sync_pending", retryable: true });
  rmSync(join(dir, "skills"));
  expect(await (await create()).json()).toMatchObject({ stage: "ready" });
  expect(registry).toHaveBeenCalledTimes(1);
});

it("never adopts a foreign agent or overwrites a preexisting persona", async () => {
  const { appDataDir, personasDir } = resolveEmaConfig({ dataRoot });
  const foreign = join(appDataDir, "agents", "first_demo");
  mkdirSync(foreign, { recursive: true });
  expect((await create()).status).toBe(409);
  expect((await create({ ...input, id: "system-agent" })).status).toBe(409);
  mkdirSync(join(personasDir, "legacy"));
  expect((await create({ ...input, id: "legacy" })).status).toBe(409);
  expect(registry).not.toHaveBeenCalled();
  registry.mockResolvedValueOnce(new Response(null, { status: 409 }));
  expect((await create({ ...input, id: "elsewhere" })).status).toBe(409);
  expect(existsSync(join(appDataDir, "agents", "elsewhere"))).toBe(false);
});

it("does not overwrite an alias added between registration attempts", async () => {
  registry.mockResolvedValueOnce(new Response(null, { status: 503 }));
  expect((await create()).status).toBe(503);
  const { personasDir } = resolveEmaConfig({ dataRoot });
  const cardDir = join(dataRoot, "card");
  mkdirSync(cardDir);
  expect(() =>
    importPersonaCard("first_demo", personasDir, [
      {
        personaId: "first_demo",
        personaDir: cardDir,
        name: "card",
        displayName: "Test",
        contributionId: "fixture",
      },
    ]),
  ).toThrow(/正在创建/);
  // Also check an externally restored directory, not just our own import path.
  mkdirSync(join(personasDir, "first_demo"));
  expect((await create()).status).toBe(409);
  expect(registry).toHaveBeenCalledTimes(1);
});

it("never publishes after a missing or mismatched Penguin receipt", async () => {
  registry
    .mockResolvedValueOnce(new Response("<html>signed out</html>"))
    .mockResolvedValueOnce(Response.json({ agent: { agentId: "elsewhere" } }, { status: 201 }))
    .mockRejectedValueOnce(new Error("timeout"));
  for (const id of ["html", "wrong-agent", "timeout"]) {
    expect(await (await create({ ...input, id })).json()).toMatchObject({
      stage: "registration_unknown",
      retryable: false,
    });
  }
  expect(await (await restart().request(prefix + "/personas")).json()).toEqual({ personas: [] });
});

it("does not reserve an id for invalid input", async () => {
  expect((await create({ ...input, id: "1bad" })).status).toBe(400);
  expect((await create({ ...input, id: "con" })).status).toBe(400);
  expect((await create({ ...input, name: "x".repeat(101) })).status).toBe(400);
  expect((await create({ ...input, avatarDataUrl: "data:image/png;base64,***" })).status).toBe(400);
  expect(registry).not.toHaveBeenCalled();
  expect((await create()).status).toBe(200);
});
