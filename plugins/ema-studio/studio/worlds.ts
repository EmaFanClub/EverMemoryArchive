import { apiUrl, editing, escapeHtml, inspecting, showError, showToast, toErrorMessage } from "./state.js";
import { editFetch } from "./changes.js";
import { editScope, finishEdit } from "./panels.js";
import { refreshAccess, stopAccess } from "./world-access.js";

type World = { id: string; displayName: string; canBind: boolean; boundPersona: string };
type Person = { id: string; name: string };
type QQStatus = {
  configured?: boolean;
  gatewayState?: string;
  gatewayHealth?: { severity: string; alert?: string };
  lastError?: string;
  lastDispatchError?: string;
  inboundCount?: number;
  replyCount?: number;
  observer?: {
    active?: boolean;
    warning?: string;
    party?: { enabled: boolean; toCompanion: number; toOthers: number; unresolved: number; stale: number };
  };
  alerts?: { source: string; severity: string; message: string }[];
};

export function qqStatus(live: QQStatus) {
  const { gatewayState, gatewayHealth, observer, alerts = [] } = live;
  if (gatewayHealth?.severity === "critical")
    return { label: "断连告警", text: [gatewayHealth.alert || "QQ 网关持续断连", live.lastError].filter(Boolean).join(" · "), error: true };
  if (gatewayState === "connecting" || gatewayState === "reconnecting")
    return { label: gatewayState === "connecting" ? "连接中" : "重连中", text: gatewayHealth?.alert || live.lastError };
  if (live.lastError || live.lastDispatchError)
    return { label: live.lastError ? "连接异常" : "回复异常", text: live.lastError || live.lastDispatchError, error: true };
  if (gatewayState !== "ready")
    return { label: live.configured ? "已配置" : "未连接", text: gatewayHealth?.alert };

  const party = observer?.party;
  const permission = alerts.find(a => a.source === "permission");
  const warning = alerts.find(a => a.source === "observer");
  const text = [
    live.inboundCount && `已收 ${live.inboundCount} / 已回 ${live.replyCount || 0}`,
    permission?.message,
    warning?.message || observer?.warning || (observer?.active && "表情观察者已接入"),
    party?.enabled && `Party 本次运行：引用回复角色 ${party.toCompanion}，回复别人 ${party.toOthers}，引用不明 ${party.unresolved}，过时跳过 ${party.stale}`,
  ].filter(Boolean).join(" · ");
  return { label: permission ? "需开群主动权限" : warning ? "在线（观察者异常）" : "在线",
    text, active: true, error: !!permission || warning?.severity === "critical" };
}

async function read(path: string, signal: AbortSignal, init?: RequestInit) {
  const res = await fetch(apiUrl(path), { cache: "no-store", signal, ...init });
  const data = await res.json();
  signal.throwIfAborted();
  if (!res.ok || data?.success === false || data?.ok === false)
    throw Error(data?.error || data?.message || `HTTP ${res.status}`);
  return data;
}

let panel: AbortController | undefined;
const inEditor = () => editing("step-world");

export function stopWorldPolling() {
  panel?.abort();
  panel = undefined;
  stopAccess();
  document.getElementById("world-list")?.replaceChildren();
}

export async function loadWorlds() {
  stopWorldPolling();
  const list = document.getElementById("world-list");
  if (!list || (!inEditor() && !inspecting("step-world"))) return;
  panel = new AbortController();
  const { signal } = panel;
  if (inEditor()) void refreshAccess();
  list.textContent = "正在读取世界列表…";
  try {
    const { worlds, personas } = await read("worlds", signal);
    if (!Array.isArray(worlds) || !Array.isArray(personas)) throw Error("未收到世界列表");
    if (!worlds.length) {
      list.textContent = "当前没有已挂载的世界。";
      return;
    }
    list.replaceChildren(...worlds.map(world => worldRow(world, personas, signal)));
  } catch (error) {
    if (!signal.aborted) list.textContent = "无法读取世界列表：" + toErrorMessage(error);
  }
}

function worldRow(world: World, people: Person[], signal: AbortSignal) {
  const row = document.createElement("article");
  row.className = "world-list-item";
  row.innerHTML = `<div class="world-item-row">
    <div class="world-item-left">
      <div class="world-item-head"><span class="world-item-title">${escapeHtml(world.displayName || world.id)}</span>
        <span class="status-badge">已挂载</span>
      </div>
      <div class="world-item-summary"></div>
    </div>
    <div class="world-item-actions"></div>
  </div>`;
  const actions = row.querySelector<HTMLElement>(".world-item-actions")!;
  if (world.canBind) {
    const name = (p: Person) => !p.name ? p.id :
      people.some(other => other.id !== p.id && other.name === p.name) ? `${p.name}（${p.id}）` : p.name;
    const selected = people.find(p => p.id === world.boundPersona);
    if (inEditor() && (people.length || world.boundPersona)) {
      const select = document.createElement("select");
      select.className = "world-bind-select";
      select.dataset.bindWorld = world.id;
      select.setAttribute("aria-label", "设置默认伙伴");
      select.add(new Option("不设默认伙伴", ""));
      for (const p of people) select.add(new Option("默认伙伴：" + name(p), p.id));
      if (!selected && world.boundPersona) select.add(new Option("当前绑定：" + world.boundPersona, world.boundPersona));
      select.value = world.boundPersona;
      select.onchange = () => void bind(world, select);
      actions.append(select);
    } else {
      const current = selected ? name(selected) : world.boundPersona;
      actions.textContent = current ? "默认伙伴：" + current : inEditor() ? "请先创建或导入伙伴" : "未设置默认伙伴";
    }
  }
  if (world.id === "bilibili" && inEditor()) login(row, signal);
  if (["qqbot", "bilibili", "channel", "web"].includes(world.id)) watch(row, world.id, signal);
  return row;
}

async function bind(world: World, select: HTMLSelectElement) {
  const scope = editScope();
  if (!scope || !inEditor() || !select.isConnected || select.disabled) return;
  const personaId = select.value;
  if (scope.anchor && personaId && personaId !== scope.persona) {
    select.value = world.boundPersona;
    return showError("要绑定其他伙伴，请在该伙伴的「世界连接」里手动操作。");
  }
  select.disabled = true;
  try {
    // Unbinding is never acceptance of a suggestion to bind a companion.
    const manual = scope.anchor && !personaId;
    const res = await editFetch(apiUrl(`worlds/${encodeURIComponent(world.id)}/binding`), personaId ? {
      method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ personaId }),
    } : { method: "DELETE" }, manual ? "manual" : undefined);
    const data = await res.json();
    if (!res.ok || !data.success || !data.saved || data.boundPersona !== personaId)
      throw Error(data.error || data.message || "未能确认默认伙伴，请重新打开核对。");
    world.boundPersona = personaId;
    if (!manual) finishEdit(scope.signal, true);
    if (!scope.signal.aborted) showToast(data.message || (data.applied ? "已生效" : "已保存，尚未确认生效"));
  } catch (error) {
    select.value = world.boundPersona;
    if (!scope.signal.aborted) showError(toErrorMessage(error));
  } finally {
    select.disabled = false;
  }
}

function watch(row: HTMLElement, id: string, signal: AbortSignal) {
  const badge = row.querySelector<HTMLElement>(".status-badge")!;
  const detail = row.querySelector<HTMLElement>(".world-item-summary")!;
  let timer: number | undefined;
  signal.addEventListener("abort", () => window.clearTimeout(timer), { once: true });
  async function refresh() {
    try {
      const live = await read(`world/${id}/status`, signal);
      if (live?.world !== id) throw Error("世界状态不匹配");
      if (id === "qqbot") {
        const status = qqStatus(live);
        badge.textContent = status.label;
        detail.textContent = status.text ?? "";
        badge.classList.toggle("error", !!status.error);
        badge.classList.toggle("active", !!status.active && !status.error);
        if (["connecting", "reconnecting", "ready"].includes(live.gatewayState))
          timer = window.setTimeout(refresh, 2500);
      } else if (id === "bilibili") {
        if (row.querySelector("details[open]")) return;
        badge.textContent = live.authenticated ? "已登录" : "未登录";
        detail.textContent = live.lastBrowseError || (live.lastBrowseCount ? `最近获取 ${live.lastBrowseCount} 条推荐` : "");
      } else if (id === "channel") {
        detail.textContent = live.configured ? "频道：" + live.channels.join("、") : "未配置组织频道";
      } else if (id === "web") {
        detail.textContent = `聊天室 ${live.activeSessions} 个会话。帖子不会自动发给伙伴。`;
      }
    } catch {
      if (signal.aborted) return;
      badge.textContent = "暂时无法读取状态";
      badge.className = "status-badge error";
      detail.textContent = "";
    }
  }
  void refresh();
}

// Browser login is a live account action, not a plugin setting. Only the user starts it.
function login(row: HTMLElement, signal: AbortSignal) {
  const details = document.createElement("details");
  details.className = "bili-auth-panel";
  details.innerHTML = "<summary>B 站登录与推荐</summary><div></div>";
  const body = details.querySelector("div")!;
  const badge = row.querySelector<HTMLElement>(".status-badge")!;
  let timer: number | undefined;
  let busy = false;
  signal.addEventListener("abort", () => window.clearTimeout(timer), { once: true });

  async function run(action: "status" | "qr/start" | "qr/cancel" | "logout" | "browse") {
    if (busy || !details.open || signal.aborted || !inEditor()) return;
    busy = true;
    window.clearTimeout(timer);
    body.querySelectorAll("button").forEach(b => b.disabled = true);
    try {
      if (action === "browse") {
        const data = await read("world/bilibili/actions/browse", signal, {
          method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ maxItems: 6 }),
        });
        if (!data.success) throw Error("未能刷新推荐");
        const items = data.result?.items || [];
        const text = `最近获取 ${items.length} 条推荐`;
        row.querySelector(".world-item-summary")!.textContent = text;
        showToast(text + (items[0]?.title ? `（如：${items[0].title.slice(0, 26)}）` : ""));
        action = "status";
      }
      const auth = await read("world/bilibili/auth/" + action, signal, action === "status" ? undefined : { method: "POST" });
      const qr = auth.qr;
      badge.classList.remove("error");
      badge.textContent = auth.authenticated ? "已登录" : "未登录";
      body.replaceChildren();
      const note = document.createElement("p");
      note.textContent = auth.authenticated
        ? `已登录：${auth.uname || "B站用户"}${auth.uid ? " (UID " + auth.uid + ")" : ""}`
        : "未登录，当前使用游客浏览器。";
      body.append(note);
      const buttons = document.createElement("div");
      buttons.className = "bili-auth-actions";
      function button(label: string, next: typeof action) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "btn btn-secondary btn-sm";
        b.textContent = label;
        b.onclick = () => void run(next);
        buttons.append(b);
      }
      body.append(buttons);
      if (qr.active) {
        button("取消扫码", "qr/cancel");
        if (qr.qrDataUrl?.startsWith("data:image/")) {
          const img = document.createElement("img");
          img.className = "bili-qr-img";
          img.src = qr.qrDataUrl;
          img.alt = "B 站登录二维码";
          body.append(img);
        }
        if (details.open) timer = window.setTimeout(() => run("status"), 1500);
      } else {
        button(auth.authenticated ? "重新扫码切换账号" : "扫码登录", "qr/start");
        if (auth.authenticated) button("退出登录", "logout");
        button("刷新推荐", "browse");
      }
      if (qr.message) body.append(document.createTextNode(qr.message));
      if (action === "logout") showToast("已退出 B 站账号");
    } catch (error) {
      if (!signal.aborted) body.textContent = toErrorMessage(error) + "，请收起后重新打开。";
    } finally {
      busy = false;
    }
  }
  details.ontoggle = () => {
    if (details.open) void run("status");
    else window.clearTimeout(timer);
  };
  row.append(details);
}
