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

async function call(body?: unknown): Promise<Row[]> {
  const response = await fetch(apiUrl("access/worlds"), {
    method: body ? "POST" : "GET",
    credentials: "same-origin",
    cache: "no-store",
    headers: {
      "x-ema-workbench": "world-access",
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await response.json();
  if (!response.ok || !Array.isArray(json.requests))
    throw Error(json.error || "无法读取世界权限。");
  return json.requests;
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
  const act = (name: string, action: string, duration?: number | "always") => {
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
        const rows = await call({ id: row.id, action, duration });
        if (id === epoch && editing("step-world")) render(rows);
      } catch (e) {
        if (id === epoch && editing("step-world")) showError(e instanceof Error ? e.message : "操作未生效");
      } finally {
        if (id === epoch) {
          busy = false;
          b.disabled = false;
          void refreshAccess();
        }
      }
    });
    buttons.appendChild(b);
  };
  if (row.state === "pending") {
    if (row.available) {
      act("15 分钟", "allow", 900);
      act("1 小时", "allow", 3600);
      act("本次运行", "allow", 0);
      if (row.canPersist) act("始终允许", "allow", "always");
    } else info.append(make("p", "请先到提供方配置数据来源。"));
    act("拒绝", "deny");
  } else if (row.state === "granted") {
    if (row.canPersist && !row.persistent) act("改为始终允许", "allow", "always");
    act("撤销", "revoke");
  } else act("允许重新申请", "reset");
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
    const rows = await call();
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
