import { afterEach, expect, it, vi } from "vitest";
import { openTeacherSession, placeTeacherEntry } from "../workbenches/ema/ui/src/teacher-session.js";

afterEach(() => { vi.unstubAllGlobals(); });

function host() {
  const origin = "https://penguin.test", base = "/api/projects/default_project/agents/default_agent";
  const location = { origin, pathname: base + "/workbenches/ema/ui/index.html" };
  const cache = new Map<string, string>(), visits: string[] = [];
  const open = vi.fn(() => {
    const tab = { opener: {}, closed: false, close: vi.fn(), location: { replace(url: string) {
      // Sandboxed workbenches may only navigate their own popup.
      expect(tab.opener).not.toBeNull();
      visits.push(url);
    } } };
    return tab;
  });
  const user = { userId: "u", isAdmin: true };
  const session = { projectId: "default_project", agentId: "default_agent", sessionId: "s1" };
  const routes = new Map<string, unknown>([
    ["/api/me", { user }],
    [base + "/plugins", { skills: [{ name: "ema-teacher" }] }],
    ["/api/cli/commands", { commands: [{ package: "@penguinharness/use-ema", key: "ema.setup" }] }],
    [base + "/sessions", { session }],
    ["/api/sessions/s1", { session }],
  ]);
  const api = vi.fn(async (url: string, _init: RequestInit) => {
    if (!routes.has(url)) throw Error("unexpected request");
    return Response.json(routes.get(url));
  });
  vi.stubGlobal("window", { open, location });
  vi.stubGlobal("localStorage", { getItem: cache.get.bind(cache), setItem: cache.set.bind(cache) });
  vi.stubGlobal("fetch", api);
  return { visits, open, user, routes, api, writes: () => api.mock.calls.filter(([, x]) => x.method === "POST") };
}

it("moves the same Teacher entry without opening a session or requesting access", () => {
  const h = host();
  const label = { textContent: "在 Penguin 打开 Teacher" };
  const button = { disabled: true, nextElementSibling: null as unknown, querySelector: () => label };
  const anchor = () => ({ before: vi.fn(function (this: unknown, node: unknown) {
    expect(node).toBe(button);
    button.nextElementSibling = this;
  }) });
  const home = anchor(), bar = anchor();
  const nodes = new Map<string, unknown>([
    ["teacher-open", button], ["teacher-note", home], ["topbar-budget-pill", bar],
  ]);
  vi.stubGlobal("document", { getElementById: (id: string) => nodes.get(id) });
  placeTeacherEntry(false);
  placeTeacherEntry(false);
  expect(bar.before).toHaveBeenCalledOnce();
  expect(label.textContent).toBe("问 Teacher");
  placeTeacherEntry(true);
  expect(home.before).toHaveBeenCalledOnce();
  expect(label.textContent).toBe("在 Penguin 打开 Teacher");
  expect(button.disabled).toBe(true);
  expect(h.open).not.toHaveBeenCalled();
  expect(h.api).not.toHaveBeenCalled();
});

it("opens one native Teacher session per user; no tasks, persona chat or agent history", async () => {
  const h = host();
  await Promise.all([openTeacherSession(), openTeacherSession()]);
  await openTeacherSession();
  expect(h.visits).toEqual(["https://penguin.test/chat/s1", "https://penguin.test/chat/s1"]);
  expect(h.writes()).toHaveLength(1);
  expect(JSON.parse(String(h.writes()[0][1].body))).toEqual({ client: "web" });
  h.user.userId = "another";
  await openTeacherSession();
  expect(h.writes()).toHaveLength(2);
});

it("closes the blank popup when the user or host cannot run Teacher", async () => {
  const h = host();
  h.user.isAdmin = false;
  await expect(openTeacherSession()).rejects.toThrow("管理员");
  h.user.isAdmin = true;
  h.routes.set("/api/cli/commands", { commands: [] });
  await expect(openTeacherSession()).rejects.toThrow("EMA Teacher");
  for (const r of h.open.mock.results) expect(r.value.close).toHaveBeenCalledOnce();
  expect(h.writes()).toHaveLength(0);
});
