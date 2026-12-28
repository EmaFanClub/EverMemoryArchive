import { afterEach, expect, it, vi } from "vitest";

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

it("only creates once on concurrent first sends; sends the exact user text to native tasks, never persona/chat", async () => {
  const h = await host();
  const [first, second] = await Promise.all([h.getTeacherSession(true), h.getTeacherSession(true)]);
  expect(first).toEqual(second);
  expect(h.writes()).toEqual([[agent + "/sessions", { client: "web" }]]);
  expect(h.cache.get(key + "u")).toBe("s1");
  const text = "我在。\n\n请看一下配置。";
  const ready = await h.getTeacherSession(true);
  await expect(h.sendTeacherMessage(ready!, " ")).rejects.toThrow("输入");
  expect(await h.sendTeacherMessage(ready!, text)).toEqual({ sessionId: "s1", userId: "u", running: true });
  expect(h.writes()).toEqual([[agent + "/sessions", { client: "web" }], [tasks, { input: [{ type: "text", text }] }]]);
  h.user.userId = "another";
  await h.getTeacherSession();
  await expect(h.sendTeacherMessage(ready!, text)).rejects.toThrow("变化");
  expect(h.writes()).toHaveLength(2);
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
    expect(h.writes()).toEqual([[tasks, { input: [{ type: "text", text: "消息" }] }]]);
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
