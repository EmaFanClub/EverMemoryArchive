import { ackReceipts, readReceipts } from "./changes.js";
import { TEACHER_BRIEF_PREFIX, TEACHER_SKILL_PREFIX } from "./teacher-transcript.js";

// Only the user's pinned Penguin conversation. Never pick a recent chat by title.
const agent = "/api/projects/default_project/agents/default_agent";
const validId = (id: unknown): id is string =>
  typeof id === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(id) && id !== "new";

export type TeacherSession = { sessionId: string; userId: string; running?: boolean; lastActiveAt?: string };
type Session = { sessionId: string; agentId: string; projectId: string; archived?: boolean; status?: string; client?: string; lastActiveAt?: string };
type Brief = { text: string; through: number; sessionId?: string };
type Owner = {
  userId: string; key: string; verified?: string; creating?: Promise<TeacherSession | undefined>;
  prepared?: Brief; pending?: Brief & { accepted: Promise<{ sessionId: string }> };
  acknowledging?: Promise<void>;
};
type OwnerChanged = () => void;
let owner: Owner | undefined;
let desk = 0;

const changed = "Ema 账号或会话已变化，请重新打开会话。";
const uncertain = "未能确认 Ema 是否收到消息，请先核对会话记录，不要重复发送。";

function forget(notify?: OwnerChanged) {
  if (!owner) return;
  owner = undefined;
  notify?.();
}

async function request<T>(url: string, notify?: OwnerChanged, body?: object): Promise<T> {
  const active = desk;
  const task = body && url.endsWith("/tasks");
  const res = await fetch(url, {
    credentials: "same-origin", cache: "no-store",
    ...(body && { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
  }).catch(() => { throw Error(task ? uncertain : "无法连接 Penguin。"); });
  const data = await res.json().catch(() => null);
  if (active !== desk) throw Error(changed);
  if (res.status === 401 || res.status === 403) {
    forget(notify);
    throw Error(res.status === 401 ? "请先登录 Penguin。" : "当前账号无权访问 Ema。");
  }
  if (res.status === 404 && !body && url.startsWith("/api/sessions/")) return {} as T;
  if (data?.error?.code === "no_default_model") throw Error("请先在 Penguin 中设置默认模型。");
  if (res.status === 409 && ["task_in_progress", "compacting"].includes(data?.error?.code))
    throw Error("Ema 会话正忙，请稍后再发送。");
  if (data?.error?.code === "session_unrecoverable") throw Error("Penguin 无法恢复这个 Ema 会话。");
  if (task && (res.status >= 500 || (res.ok && (res.status !== 202 || !data)))) throw Error(uncertain);
  if (!res.ok || !data) throw Error("无法访问 Ema（" + res.status + "）。");
  return data;
}

async function lookup(id: string, notify?: OwnerChanged): Promise<Session | undefined> {
  const { session } = await request<{ session?: Session }>("/api/sessions/" + id, notify);
  return session?.sessionId === id && own(session) ? session : undefined;
}

function own(session?: Session): session is Session {
  return session?.projectId === "default_project" && session.agentId === "default_agent" &&
    !session.archived && (!session.client || session.client === "web") && validId(session.sessionId);
}

const busy = (s: Session) => s.status === "running" || s.status === "compacting";

function bind(user: Owner, session: Session, save: boolean): TeacherSession {
  if (owner !== user || !own(session)) throw Error(changed);
  if (save) {
    user.verified = session.sessionId;
    try { localStorage.setItem(user.key, session.sessionId); } catch { /* private browsing */ }
  }
  return { userId: user.userId, sessionId: session.sessionId, running: busy(session),
    ...(session.lastActiveAt && { lastActiveAt: session.lastActiveAt }) };
}

async function checkInstallation(notify?: OwnerChanged) {
  const [{ skills }, { commands }] = await Promise.all([
    request<{ skills: { name: string }[] }>(agent + "/plugins", notify),
    request<{ commands: { package: string; key: string }[] }>("/api/cli/commands", notify),
  ]);
  if (!skills?.some(s => s.name === "ema-teacher") ||
      !commands?.some(c => c.package === "@penguinharness/use-ema" && c.key === "ema.setup"))
    throw Error("请在 Penguin 的默认 Agent 上安装或更新 Ema 技能。");
}

function pinned(user: Owner) {
  try { return localStorage.getItem(user.key); } catch { return user.verified; }
}

async function resolve(user: Owner, create: boolean, notify?: OwnerChanged): Promise<TeacherSession | undefined> {
  const saved = pinned(user);
  const id = validId(saved) ? saved : undefined;
  const [session, changes] = await Promise.all([
    id ? lookup(id, notify) : undefined,
    create ? Promise.resolve(user.acknowledging)
      .then(() => readReceipts(id, user.userId, id ? "brief" : false)).catch(() => undefined) : undefined,
    create ? checkInstallation(notify) : undefined,
  ]);
  if (owner !== user || (create && pinned(user) !== saved)) throw Error(changed);
  // A concurrent read for an archived session must never follow its replacement.
  if (create) user.prepared = (!id || session) && changes?.count && changes.summary && changes.through > 0 ?
    { sessionId: id, through: changes.through, text: TEACHER_BRIEF_PREFIX + "截至第 " + changes.through + " 项：" + changes.summary } : undefined;
  if (session) return bind(user, session, create);
  if (!create) return;
  const created = await request<{ session: Session }>(agent + "/sessions", notify, { client: "web" });
  return bind(user, created.session, true);
}

async function adminId(notify?: OwnerChanged) {
  const { user } = await request<{ user?: { userId: string; isAdmin: boolean } }>("/api/me", notify);
  if (!user?.userId || user.isAdmin !== true) {
    forget(notify);
    throw Error("请使用 Penguin 管理员账号打开 Ema。");
  }
  return user.userId;
}

export async function getTeacherSession(create = false, notify?: OwnerChanged): Promise<TeacherSession | undefined> {
  const { pathname } = window.location;
  if (!pathname.startsWith(agent + "/workbenches/ema/ui/") &&
      !/^\/app\/default_project\/default_agent\/ema(?:\/|$)/.test(pathname))
    throw Error("请从 Penguin 默认项目的默认 Agent 打开 EMA Studio。");
  if (!create) ++desk; // Ignore replies from a previous visit, including a late sign-out.
  const userId = await adminId(notify);
  if (owner?.userId !== userId) {
    // A draft written before an account switch must not silently follow the new login.
    if (owner) {
      forget(notify);
      if (create) throw Error(changed);
    }
    owner = { userId, key: "ema.studio.teacher.v1:" + userId };
  }
  const current = owner;
  if (!create) return resolve(current, false, notify);
  return current.creating ??= resolve(current, true, notify).finally(() => { current.creating = undefined; });
}

export function teacherUserId() { return owner?.userId; }

function verifiedOwner(session: TeacherSession, sending = false) {
  const user = owner;
  if (!user || user.userId !== session.userId || !validId(session.sessionId) ||
      (sending ? user.verified : pinned(user)) !== session.sessionId) throw Error(changed);
  return user;
}

// A local Studio edit must still belong to the pinned conversation, without starting a task.
export function checkTeacherScope(session: TeacherSession) {
  verifiedOwner(session);
}

// A replayed task_end racing the 202 may be from an earlier task.
export async function teacherRunning(session: TeacherSession, notify?: OwnerChanged): Promise<boolean> {
  const user = verifiedOwner(session);
  const current = await lookup(session.sessionId, notify);
  if (!current || user !== verifiedOwner(session) ||
      (current.status !== "idle" && !busy(current))) throw Error(changed);
  return busy(current);
}

// Live completion can beat the POST response. A replay or a 202 alone never advances the cursor.
export async function acknowledgeTeacherBrief(session: TeacherSession, text: string) {
  const user = owner, pending = user?.pending;
  if (user?.userId !== session.userId || pending?.text !== text || (pending.sessionId && pending.sessionId !== session.sessionId)) return;
  user.pending = undefined;
  // Reserve the ACK before awaiting acceptance so a fast follow-up cannot read a stale cursor.
  user.acknowledging = pending.accepted.then(accepted => {
    if (accepted.sessionId !== session.sessionId || verifiedOwner(session) !== user) return;
    return ackReceipts(pending.through, session.userId, pending.sessionId);
  }).catch(() => { /* Unacknowledged edits return on the next natural message. */ });
  await user.acknowledging;
}

// Call immediately after getTeacherSession(true). A 202 accepts a task, not a reply.
export async function sendTeacherMessage(session: TeacherSession, text: string, notify?: OwnerChanged): Promise<TeacherSession> {
  const user = verifiedOwner(session, true);
  if (!text.trim()) throw Error("请先输入消息。");
  const brief = user.prepared;
  user.prepared = undefined;
  if (brief?.sessionId && (brief.sessionId !== session.sessionId || pinned(user) !== brief.sessionId)) throw Error(changed);
  const input = [{ type: "text", text: TEACHER_SKILL_PREFIX + text }];
  if (brief) input.push({ type: "text", text: brief.text });
  const accepted = request<{ sessionId: string }>("/api/sessions/" + session.sessionId + "/tasks", notify, { input });
  user.pending = brief && { ...brief, accepted };
  const { sessionId } = await accepted;
  if (owner !== user || user.verified !== session.sessionId || !validId(sessionId)) throw Error(uncertain);
  if (sessionId === session.sessionId) return { ...session, running: true };
  // A missing Trace can make Penguin continue under a new id. Never replay the task.
  const healed = await lookup(sessionId, notify);
  if (!healed || user.verified !== session.sessionId) throw Error(uncertain);
  return bind(user, healed, true);
}
