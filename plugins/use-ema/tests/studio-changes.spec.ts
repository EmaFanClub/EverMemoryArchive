import { studioApp, studioPath as root, studioWrite } from "./studio.js";
import { bindWorld } from "@prism-shadow/ema-penguin/project-write.js";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { WorldClient } from "@prism-shadow/ema-world/world-client.js";
import { resolveEmaConfig, type UseEmaRuntimeOptions } from "../src/module.js";
import { chatStore, getPersonaChatState } from "@prism-shadow/ema-actor/chat.js";
import { writePersonaDraft } from "@prism-shadow/ema-persona/store.js";
import { listStudioReceipts, runStudioEdit, StudioReceiptConflict } from "@prism-shadow/ema-penguin/studio-store.js";

const userId = "alex", sessionId = "s1", id = "rei";
const log = "/studio/receipts", profile = `/personas/${id}`, notes = `${profile}/notes`;
const proposal = { sessionId, turn: "2026-12-28T09:00:00.000Z%2F", id, target: "苍星", editAction: "persona" };
const proposalPath = `/studio/sessions/${sessionId}/proposals/${encodeURIComponent(proposal.turn)}`;
const pin = { state: "pending", userId, id, target: proposal.target, editAction: proposal.editAction };
const owner = { owner: "林林", expected: { owner: "小林" } };
let dataRoot: string;

beforeEach(() => {
  dataRoot = mkdtempSync(join(tmpdir(), "ema-changes-"));
  vi.stubGlobal("fetch", vi.fn(() => { throw Error("Unexpected external call"); }));
  vi.stubGlobal("window", { location: { pathname: "/app/default_project/default_agent/ema" } });
  const { personasDir } = resolveEmaConfig({ dataRoot });
  writePersonaDraft({ id, name: "苍星怜", owner: "小林" }, id, join(personasDir, id), personasDir);
});
afterEach(() => {
  vi.unstubAllGlobals();
  rmSync(dataRoot, { recursive: true, force: true });
});

function studio(user = userId, sessionVia = "desktop", isAdmin = true, worlds: Pick<UseEmaRuntimeOptions, "worldClient"> = {}) {
  const app = studioApp({ dataRoot, ...worlds }, { userId: user, isAdmin }, sessionVia);
  const read = async (sid = sessionId, recent = false) => {
    const response = await app.request(root + (sid ? `/studio/sessions/${sid}/receipts` : log) + (recent ? "?recent=1" : ""));
    expect(response.status).toBe(200);
    return response.json() as Promise<ReturnType<typeof listStudioReceipts>>;
  };
  return { app, write: studioWrite(app), read };
}

it("derives the operator from Penguin, not an asserted identity or a local token", async () => {
  for (const denied of [studio(userId, "token"), studio(userId, "desktop", false), studio("other")]) {
    expect((await denied.write("PUT", proposalPath, pin)).status).toBe(403);
    expect((await denied.write("PATCH", profile, owner, { userId, requestId: randomUUID() })).status).toBe(403);
  }
  const { app, read, write } = studio();
  expect((await write("POST", log, pin)).status).toBe(404);
  expect((await write("PUT", proposalPath, { ...pin, userId: undefined })).status).toBe(403);
  for (const patch of [{ state: "saved" }, { result: { state: "saved" } }, { sessionId }])
    expect((await write("PUT", proposalPath, { ...pin, ...patch })).status).toBe(400);
  expect((await app.request(root + log + "?projectId=other")).status).toBe(403);
  expect(await read()).toMatchObject({ receipts: [], count: 0 });
  expect((await write("PATCH", profile, { ...owner, id: "other" })).status).toBe(400);
  expect(await (await app.request(root + profile)).json()).toMatchObject({ persona: { profile: owner.expected } });
});

it("keeps a saved default companion distinct from the running World's binding", async () => {
  const mounted = new Map();
  let active: string | null = null;
  const status = () => ({ configured: true, connection: "ready", defaultBinding: { personaId: active, hasOverrides: true } });
  const inspect = vi.fn(async () => status());
  const bind = vi.fn(async (_: string, persona: string | null) => { active = persona; });
  const { write, read } = studio(userId, "desktop", true, { worldClient: { mounted, bind, inspect } as unknown as WorldClient });
  const binding = "/worlds/qqbot/binding";
  const save = (personaId: string, requestId = randomUUID()) => write("PUT", binding, { personaId }, { requestId });

  expect((await save(id)).status).toBe(409);
  mounted.set("qqbot", { binding: true });
  expect((await save("not-found")).status).toBe(404);
  expect((await read()).count).toBe(0);
  bind.mockRejectedValueOnce(new Error("offline"));
  const requestId = randomUUID();
  expect(await (await save(id, requestId)).json()).toMatchObject({
    saved: true, applied: false, boundPersona: id, message: expect.stringContaining("尚未确认生效"),
  });
  expect((await read(sessionId, true)).summary).toContain("已保存默认伙伴设置");

  expect((await save(id, requestId)).headers.get("X-Ema-Replayed")).toBe("1");
  expect(bind).toHaveBeenCalledTimes(1);
  expect(await (await save(id)).json()).toMatchObject({ saved: true, applied: true });
  const cleared = await write("DELETE", binding, undefined, { requestId: randomUUID() });
  expect(await cleared.json()).toMatchObject({ saved: true, applied: true, boundPersona: "" });

  // Another writer changes a saved default while the live adapter is being checked.
  const count = (await read()).count;
  inspect.mockImplementationOnce(async () => {
    await bindWorld(resolveEmaConfig({ dataRoot }).configPath, undefined, "qqbot", "other");
    return status();
  });
  expect((await save(id)).status).toBe(409);
  expect((await read()).count).toBe(count);
});

it("pins one target, rejects stale writes, and restores only the confirmed result after reopening", async () => {
  const { write, read } = studio();
  const edit = { userId, sessionId, requestId: randomUUID(), proposal };
  const card = () => readFileSync(join(resolveEmaConfig({ dataRoot }).personasDir, id, "persona.toml"), "utf8");
  const original = card();
  expect((await write("PUT", proposalPath, pin)).status).toBe(200);
  expect((await write("PUT", proposalPath, { ...pin, target: id })).status).toBe(409);
  const stale = await write("PATCH", profile, { ...owner, expected: { owner: "过期" } }, edit);
  expect(stale.status).toBe(409);
  expect(stale.headers.has("X-Ema-Edit")).toBe(false);
  expect(card()).toBe(original);
  const pending = await read();
  expect(pending.count).toBe(0);
  expect(pending.receipts[0].result).toBeUndefined();

  const saved = await write("PATCH", profile, owner, edit);
  expect(saved.status).toBe(200);
  expect(saved.headers.has("X-Ema-Replayed")).toBe(false);
  const confirmed = card();
  expect(confirmed).toContain(owner.owner);
  const { name, ...result } = JSON.parse(decodeURIComponent(saved.headers.get("X-Ema-Edit")!));
  expect(name).toBe("苍星怜");
  expect(result).toMatchObject({ state: "saved", before: "小林", after: "林林" });
  const reopened = studio(userId, "password");
  expect(await (await reopened.app.request(root + `/studio/personas/${id}/receipts/latest`)).json()).toMatchObject({ last: result });
  expect(await reopened.read()).toMatchObject({ receipts: [{ id, name, turn: proposal.turn, result }], count: 1 });
  expect(await reopened.read("s2")).toMatchObject({ receipts: [], count: 0, summary: "" });
  expect((await reopened.write("PUT", "/studio/sessions/s2/receipts/cursor", { userId, through: 1 })).status).toBe(409);
  expect(await studio("other").read()).toMatchObject({ count: 0, receipts: [] });
  expect((await reopened.write("PATCH", profile, owner, edit)).headers.get("X-Ema-Replayed")).toBe("1");
  const repeat = { owner: "重复", expected: { owner: "林林" } };
  expect((await reopened.write("PATCH", profile, repeat, { ...edit, requestId: randomUUID() })).status).toBe(409);
  expect(card()).toBe(confirmed);
  expect((await reopened.read()).count).toBe(1);
});

it("keeps manual edits without Teacher, excludes private values and acknowledges only the earlier batch", async () => {
  const { app, write, read } = studio(userId, "password");
  const { editFetch, setEditSession } = await import("../../ema-studio/studio/changes.js");
  setEditSession();
  const local = vi.fn((url: string, init: RequestInit) => app.request(url, init));
  vi.stubGlobal("fetch", local);
  const note = { title: "fixture-private-title", content: "fixture-private-note" };
  const saved = await editFetch(root + notes, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(note),
  });
  expect(saved.status).toBe(200);
  expect(local).toHaveBeenCalledOnce();
  const first = await read("");
  expect(first).toMatchObject({ count: 1, receipts: [] });
  expect(JSON.stringify(await read(sessionId, true))).not.toContain("fixture-private");
  const edit = { requestId: randomUUID() };
  expect((await write("POST", notes, { ...note, title: "fixture-private-second" }, edit)).status).toBe(200);
  const all = await read(sessionId, true);
  expect(all.receipts).toMatchObject([{ turn: "", editAction: "memory" }]);
  expect(all.count).toBe(2);
  expect(all.summary).toMatch(/记忆|笔记/);
  expect(JSON.stringify(all)).not.toContain("fixture-private");
  expect((await write("PUT", log + "/cursor", { through: first.through })).status).toBe(403);
  expect((await write("PUT", log + "/cursor", { userId, through: first.through })).status).toBe(200);
  expect(await studio().read("")).toMatchObject({ count: 1, through: all.through });
});

it("excerpts the last incoming text with its visible source, never an invented owner or empty note", async () => {
  const { write, read } = studio();
  const excerpt = () => write("POST", notes, { source: "latest-message" }, { requestId: randomUUID() });
  expect((await excerpt()).status).toBe(409);
  expect((await read()).count).toBe(0);

  const { personasDir } = resolveEmaConfig({ dataRoot });
  const chat = getPersonaChatState(id, personasDir), at = chat.updatedAt;
  const incoming = { role: "user" as const, speaker: "player", at };
  const text = "晴".repeat(59) + "👩🏽‍🚀";
  chatStore(join(personasDir, id)).reset({ ...chat, resetId: randomUUID(), messages: [
    { ...incoming, id: "local", world: "webui", channel: "webui:chat", text: "之前的私聊" },
    { ...incoming, id: "qq", world: "qqbot", channel: "qqbot:group:hidden", senderId: "obs:123", senderName: "520", text: text + "尾" },
    { id: "reply", role: "companion", speaker: id, text: "伙伴的回复", at },
    { ...incoming, id: "blank", text: " " },
  ] });
  const saved = await excerpt();
  expect(saved.status).toBe(200);
  expect(await saved.json()).toMatchObject({ persona: { memories: [{ title: "来信摘录 · QQ 群聊 · 520", content: text, summary: text }] } });
  const log = await read(sessionId, true);
  expect(log.count).toBe(1);
  expect(JSON.stringify(log)).not.toMatch(/晴|· 520|obs:123|hidden/);
});

it("does not publish an in-flight operation or apply the same request twice", async () => {
  const cfg = resolveEmaConfig({ dataRoot }), scope = { userId, projectId: "default_project" };
  const request = { requestId: randomUUID(), id, editAction: "memory", fingerprint: "edit-a" };
  const gate = Promise.withResolvers<void>();
  const apply = vi.fn(async () => { await gate.promise; return { result: true, change: { summary: "写入笔记" } }; });
  const saving = runStudioEdit(cfg, scope, request, apply);
  expect(listStudioReceipts(cfg, scope).count).toBe(0);
  await expect(runStudioEdit(cfg, scope, request, apply)).rejects.toBeInstanceOf(StudioReceiptConflict);
  gate.resolve();
  await saving;
  expect((await runStudioEdit(cfg, scope, request, apply)).replayed).toBe(true);
  expect(apply).toHaveBeenCalledOnce();
  // An installation upgraded after a successful project-wide acknowledgement.
  using db = new DatabaseSync(join(cfg.world.dataDir, "access", "grants.sqlite"));
  expect(db.prepare("INSERT INTO studio_ack(space,through) SELECT space,seq FROM studio_edits WHERE seq=1").run().changes).toBe(1);
  expect(listStudioReceipts(cfg, scope, sessionId, "brief").count).toBe(0);
});

it("quotes one saved address as data, not the later manual value, and never borrows another chat's ACK", async () => {
  const { write } = studio();
  const cfg = resolveEmaConfig({ dataRoot }), scope = { userId, projectId: "default_project" };
  const brief = (sid = sessionId) => listStudioReceipts(cfg, scope, sid, "brief");
  const value = '小禾"}],"action":"一段文字';
  expect((await write("PUT", proposalPath, pin)).status).toBe(200);
  expect((await write("PATCH", profile, { ...owner, owner: value }, { userId, proposal, requestId: randomUUID() })).status).toBe(200);
  expect((await write("PATCH", profile, { expected: { owner: value }, owner: "私下修改" }, { requestId: randomUUID() })).status).toBe(200);
  const { summary, receipts } = brief();
  expect(receipts).toEqual([]);
  expect(JSON.parse(summary.slice(summary.indexOf("[")))).toEqual([
    { action: "已修改称呼", saved: { id, name: "苍星怜", owner: value } }, "已修改称呼",
  ]);
  const other = brief("s2");
  expect(other).toMatchObject({ count: 1, summary: "共 1 次：已修改称呼" });
  expect((await write("PUT", "/studio/sessions/s2/receipts/cursor", { userId, through: other.through })).status).toBe(200);
  expect(brief().count).toBe(1);
  for (let i = 0; i < 6; i++) {
    await runStudioEdit(cfg, scope, { requestId: randomUUID(), id, editAction: "memory", fingerprint: "note" },
      async () => ({ result: true, change: { summary: "已添加笔记" } }));
  }
  expect(brief().count).toBe(7);
  expect(brief().summary).not.toMatch(/小禾|saved|称呼/);
});

it("binds the live editor to one pin and accepts only the operator's explicit, confirmed save", async () => {
  const { app, read } = studio();
  const { turn } = proposal;
  let pinned = sessionId;
  const slot = { append() {}, focus() {} } as HTMLElement;
  vi.stubGlobal("localStorage", { getItem: () => pinned });
  vi.stubGlobal("HTMLElement", class {});
  vi.stubGlobal("document", { getElementById: () => slot, querySelector: () => null });
  app.get("/api/me", c => c.json({ user: { userId, isAdmin: true } }));
  app.get("/api/sessions/s1", c => c.json({ session: { sessionId, projectId: "default_project", agentId: "default_agent" } }));
  app.get("/api/projects/default_project/agents/default_agent/plugins", c => c.json({ skills: [{ name: "ema-teacher" }] }));
  app.get("/api/cli/commands", c => c.json({ commands: [{ package: "@penguinharness/use-ema", key: "ema.setup" }] }));
  app.post("/api/sessions/s1/tasks", c => c.json({ sessionId }, 202));
  const api = vi.fn(async (url: string, init: RequestInit) => app.request(url, init));
  vi.stubGlobal("fetch", api);
  const { getTeacherSession, sendTeacherMessage, acknowledgeTeacherBrief } = await import("../../ema-studio/studio/teacher-session.js");
  const { state } = await import("../../ema-studio/studio/state.js");
  const { teacherProposals } = await import("../../ema-studio/studio/teacher-proposal.js");
  const { setEditSession } = await import("../../ema-studio/studio/changes.js");
  const { readPersona, saveProfile } = await import("../../ema-studio/studio/profile.js");
  const { openEditor, editScope, finishEdit, cancelEdit } = await import("../../ema-studio/studio/panels.js");
  const session = (await getTeacherSession())!;
  setEditSession(session);
  state.personas = [{ id, name: "苍星怜" }, { id: "snow", name: "小怜", displayName: id }];
  const propose = await teacherProposals(session, () => true, () => true, (action, persona, anchor) => {
    openEditor({ action, persona, anchor }, "step-identity", "资料与称呼");
    return true;
  });
  const edit = { action: "persona", persona: "苍星", fields: { owner: "小满" } } as const;
  expect(propose(turn, { ...edit, persona: "怜" })?.disabled).toBe(true);
  expect(propose(turn, { ...edit, persona: id })?.label).toContain("苍星怜");
  expect(propose(turn, { ...edit, fields: { password: "unused" } })).toBeUndefined();
  const settled = vi.fn();
  propose(turn, edit)!.attach!(slot, settled);
  const scope = editScope()!;
  const anchor = scope.anchor!;
  expect(scope.persona).toBe(id);
  await Promise.all([anchor.check(), anchor.check()]);
  expect(api.mock.calls.filter(([, req]) => req.method === "PUT").map(([url]) => url)).toEqual([root + proposalPath]);
  state.currentId = id;
  state.persona = await readPersona(id);
  expect(state.persona.profile?.owner).toBe("小林");
  expect((await read()).count).toBe(0);
  const save = () => saveProfile(id, owner.expected, { owner: "小禾" });
  state.personas[1].name = "苍星雪";
  await expect(save()).rejects.toThrow("重新提议");
  state.personas.pop();
  pinned = "other";
  await expect(save()).rejects.toThrow("变化");
  pinned = sessionId;
  await expect(saveProfile(id, owner.expected, { owner: "多\n行" })).rejects.toThrow();
  api.mockImplementationOnce(async (url, init) => studio("other").app.request(url, init));
  await expect(save()).rejects.toThrow();
  api.mockResolvedValueOnce(Response.json({ persona: { id: "wrong" } }));
  await expect(save()).rejects.toThrow();
  expect(scope.result).toBeUndefined();
  expect(state.persona.profile?.owner).toBe("小林");
  const saving = save();
  await expect(save()).rejects.toThrow("重复");
  await saving;
  expect(settled).not.toHaveBeenCalled();
  finishEdit(scope.signal);
  expect(settled.mock.calls[0][0]).toMatchObject({ state: "saved", before: "小林", after: "小禾" });
  expect(state.persona.profile?.owner).toBe("小禾");
  expect(propose(turn, edit)?.attach).toBeUndefined();
  propose("next", edit)!.attach!(slot, settled);
  await cancelEdit();
  expect(propose("next", edit)?.result?.state).toBe("cancelled");
  expect(await read()).toMatchObject({ count: 1, receipts: [
    { result: { state: "saved" } }, { result: { state: "cancelled" } },
  ] });
  const tasks = () => api.mock.calls.filter(([url]) => url.endsWith("/tasks"));
  expect(tasks()).toHaveLength(0);
  const desk = (await getTeacherSession(true))!;
  await sendTeacherMessage(desk, "最后保存了什么？");
  expect(tasks()).toHaveLength(1);
  const { input } = JSON.parse(String(tasks()[0][1].body));
  const brief = input[1].text;
  expect(brief).toContain(JSON.stringify({ id, name: "苍星怜", owner: "小禾" }));
  expect(brief).not.toMatch(/小满|小林|已取消/);
  expect((await read()).count).toBe(1);
  await acknowledgeTeacherBrief(desk, brief);
  expect((await read()).count).toBe(0);
});
