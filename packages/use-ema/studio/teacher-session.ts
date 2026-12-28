// Use Penguin's real agent chat: Studio must never dispatch Teacher messages as a persona.
const agent = "/api/projects/default_project/agents/default_agent";
const validId = (id: unknown): id is string =>
  typeof id === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(id) && id !== "new";

type Session = { sessionId: string; agentId: string; projectId: string; archived?: boolean };

// Move the original button with its click handler and busy state. Changing
// a view must never start an agent task or open a session.
export function placeTeacherEntry(home: boolean) {
  const button = document.getElementById("teacher-open");
  const anchor = document.getElementById(home ? "teacher-note" : "topbar-budget-pill");
  if (!button || !anchor || button.nextElementSibling === anchor) return;
  button.querySelector("span")!.textContent = home ? "在 Penguin 打开 Teacher" : "问 Teacher";
  anchor.before(button);
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { credentials: "same-origin", cache: "no-store", ...init });
  if (res.status === 401) throw Error("请先登录 Penguin。");
  if (res.status === 403) throw Error("请使用 Penguin 管理员账号打开 Teacher。");
  if (res.status === 404 && url.startsWith("/api/sessions/")) return {} as T;
  if (res.status === 400 && (await res.json().catch(() => null))?.error?.code === "no_default_model")
    throw Error("请先在 Penguin 中设置默认模型。");
  if (!res.ok) throw Error("无法打开 Teacher（" + res.status + "）。");
  return res.json();
}

async function sessionId(tab: Window): Promise<string> {
  const { user } = await request<{ user?: { userId: string; isAdmin: boolean } }>("/api/me");
  if (!user?.userId || user.isAdmin !== true) throw Error("请使用 Penguin 管理员账号打开 Teacher。");
  const [{ skills }, { commands }] = await Promise.all([
    request<{ skills: { name: string }[] }>(agent + "/plugins"),
    request<{ commands: { package: string; key: string }[] }>("/api/cli/commands"),
  ]);
  if (!skills?.some(s => s.name === "ema-teacher") ||
      !commands?.some(c => c.package === "@penguinharness/use-ema" && c.key === "ema.setup"))
    throw Error("请在 Penguin 的默认 Agent 上安装或更新 EMA Teacher。");

  // Never use the latest chat or search titles; resume only the session this bridge created.
  const key = "ema.studio.teacher.v1:" + user.userId;
  const own = (s?: Session) => s?.projectId === "default_project" &&
    s.agentId === "default_agent" && !s.archived && validId(s.sessionId);
  let saved: string | null = null;
  try { saved = localStorage.getItem(key); } catch { /* private browsing */ }
  if (validId(saved)) {
    const { session } = await request<{ session?: Session }>("/api/sessions/" + saved);
    if (session?.sessionId === saved && own(session)) return saved;
  }
  if (tab.closed) throw Error("已取消打开 Teacher。");
  const { session } = await request<{ session: Session }>(agent + "/sessions", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ client: "web" }),
  });
  if (!own(session)) throw Error("无法确认 Teacher 会话所属的 Agent。");
  try { localStorage.setItem(key, session.sessionId); } catch { /* allow one-off use */ }
  return session.sessionId;
}

let opening = false;
export async function openTeacherSession(): Promise<Window | undefined> {
  if (opening) return;
  const { pathname, origin } = window.location;
  if (!pathname.startsWith(agent + "/workbenches/ema/ui/") &&
      !/^\/app\/default_project\/default_agent\/ema(?:\/|$)/.test(pathname))
    throw Error("请从 Penguin 默认项目的默认 Agent 打开 EMA Studio。");

  // The workbench iframe permits popups, not top navigation. Open before the first await.
  const tab = window.open("about:blank", "_blank");
  if (!tab) throw Error("请允许 Penguin 打开新窗口，随后再试。");
  opening = true;
  try {
    const id = await sessionId(tab);
    if (!tab.closed) {
      // Chromium denies a sandboxed iframe navigation once it is no longer the opener.
      tab.location.replace(origin + "/chat/" + id);
      tab.opener = null;
      return tab;
    }
  } catch (error) {
    tab.close();
    throw error;
  } finally {
    opening = false;
  }
}
