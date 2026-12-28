import { afterEach, expect, it, vi } from "vitest";
import { assistantText, buildSkillsMessage, taskBegin, userText } from "@prismshadow/penguin-core";
import { teacherTranscript } from "../studio/teacher-transcript.js";

afterEach(() => { vi.unstubAllGlobals(); });

const agent = "/api/projects/default_project/agents/default_agent";
const key = "ema.studio.teacher.v1:";
const chat = "/api/sessions/s1";
const tasks = chat + "/tasks";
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
  const writes = () => api.mock.calls.filter(([, x]) => x.method === "POST")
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
  await vi.waitFor(() => expect(h.api).toHaveBeenCalledTimes(4));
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

const turn = "2026-12-28T00:00:00.000Z", later = "2026-12-28T00:01:00.000Z";
const profile = (owner = "小林", id = "a") => Response.json({ persona: { id, profile: { owner } } });

async function proposalDesk(saved?: Map<string, string>) {
  const h = await host("s1");
  saved?.forEach((v, k) => h.cache.set(k, v));
  const current = (await h.getTeacherSession())!;
  h.api.mockClear();
  const { state } = await import("../studio/state.js");
  const { teacherProposals } = await import("../studio/teacher-proposal.js");
  state.personas = [{ id: "a", name: "苍星怜" }, { id: "b", name: "小怜" }];
  state.currentId = "a";
  state.persona = { ...state.personas[0], profile: { owner: "小林" } };
  const changed = vi.fn(), me = () => Response.json({ user: h.user });
  const open = (scope = current) => teacherProposals(scope, t => t === turn || t === later, changed);
  return { ...h, state, open, propose: open(), changed, me };
}

it("saves only the confirmed edit once across remounts and replays the receipt, not the mutation", async () => {
  const h = await proposalDesk();
  expect(h.propose(turn, "怜", "小风")).toBeUndefined();
  expect(h.propose(turn, "a", "小风\n设置")).toBeUndefined();
  expect(h.propose("unconfirmed", "a", "小风")).toBeUndefined();
  const card = h.propose(turn, "苍星", "小风")!;
  expect(card).toMatchObject({ id: "a", name: "苍星怜", value: "小风" });
  expect(h.propose(turn, "a", "另一项")).toBe(card);
  await expect(card.confirm("小林", "林林")).rejects.toThrow();
  expect(h.api).not.toHaveBeenCalled();
  h.api.mockResolvedValueOnce(profile());
  expect(await card.load()).toBe("小林");
  expect(h.api.mock.calls.map(([url]) => url)).toEqual([expect.stringMatching(/\/persona\?id=a$/)]);

  const gate = Promise.withResolvers<Response>(), sent = Promise.withResolvers<void>();
  h.api.mockResolvedValueOnce(h.me()).mockImplementationOnce(() => { sent.resolve(); return gate.promise; });
  const saving = card.confirm("小林", "林林");
  await Promise.race([sent.promise, saving]);
  expect(h.writes()).toEqual([
    [expect.stringMatching(/\/persona\/profile$/), { id: "a", owner: "林林", expected: { owner: "小林" } }],
  ]);
  expect(h.state.persona?.profile?.owner).toBe("小林");
  const remount = h.open()(turn, "苍星", "小风")!;
  expect(remount.result).toBeUndefined();
  expect(() => remount.cancel()).toThrow();
  await expect(card.confirm("小林", "林林")).rejects.toThrow();
  gate.resolve(profile("林林"));
  const receipt = { state: "saved", before: "小林", after: "林林" };
  expect(await saving).toEqual(receipt);
  expect(h.state.persona?.profile?.owner).toBe("林林");
  expect(() => remount.cancel()).toThrow();
  expect(h.propose(turn, "b", "小风")!.cancel()).toEqual({ state: "cancelled" });
  expect(h.api.mock.calls.slice(1).map(([url]) => url)).toEqual(["/api/me", expect.stringMatching(/\/persona\/profile$/)]);

  const fresh = await proposalDesk(h.cache);
  for (const scope of [{ userId: "u2", sessionId: "s1" }, { userId: "u", sessionId: "s2" }]) {
    expect(fresh.open(scope)(turn, "苍星", "小风")!.result).toBeUndefined();
  }
  expect(fresh.propose(later, "苍星", "小风")!.result).toBeUndefined();
  fresh.state.personas = [{ id: "b", name: "苍星雪" }];
  const past = fresh.propose(turn, "苍星", "小风")!;
  expect(past).toMatchObject({ id: "a", name: "苍星怜", result: receipt });
  expect(fresh.propose(turn, "b", "小风")!.result).toEqual({ state: "cancelled" });
  await expect(past.confirm("小林", "林林")).rejects.toThrow();
  expect(() => past.cancel()).toThrow();
  expect(fresh.state.persona?.profile?.owner).toBe("小林");
  await expect(fresh.propose(turn, "b", "小风")!.confirm("小林", "小风")).rejects.toThrow();
  const other = fresh.open()(later, "苍星", "小风")!;
  expect(other.id).toBe("b");
  expect(other.result).toBeUndefined();
  expect(fresh.api).not.toHaveBeenCalled();
});

it("rejects stale writes, mismatched receipts and changes of the pinned chat or signed-in operator", async () => {
  const h = await proposalDesk(), card = h.propose(turn, "a", "小风")!;
  h.api.mockResolvedValueOnce(profile());
  const before = await card.load();
  await expect(card.confirm("旧称呼", card.value)).rejects.toThrow();
  h.api.mockResolvedValueOnce(h.me()).mockResolvedValueOnce(Response.json({ error: "伙伴资料已变化" }, { status: 409 }));
  await expect(card.confirm(before, card.value)).rejects.toThrow("资料已变化");
  h.api.mockResolvedValueOnce(h.me()).mockResolvedValueOnce(profile(card.value, "b"));
  await expect(card.confirm(before, card.value)).rejects.toThrow("伙伴");
  expect(h.writes()).toHaveLength(2);
  expect(h.state.persona?.profile?.owner).toBe(before);
  expect(card.result).toBeUndefined();
  expect(h.open()(turn, "a", "小风")!.result).toBeUndefined();
  h.api.mockClear();
  h.api.mockImplementationOnce(async () => { h.cache.set(key + "u", "s2"); return h.me(); });
  await expect(card.confirm(before, card.value)).rejects.toThrow("会话已变化");
  h.cache.set(key + "u", "s1");
  h.user.userId = "other";
  await expect(card.confirm(before, card.value)).rejects.toThrow();
  expect(h.changed).toHaveBeenCalledOnce();
  expect(h.api.mock.calls.map(([url]) => url)).toEqual(["/api/me", "/api/me"]);
  expect(card.result).toBeUndefined();
});

it("accepts a unique roster name but never redirects a reviewed card after the roster changes", async () => {
  const h = await proposalDesk();
  expect(h.propose(turn, "无此人", "小风")).toBeUndefined();
  h.state.personas[1].displayName = "a";
  expect(h.propose(later, "a", "小风")!.id).toBe("a");
  const card = h.propose(turn, "苍星", "小风")!;
  expect(card).toMatchObject({ id: "a" });
  h.api.mockResolvedValueOnce(profile());
  const before = await card.load();
  h.state.personas[1].displayName = "苍星雪";
  await expect(card.confirm(before, card.value)).rejects.toThrow();
  h.state.personas.shift();
  await expect(card.confirm(before, card.value)).rejects.toThrow();
  await expect(h.open()(turn, "苍星", "小风")!.load()).rejects.toThrow("重新提议");
  expect(h.api).toHaveBeenCalledOnce();
  const fresh = await proposalDesk(h.cache);
  fresh.state.personas = h.state.personas;
  const restored = fresh.propose(turn, "苍星", "小风")!;
  expect(restored.id).toBe("a");
  expect(restored.name).not.toBe("苍星雪");
  await expect(restored.load()).rejects.toThrow("重新提议");
  expect(fresh.api).not.toHaveBeenCalled();
});
