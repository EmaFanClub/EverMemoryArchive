import { afterEach, expect, it, vi } from "vitest";
import { assistantText, buildSkillsMessage, taskBegin, userText } from "@prismshadow/penguin-core";
import { teacherTranscript } from "../studio/teacher-transcript.js";

afterEach(() => { vi.unstubAllGlobals(); });

const agent = "/api/projects/default_project/agents/default_agent";
const key = "ema.studio.teacher.v1:";
const chat = "/api/sessions/s1";
const tasks = chat + "/tasks";
const studio = "/api/plugins/@penguinharness/use-ema/studio", receiptsUrl = studio + "/sessions/s1/receipts";
const briefUrl = receiptsUrl + "?userId=u&brief=1", cursor = receiptsUrl + "/cursor";
const session = { projectId: "default_project", agentId: "default_agent", sessionId: "s1", status: "idle" };

async function host(saved?: string) {
  vi.resetModules();
  const location = { pathname: agent + "/workbenches/ema/ui/index.html" };
  const cache = new Map<string, string>();
  if (saved) cache.set(key + "u", saved);
  const user = { userId: "u", isAdmin: true };
  const routes = new Map<string, unknown>([
    ["/api/me", { user }],
    [agent + "/plugins", { skills: [{ name: "ema-teacher" }] }],
    ["/api/cli/commands", { commands: [{ package: "@penguinharness/use-ema", key: "ema.setup" }] }],
    [agent + "/sessions", { session }],
    [chat, { session }],
    [studio + "/receipts?userId=u", { receipts: [], count: 0, through: 0, summary: "" }],
    [briefUrl, { receipts: [], count: 0, through: 0, summary: "" }],
    [tasks, { sessionId: "s1", queued: false }],
  ]);
  const api = vi.fn(async (url: string, init: RequestInit) => {
    expect(init.credentials).toBe("same-origin");
    expect(init.cache).toBe("no-store");
    if (!routes.has(url)) throw Error("unexpected request: " + url);
    const result = await routes.get(url);
    if (result instanceof Error) throw result;
    if (result instanceof Response) return result;
    return Response.json(result, { status: url === tasks ? 202 : url === agent + "/sessions" ? 201 : 200 });
  });
  vi.stubGlobal("window", { location });
  vi.stubGlobal("localStorage", { getItem: cache.get.bind(cache), setItem: cache.set.bind(cache) });
  vi.stubGlobal("fetch", api);
  const writes = () => api.mock.calls.filter(([url, x]) => x.method === (url === cursor ? "PUT" : "POST"))
    .map(([url, x]) => [url, JSON.parse(String(x.body))]);
  const bridge = await import("../studio/teacher-session.js");
  return { ...bridge, location, cache, user, routes, api, writes };
}

it("lands on Teacher without creating, installing or running anything; only restores this user's own id", async () => {
  const h = await host();
  expect(await h.getTeacherSession()).toBeUndefined();
  expect(h.api.mock.calls.map(([url]) => url)).toEqual(["/api/me"]);
  h.cache.set(key + "u", "s1");
  h.routes.set(chat, { session: { ...session, status: "running" } });
  expect(await h.getTeacherSession()).toEqual({ sessionId: "s1", userId: "u", running: true });
  h.user.userId = "another";
  await expect(h.getTeacherSession(true)).rejects.toThrow("变化");
  expect(await h.getTeacherSession()).toBeUndefined();
  expect(h.writes()).toEqual([]);
});

it("only creates once and selects ema-teacher on the native task without rewriting the prompt", async () => {
  const h = await host();
  const [first, second] = await Promise.all([h.getTeacherSession(true), h.getTeacherSession(true)]);
  expect(first).toEqual(second);
  expect(h.writes()).toEqual([[agent + "/sessions", { client: "web" }]]);
  expect(h.cache.get(key + "u")).toBe("s1");
  const text = "\n\n我在。\n\n请看一下配置。\n";
  const ready = await h.getTeacherSession(true);
  await expect(h.sendTeacherMessage(ready!, " ")).rejects.toThrow("输入");
  expect(await h.sendTeacherMessage(ready!, text)).toEqual({ sessionId: "s1", userId: "u", running: true });
  expect(h.writes()).toEqual([
    [agent + "/sessions", { client: "web" }],
    [tasks, { input: [{ type: "text", text: buildSkillsMessage(["ema-teacher"], text) }] }],
  ]);
  h.user.userId = "another";
  await h.getTeacherSession();
  await expect(h.sendTeacherMessage(ready!, text)).rejects.toThrow("变化");
  expect(h.writes()).toHaveLength(2);
});

it("removes exactly one native Teacher prefix from user history and keeps literal markers and blank lines", () => {
  const view = teacherTranscript();
  const mark = (text: string) => buildSkillsMessage(["ema-teacher"], text);
  const original = ["普通消息", "正文：" + mark("示例"), buildSkillsMessage(["ema-world"], "其他技能")];
  const body = mark("\n\n保留空行\n");
  [taskBegin(), ...original.map(text => userText(text)), userText(mark(body)), userText(mark("\n\n原文")),
    assistantText(mark("答复"))].forEach(view.accept);
  expect(view.rows.map(row => row.text)).toEqual([...original, body, "\n\n原文", mark("答复")]);
});

it.each([{ archived: true }, { client: "workbench" }, { projectId: "other" }, { agentId: "another" }, { sessionId: "mismatch" }, null])(
  "never adopts an invalid saved session %j and only replaces it on demand", async patch => {
    const h = await host("old");
    h.routes.set("/api/sessions/old", patch ? { session: { ...session, sessionId: "old", ...patch } } : new Response(null, { status: 404 }));
    expect(await h.getTeacherSession()).toBeUndefined();
    expect(h.writes()).toEqual([]);
    expect((await h.getTeacherSession(true))?.sessionId).toBe("s1");
    expect(h.writes()).toEqual([[agent + "/sessions", { client: "web" }]]);
  },
);

it("refuses the wrong host, non-admin and missing Teacher skills or command before sending", async () => {
  const h = await host("s1");
  const restored = (await h.getTeacherSession())!;
  await expect(h.sendTeacherMessage(restored, "越权")).rejects.toThrow("变化");
  h.api.mockClear();
  h.location.pathname = "/app/another/default_agent/ema";
  await expect(h.getTeacherSession(true)).rejects.toThrow("默认项目");
  expect(h.api).not.toHaveBeenCalled();
  h.location.pathname = "/app/default_project/default_agent/ema";
  h.user.isAdmin = false;
  await expect(h.getTeacherSession(true)).rejects.toThrow("管理员");
  h.user.isAdmin = true;
  h.routes.set("/api/cli/commands", { commands: [] });
  await expect(h.getTeacherSession(true)).rejects.toThrow("Ema 技能");
  h.routes.set("/api/cli/commands", { commands: [{ package: "@penguinharness/use-ema", key: "ema.setup" }] });
  h.routes.set(agent + "/plugins", { skills: [] });
  await expect(h.getTeacherSession(true)).rejects.toThrow("Ema 技能");
  expect(h.writes()).toEqual([]);
});

it("a changed login cannot inherit a draft before the first session has even been created", async () => {
  const h = await host();
  const changed = vi.fn();
  expect(await h.getTeacherSession(false, changed)).toBeUndefined();
  expect(changed).not.toHaveBeenCalled();
  h.user.userId = "another";
  await expect(h.getTeacherSession(true, changed)).rejects.toThrow("变化");
  expect(changed).toHaveBeenCalledOnce();
  expect(h.writes()).toEqual([]);
  await h.getTeacherSession();
  expect((await h.getTeacherSession(true))?.userId).toBe("another");
  expect(h.cache.has(key + "u")).toBe(false);
});

it("rebinds only to the matching, unarchived Penguin replacement after a 202, without replay", async () => {
  const h = await host("s1");
  h.routes.set(tasks, { sessionId: "s2", queued: true });
  h.routes.set("/api/sessions/s2", { session: { ...session, sessionId: "s2", status: "running" } });
  const ready = (await h.getTeacherSession(true))!;
  expect(await h.sendTeacherMessage(ready, "消息")).toEqual({ sessionId: "s2", userId: "u", running: true });
  expect(h.cache.get(key + "u")).toBe("s2");
  await expect(h.sendTeacherMessage(ready, "消息")).rejects.toThrow("变化");
  expect(h.writes()).toHaveLength(1);
});

it.each([401, 403, 404, 409, 500, "network", "wrong-agent", "missing-id"])(
  "does not retry, invent a completion or transfer ownership on %s", async failure => {
    const h = await host("s1");
    const ready = (await h.getTeacherSession(true))!;
    h.routes.set(tasks, typeof failure === "number" ? Response.json({ error: { code: "task_in_progress" } }, { status: failure })
      : failure === "network" ? Error("offline") : failure === "missing-id" ? {} : { sessionId: "s2" });
    h.routes.set("/api/sessions/s2", { session: { ...session, sessionId: "s2", agentId: "other" } });
    const changed = vi.fn();
    await expect(h.sendTeacherMessage(ready, "消息", changed)).rejects.toThrow(/登录|无权|404|正忙|核对/);
    expect(changed).toHaveBeenCalledTimes(failure === 401 || failure === 403 ? 1 : 0);
    expect(h.cache.get(key + "u")).toBe("s1");
    expect(h.writes()).toEqual([[tasks, { input: [{ type: "text", text: buildSkillsMessage(["ema-teacher"], "消息") }] }]]);
  },
);

it("clears the previous owner's view on re-entry; late 401 from a previous visit cannot clear the new one", async () => {
  const h = await host("s1");
  const changed = vi.fn();
  await h.getTeacherSession(false, changed);
  let release!: (r: Response) => void;
  h.api.mockImplementationOnce(() => new Promise<Response>(resolve => { release = resolve; }));
  const stale = h.getTeacherSession(false, changed);
  h.user.userId = "b";
  h.cache.set(key + "b", "s2");
  h.routes.set("/api/sessions/s2", { session: { ...session, sessionId: "s2" } });
  const next = (await h.getTeacherSession(false, changed))!;
  expect(next.userId).toBe("b");
  expect(changed).toHaveBeenCalledOnce();
  release(new Response(null, { status: 401 }));
  await expect(stale).rejects.toThrow("变化");
  expect(await h.teacherRunning(next)).toBe(false);
  expect(changed).toHaveBeenCalledOnce();
  h.user.isAdmin = false;
  await expect(h.getTeacherSession(false, changed)).rejects.toThrow("管理员");
  expect(changed).toHaveBeenCalledTimes(2);
  expect(h.writes()).toEqual([]);
});

it("checks session ownership and installation concurrently, then resolves ambiguous history via one session read", async () => {
  const h = await host("s1");
  let release!: (r: unknown) => void;
  h.routes.set(chat, new Promise(resolve => { release = resolve; }));
  const opening = h.getTeacherSession(true);
  await vi.waitFor(() => expect(h.api).toHaveBeenCalledTimes(5));
  expect(h.writes()).toEqual([]);
  release({ session });
  const accepted = await h.sendTeacherMessage((await opening)!, "确认");
  h.api.mockClear();
  h.routes.set(chat, { session: { ...session, status: "compacting" } });
  expect(await h.teacherRunning(accepted)).toBe(true);
  expect(h.api.mock.calls.map(([url]) => url)).toEqual([chat]);
  h.routes.set(chat, { session: { ...session, archived: true } });
  await expect(h.teacherRunning(accepted)).rejects.toThrow("变化");
});

it("carries the server brief on one native task and waits for both its acceptance and its own completion", async () => {
  const h = await host("s1");
  const text = "\n\n上次改了什么？\n", summary = "2 项已完成：资料、语音。";
  h.routes.set(briefUrl, { receipts: [], count: 2, through: 9, summary });
  h.routes.set(cursor, { ok: true });
  let accept!: () => void;
  h.routes.set(tasks, new Promise(resolve => { accept = () => resolve({ sessionId: "s1" }); }));
  const desk = (await h.getTeacherSession(true))!;
  const send = h.sendTeacherMessage(desk, text);
  const brief = JSON.parse(String(h.api.mock.calls.at(-1)![1].body)).input[1].text;
  expect(brief).toContain(summary);
  expect(h.writes()).toEqual([[tasks, { input: [
    { type: "text", text: buildSkillsMessage(["ema-teacher"], text) }, { type: "text", text: brief },
  ] }]]);
  await h.acknowledgeTeacherBrief({ ...desk, userId: "other" }, brief);
  const completion = h.acknowledgeTeacherBrief(desk, brief);
  expect(h.writes()).toHaveLength(1);
  accept();
  await Promise.all([send, completion]);
  await h.acknowledgeTeacherBrief(desk, brief);
  expect(h.writes().slice(1)).toEqual([[cursor, { through: 9, userId: "u" }]]);
});

it("finishes the previous ACK before reading the next brief without losing an intervening save", async () => {
  const h = await host("s1"), ack = Promise.withResolvers<{ ok: boolean }>();
  h.routes.set(briefUrl, { receipts: [], count: 1, through: 2, summary: "旧内容" });
  h.routes.set(cursor, ack.promise);
  const first = (await h.getTeacherSession(true))!;
  await h.sendTeacherMessage(first, "第一次");
  const brief = () => JSON.parse(String(h.api.mock.calls.at(-1)![1].body)).input[1].text;
  const confirming = h.acknowledgeTeacherBrief(first, brief());
  const second = h.getTeacherSession(true);
  await vi.waitFor(() => expect(h.api.mock.calls.filter(([url]) => url === chat)).toHaveLength(2));
  expect(h.api.mock.calls.filter(([url]) => url === briefUrl)).toHaveLength(1);
  h.routes.set(briefUrl, { receipts: [], count: 1, through: 3, summary: "刚保存" });
  ack.resolve({ ok: true });
  await confirming;
  await h.sendTeacherMessage((await second)!, "第二次");
  expect(brief()).toContain("刚保存");
  expect(brief()).not.toContain("旧内容");
  expect(h.writes().map(([url]) => url)).toEqual([tasks, cursor, tasks]);
});

it("keeps unconfirmed changes on the server for the next send, without retrying a task", async () => {
  const h = await host("s1");
  h.routes.set(briefUrl, { receipts: [], count: 1, through: 2, summary: "修改资料" });
  const desk = (await h.getTeacherSession(true))!;
  await h.sendTeacherMessage(desk, "这次呢？");
  const brief = JSON.parse(String(h.api.mock.calls.at(-1)![1].body)).input[1].text;
  await h.acknowledgeTeacherBrief(desk, brief + "另一轮");
  expect(h.writes()).toHaveLength(1);
  h.routes.set(cursor, Error("offline"));
  await h.acknowledgeTeacherBrief(desk, brief);
  await h.sendTeacherMessage((await h.getTeacherSession(true))!, "下一次");
  expect(h.writes().map(([url]) => url)).toEqual([tasks, cursor, tasks]);
  expect(JSON.parse(String(h.api.mock.calls.at(-1)![1].body)).input[1].text).toBe(brief);
});

it("never forwards a concurrent brief for a retired conversation to its replacement", async () => {
  const h = await host("s1");
  h.routes.set(briefUrl, { receipts: [], count: 1, through: 2, summary: "旧会话称呼" });
  h.routes.set(chat, { session: { ...session, archived: true } });
  h.routes.set(agent + "/sessions", { session: { ...session, sessionId: "s2" } });
  h.routes.set("/api/sessions/s2/tasks", Response.json({ sessionId: "s2" }, { status: 202 }));
  await h.sendTeacherMessage((await h.getTeacherSession(true))!, "现在呢？");
  expect(h.writes().at(-1)).toEqual(["/api/sessions/s2/tasks", {
    input: [{ type: "text", text: buildSkillsMessage(["ema-teacher"], "现在呢？") }],
  }]);
});

it("never redirects a reviewed proposal to a new namesake, including on a history replay", async () => {
  const h = await host("s1"), session = (await h.getTeacherSession())!;
  const { state } = await import("../studio/state.js");
  const { teacherProposals } = await import("../studio/teacher-proposal.js");
  const turn = "2026-12-28T00:00:00.000Z";
  const edit = { action: "persona", persona: "苍星", fields: { owner: "小风" } } as const;
  const pin = { turn, id: "a", name: "苍星怜", target: "苍星", editAction: "persona" };
  const history = (receipts: object[] = []) => {
    h.routes.set(receiptsUrl + "?userId=u", { receipts, count: 0, through: 0, summary: "" });
    return teacherProposals(session, t => t === turn, () => false, () => { throw Error("Unexpected editor"); });
  };
  state.personas = [{ id: "b", name: "苍星雪" }];
  const unknown = await history();
  expect(unknown("incomplete", edit)).toBeUndefined();
  expect(unknown(turn, edit)?.disabled).toBe(true);
  expect((await history([pin]))(turn, edit)?.disabled).toBe(true);
  const result = { state: "saved", text: "已修改称呼", before: "小林", after: "林林" };
  const past = await history([{ ...pin, result }]);
  expect(past(turn, edit)).toMatchObject({ label: "苍星怜", result });
  expect(past(turn, edit)?.attach).toBeUndefined();
  expect(past(turn, { ...edit, persona: "b" })?.disabled).toBe(true);
  expect(h.writes()).toEqual([]);
});
