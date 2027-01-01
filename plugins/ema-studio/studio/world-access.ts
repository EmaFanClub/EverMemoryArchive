import { apiUrl, editing, showError } from "./state.js";
type Row = {
  id: string;
  world: string;
  provider: string;
  scope: string;
  kind: "read" | "write" | "send" | "control";
  purpose: string;
  label: string;
  state: "pending" | "granted" | "revoked" | "denied" | "expired";
  available: boolean;
  until?: number;
  persistent: boolean;
  canPersist: boolean;
};
const titles = {
  pending: "待处理",
  granted: "已允许",
  denied: "已拒绝",
  revoked: "已撤销",
  expired: "已到期",
};
const kinds = { read: "读取", write: "写入", send: "发送", control: "控制" };
const make = (tag: string, label = "") => {
  const n = document.createElement(tag);
  n.textContent = label;
  return n;
};
let signature = "",
  timer: number | undefined,
  epoch = 0,
  busy = false;

export function stopAccess() {
  ++epoch;
  window.clearTimeout(timer);
  busy = false;
  signature = "";
  const block = document.getElementById("world-access");
  if (block) { block.hidden = true; block.replaceChildren(); }
}

type Decision = { state: "granted"; duration: number | "always" } | { state: "denied" | "revoked" };
async function call(id?: string, decision?: Decision | null) {
  const response = await fetch(apiUrl(id ? `access/worlds/${encodeURIComponent(id)}` : "access/worlds"), {
    method: decision === null ? "DELETE" : decision ? "PUT" : "GET",
    credentials: "same-origin",
    cache: "no-store",
    headers: { "x-ema-workbench": "world-access", ...(decision && { "Content-Type": "application/json" }) },
    body: decision ? JSON.stringify(decision) : undefined,
  });
  if (!response.ok) throw Error((await response.json()).error || "无法读取世界权限。");
  return response;
}
function entry(row: Row) {
  const box = make("article"),
    info = make("div"),
    buttons = make("div");
  const label = row.persistent
    ? "始终允许 · 直到撤销"
    : row.state === "granted"
      ? row.until
        ? new Date(row.until).toLocaleString() + " 到期"
        : "本次运行期间"
      : titles[row.state];
  info.append(
    make("b", row.world + " → " + row.provider + " · " + kinds[row.kind] + "「" + row.label + "」"),
    make("p", row.purpose),
    make("small", label + "  /  " + row.scope),
  );
  const act = (name: string, decision: Decision | null) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "btn btn-secondary btn-sm";
    b.textContent = name;
    b.addEventListener("click", async () => {
      if (busy || !b.isConnected || !editing("step-world")) return;
      busy = true;
      const id = ++epoch;
      window.clearTimeout(timer);
      b.disabled = true;
      try {
        await call(row.id, decision);
      } catch (e) {
        if (id === epoch && editing("step-world")) showError(e instanceof Error ? e.message : "操作未生效");
      } finally {
        if (id === epoch) {
          // Retire stale controls before fetching the authoritative list.
          stopAccess();
          void refreshAccess();
        }
      }
    });
    buttons.appendChild(b);
  };
  if (row.state === "pending") {
    if (row.available) {
      act("15 分钟", { state: "granted", duration: 900 });
      act("1 小时", { state: "granted", duration: 3600 });
      act("本次运行", { state: "granted", duration: 0 });
      if (row.canPersist) act("始终允许", { state: "granted", duration: "always" });
    } else info.append(make("p", "请先到提供方配置数据来源。"));
    act("拒绝", { state: "denied" });
  } else if (row.state === "granted") {
    if (row.canPersist && !row.persistent) act("改为始终允许", { state: "granted", duration: "always" });
    act("撤销", { state: "revoked" });
  } else act("允许重新申请", null);
  box.append(info, buttons);
  return box;
}
function render(rows: Row[]) {
  const block = document.getElementById("world-access");
  if (!block) return;
  const key = JSON.stringify(rows);
  if (key === signature && !block.hidden) return;
  signature = key;
  block.hidden = false;
  const title = make(
    "h3",
    "访问权限 · " + rows.filter((r) => r.state === "pending").length + " 待处理",
  );
  block.replaceChildren(
    title,
    make(
      "p",
      rows.length
        ? "仅对指定世界生效。始终允许可跨重启保留，随时可以撤销。"
        : "尚无申请。安装世界不会自动授予访问权限。",
    ),
  );
  for (const tag of ["pending", "granted", "denied", "revoked", "expired"] as const) {
    const group = rows.filter((r) => r.state === tag);
    if (!group.length) continue;
    block.append(make("h4", titles[tag]), ...group.map(entry));
  }
}
export async function refreshAccess() {
  const block = document.getElementById("world-access");
  if (!block || busy || !editing("step-world")) return;
  if (timer) clearTimeout(timer);
  const id = ++epoch;
  try {
    const response = await call();
    const rows = (await response.json()).requests;
    if (!Array.isArray(rows)) throw Error();
    if (id === epoch && editing("step-world")) render(rows);
  } catch {
    if (id === epoch && editing("step-world")) {
      signature = "";
      block.hidden = false;
      block.textContent = "访问权限 · 暂时无法连接，稍后自动重试。";
    }
  } finally {
    if (id === epoch && editing("step-world"))
      timer = window.setTimeout(() => void refreshAccess(), 4200);
  }
}
