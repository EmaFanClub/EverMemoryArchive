// This is a LOCAL Penguin action. Do not route it via the remote persona's
// apiUrl(), the agent, chat, a custom scheme or a public HTTP listener.
const endpoint = "/api/plugins/@penguinharness/ema-world-vrc/desktop/vrc";
const glyph =
  '<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 5.8h12a3 3 0 0 1 3 2.6l.9 7a2.4 2.4 0 0 1-2.4 2.7h-2.7c-2.4 0-2.6-3.5-4.8-3.5s-2.4 3.5-4.8 3.5H4.5a2.4 2.4 0 0 1-2.4-2.7l.9-7A3 3 0 0 1 6 5.8Z"/><path d="M7 10v1m10-1v1"/></svg>';

const messages: Record<string, [string, string]> = {
  checking: ["正在确认本机状态", "检查 VRChat 是否可用…"],
  primary: [
    "一起去 VRChat",
    "你的窗口会保留。将另外打开一个桌面窗口，首次请用陪伴账号登录，不要选择你的 Steam 账号。",
  ],
  ready: [
    "先打开自己的 VRChat？",
    "如果准备一起玩，建议先从 Steam 打开你自己的窗口。现在只打开陪伴窗口，Steam 也会显示运行中。",
  ],
  starting: ["正在打开 VRChat", "等独立窗口出现即可。关闭此提示不会中断启动。"],
  running: [
    "陪伴窗口已打开",
    "请在 VRChat 中确认是陪伴账号。若停在登录页，请使用 VRChat 账号登录。",
  ],
  missing: ["没有找到 VRChat", "请先通过 Steam 安装并打开一次 VRChat，再回来重试。"],
  unavailable: ["本机尚未提供 VRChat 入口", "请在本机 Penguin 安装或启用 ema-world-vrc 插件，再回来重试。"],
  conflict: [
    "暂时不能再开一个窗口",
    "其他窗口或应用正在使用预留的位置。请先检查已有的 VRChat 窗口。",
  ],
  unsupported: [
    "需要本机 Penguin",
    "请从安装了 VRChat 的 Windows 电脑打开 Penguin，并更新这台电脑的 EMA 插件。",
  ],
  expired: ["窗口状态有变化", "请重新确认本机状态，再决定是否打开。"],
  failed: ["还没确认窗口已打开", "先看看 VRChat 或 Steam 有没有提示。这里不会自动再开一个。"],
  unknown: ["暂时无法确认本机状态", "请检查本机 Penguin 和 VRChat 是否可用。没有自动重试启动。"],
};

export function vrcDoor(anchor: HTMLElement) {
  const button = document.createElement("button");
  button.id = "ema-vrc";
  button.type = "button";
  button.className = "btn btn-secondary btn-sm";
  button.setAttribute("aria-label", "一起去 VRChat");
  button.setAttribute("aria-haspopup", "dialog");
  button.title = "一起去 VRChat";
  button.innerHTML = glyph + "<span>一起去 VRChat</span>";
  anchor.after(button);
  let current: HTMLDialogElement | undefined;
  function show() {
    if (current?.open || !button.isConnected) return;
    const modal = document.createElement("dialog");
    modal.id = "ema-vrc-door";
    modal.setAttribute("aria-labelledby", "ema-vrc-title");
    modal.setAttribute("aria-describedby", "ema-vrc-detail");
    modal.innerHTML =
      "<header>" +
      glyph +
      '<span>VRChat</span><button type="button" aria-label="关闭">×</button></header>' +
      '<section aria-live="polite"><h2 id="ema-vrc-title"></h2><p id="ema-vrc-detail"></p></section>' +
      '<footer><button type="button" data-cancel>取消</button><button type="button" data-go hidden></button></footer>';
    document.body.append(modal);
    current = modal;
    const title = modal.querySelector("h2")!,
      desc = modal.querySelector("p")!;
    const cancel = modal.querySelector<HTMLButtonElement>("[data-cancel]")!;
    const go = modal.querySelector<HTMLButtonElement>("[data-go]")!;
    let token = "",
      pending = false,
      timer = 0,
      stage = "checking";
    let ctrl: AbortController | undefined;
    const end = Date.now() + 118000;
    function draw(s: string) {
      stage = Object.hasOwn(messages, s) ? s : "unknown";
      modal.dataset.stage = stage;
      [title.textContent, desc.textContent] = messages[stage];
      const canLaunch = (stage === "primary" || stage === "ready") && !!token;
      go.hidden =
        !canLaunch && !["expired", "failed", "unknown", "conflict", "missing"].includes(stage);
      go.textContent = canLaunch
        ? stage === "primary"
          ? "打开陪伴窗口"
          : "只打开陪伴窗口"
        : "重新检查";
      go.disabled = false;
      cancel.textContent = go.hidden ? "关闭" : "取消";
    }
    async function run(operation: "prepare" | "status" | "open") {
      if (pending || current !== modal || !modal.open) return;
      pending = true;
      const open = operation === "open";
      const headers: Record<string, string> = { "X-EMA-VRC": operation };
      if (open) headers["X-EMA-Ticket"] = token;
      token = "";
      if (operation !== "status") draw(open ? "starting" : "checking");
      ctrl = new AbortController();
      const id = window.setTimeout(() => ctrl?.abort(), 13000);
      try {
        const res = await fetch(endpoint, {
          method: "POST",
          credentials: "same-origin",
          mode: "same-origin",
          cache: "no-store",
          referrerPolicy: "same-origin",
          redirect: "error",
          headers,
          signal: ctrl.signal,
        });
        if (current !== modal || !modal.open) return;
        if (res.status === 404) {
          draw("unavailable");
          return;
        }
        if (
          [401, 403, 405].includes(res.status) ||
          !res.headers.get("content-type")?.includes("application/json")
        ) {
          draw("unsupported");
          return;
        }
        const data = await res.json();
        if (current !== modal || !modal.open) return;
        if (operation === "prepare" && res.ok && typeof data?.ticket === "string")
          token = data.ticket;
        const next = data?.stage;
        if ((next === "ready" || next === "primary") && !token) {
          draw("failed");
          return;
        }
        if (next === "starting") {
          if (Date.now() > end) {
            draw("failed");
            return;
          }
          timer = window.setTimeout(() => void run("status"), 2700);
        }
        draw(next);
      } catch {
        if (current === modal) draw(open ? "failed" : "unknown");
      } finally {
        window.clearTimeout(id);
        pending = false;
      }
    }
    go.onclick = () => void run(token ? "open" : "prepare");
    cancel.onclick = modal.querySelector<HTMLButtonElement>("header button")!.onclick = () =>
      modal.close();
    modal.addEventListener("keydown", (e) => {
      if (e.key === "Escape") e.stopPropagation();
    });
    modal.onclose = () => {
      if (current === modal) current = undefined;
      window.clearTimeout(timer);
      ctrl?.abort();
      token = "";
      modal.remove();
      if (button.isConnected) button.focus();
    };
    modal.showModal();
    void run("prepare");
  }
  button.onclick = show;
  return () => {
    current?.close();
    button.remove();
  };
}
