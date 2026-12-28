import { nightSea } from "./night-sea.js";
import { state } from "./state.js";
import type { ChatMessageItem } from "./types.js";

// This is a projection of the Studio conversation, not a second chat session.
export function lastLine(messages: readonly ChatMessageItem[], owner: string) {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.role === "companion" && m.speaker === owner && m.text?.trim())
      return { id: m.id, text: m.text };
  }
  return undefined;
}

const icon = (d: string) =>
  '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="' +
  d +
  '"/></svg>';
const back = icon("M15 4 7 12l8 8");
const feather = icon(
  "M3 21 14 10M6 18c-1-4 .6-7.4 4-10L21 3l-2.2 7.2-4.2 2.3 2.5.5c-2.3 3.9-6.6 5-11.1 5Z",
);
const send = icon("M2 10.5 21.5 3l-6.7 18-4.5-7-8.3-3.5Zm8.3 3.5L21.5 3M10 14v5l3-2");
const emblem =
  '<svg class="ema-moon" width="37" height="34" viewBox="0 0 40 36" fill="none" aria-hidden="true"><path d="M26 27A13 13 0 0 1 12 6C2 10 1 24 11 29a13 13 0 0 0 15-2Z" fill="currentColor"/><path d="M22 5C21.3 12.7 20 14 14 15c6 1 7.3 2.3 8 10 .8-7.7 2.1-9 8-10-5.9-1-7.2-2.3-8-10Zm10 0-.7 2.2L29 8l2.3.7L32 11l.8-2.3L35 8l-2.2-.8Z" fill="#ffe6b0"/><path d="M7 21C-9 39 36 15 33 13" stroke="currentColor" stroke-width=".8" opacity=".75"/></svg>';
const history = icon("M4 11a8 8 0 1 1 2 7 M4 5v6h6 M12 8v5l3 2");
const clean = icon("M3 9V4h5 M16 4h5v5 M21 15v5h-5 M8 20H3v-5 M12 9v6 M9 12h6");
const settings = icon(
  "M3 7h4m4 0h10 M3 17h10m4 0h4 M11 7a2 2 0 1 0-4 0 2 2 0 1 0 4 0 M17 17a2 2 0 1 0-4 0 2 2 0 1 0 4 0",
);
const audio = icon("M3 10v4 M7 7v10 M12 4v16 M17 8v8 M21 11v2");

export function theatre(panel: HTMLElement, play: (id: string) => void, stop: () => void) {
  const chat = panel.closest<HTMLElement>(".chat-stage")!;
  const stream = document.getElementById("use-messages-stream")!;
  const input = document.getElementById("use-chat-input") as HTMLTextAreaElement;
  const prompt = input.placeholder;
  const owner = state.currentId;
  const name = state.persona?.profile?.displayName || owner;
  const tools = panel.querySelector<HTMLElement>("#ema-local-panel")!;
  const toggle = panel.querySelector<HTMLButtonElement>("#ema-model-toggle")!;
  const wrapper = document.createElement("div");
  wrapper.className = "ema-theatre-ui";
  wrapper.innerHTML =
    '<canvas class="ema-night-sky" aria-hidden="true"></canvas>' +
    '<div class="ema-haze" aria-hidden="true"></div>' +
    '<div class="ema-scene-nav">' +
    '<button type="button" id="ema-scene-back" aria-label="返回对话" title="返回对话">' +
    back +
    "返回</button>" +
    '<div><button type="button" id="ema-history" title="回看" aria-label="回看">' +
    history +
    "回看</button>" +
    '<button type="button" id="ema-clean" title="净屏" aria-label="净屏">' +
    clean +
    "净屏</button>" +
    '<button type="button" id="ema-scene-settings" title="设置" aria-label="设置" aria-controls="ema-local-panel" aria-expanded="false">' +
    settings +
    "设置</button></div></div>" +
    '<button type="button" hidden class="ema-reveal" aria-label="恢复对话界面"></button>' +
    '<div class="ema-comments" aria-hidden="true"></div>' +
    '<div class="ema-dialogue"><section class="ema-caption" hidden><header>' +
    emblem +
    '<strong></strong><span class="ema-rule"></span>' +
    '<button type="button" id="ema-caption-voice" title="仅将这句回复交给语音服务">' +
    audio +
    "<span>听这句</span></button></header>" +
    '<p tabindex="0" aria-live="polite"></p></section></div>' +
    '<dialog class="ema-log" aria-label="对话回看"><header>对话回看<button type="button" aria-label="关闭回看">×</button></header></dialog>';
  const el = (sel: string) => wrapper.querySelector<HTMLElement>(sel)!;
  const replay = el("#ema-caption-voice");
  const log = el("dialog") as HTMLDialogElement;
  const caption = el(".ema-caption");
  const text = el(".ema-caption p");
  const restore = el(".ema-reveal");
  const tray = el(".ema-comments");
  const dock = el(".ema-dialogue");
  const composer = input.closest<HTMLElement>(".composer-container")!;
  const home = document.createComment("Studio composer");
  composer.before(home);
  const ornament = document.createElement("span");
  ornament.className = "ema-quill";
  ornament.innerHTML = feather;
  const launch = document.createElement("span");
  launch.className = "ema-launch";
  launch.innerHTML = send;
  launch.setAttribute("aria-hidden", "true");
  const sendButton = composer.querySelector<HTMLButtonElement>("#btn-use-send")!;
  const enter = document.createElement("button");
  enter.type = "button";
  enter.className = "btn btn-secondary btn-sm";
  enter.textContent = "回到画面";
  enter.id = "ema-scene-enter";
  toggle.after(enter);
  const row = toggle.parentElement!;
  const vrc = panel.querySelector<HTMLButtonElement>("#ema-vrc");
  const unload = panel.querySelector<HTMLElement>("#ema-close-model")!;
  const sound = panel.querySelector<HTMLElement>("#ema-sound-status")!;
  panel.append(wrapper);
  el("strong").textContent = name;
  const timers = new Set<number>();
  let disposeSea: (() => void) | undefined;
  let lastId: string | undefined, spoken: string | undefined;

  function cleanScreen(on: boolean) {
    chat.classList.toggle("ema-clean-mode", on);
    restore.hidden = !on;
    if (on) {
      restore.focus();
      tray.replaceChildren();
    }
  }
  function preferences(on: boolean) {
    tools.hidden = !on;
    toggle.setAttribute("aria-expanded", String(on));
    el("#ema-scene-settings").setAttribute("aria-expanded", String(on));
  }
  function dismissLog() {
    if (log.open) log.close();
    if (stream.parentElement === log) panel.after(stream);
  }
  function voice(id?: string) {
    spoken = id;
    const active = !!id && id === lastId;
    replay.setAttribute("aria-pressed", String(active));
    el("#ema-caption-voice span").textContent = active ? "停止" : "听这句";
  }
  function update() {
    const m = lastLine(state.chat?.messages ?? [], owner);
    lastId = m?.id;
    caption.hidden = !m;
    replay.hidden = !lastId;
    voice(spoken);
    if (m && text.textContent !== m.text) {
      text.textContent = m.text;
      text.scrollTop = 0;
      if (!matchMedia("(prefers-reduced-motion: reduce)").matches)
        text.animate(
          [
            { opacity: 0.2, transform: "translateY(4px)" },
            { opacity: 1, transform: "none" },
          ],
          { duration: 240, easing: "ease-out" },
        );
    }
  }
  function view(on: boolean) {
    dismissLog();
    cleanScreen(false);
    preferences(false);
    chat.classList.toggle("ema-theatre", on);
    (on ? tools : row).append(unload, sound);
    if (vrc) {
      if (on) el("#ema-history").before(vrc);
      else enter.after(vrc);
    }
    input.placeholder = on ? "说点什么…" : prompt;
    if (on) {
      dock.append(composer);
      input.before(ornament);
      sendButton.after(launch);
      sendButton.title = "发送 · Enter";
    } else {
      home.after(composer);
      ornament.remove();
      launch.remove();
      sendButton.removeAttribute("title");
    }
    enter.hidden = on;
    disposeSea?.();
    disposeSea = undefined;
    if (on) {
      disposeSea = nightSea(el("canvas") as HTMLCanvasElement);
      update();
    } else {
      tray.replaceChildren();
      stream.scrollTop = stream.scrollHeight;
    }
  }
  function key(e: KeyboardEvent) {
    if (e.key !== "Escape" || log.open || !chat.classList.contains("ema-theatre")) return;
    if (!restore.hidden) cleanScreen(false);
    else if (!tools.hidden) preferences(false);
    else backToChat();
  }
  document.addEventListener("keydown", key);
  replay.onclick = () => {
    if (lastId) play(lastId);
  };
  enter.onclick = () => view(true);
  el("#ema-scene-back").onclick = backToChat;
  function backToChat() {
    stop();
    view(false);
    enter.focus();
  }
  el("#ema-scene-settings").onclick = () => preferences(tools.hidden);
  el("#ema-clean").onclick = () => {
    preferences(false);
    cleanScreen(true);
  };
  restore.onclick = () => cleanScreen(false);
  el("#ema-history").onclick = () => {
    preferences(false);
    log.append(stream);
    log.showModal();
    stream.scrollTop = stream.scrollHeight;
  };
  el("dialog button").onclick = dismissLog;
  log.onclose = dismissLog;
  view(true);
  return {
    update,
    voice,
    comment(value: string) {
      if (!chat.classList.contains("ema-theatre") || !restore.hidden || log.open) return;
      // Only an explicit local send enters this transient layer. Never replay history.
      const node = document.createElement("div");
      const label = document.createElement("b");
      label.textContent = "我";
      const message = document.createElement("span");
      message.textContent = value;
      node.append(label, message);
      tray.append(node);
      if (tray.childElementCount > 3) tray.firstElementChild?.remove();
      const t = window.setTimeout(() => {
        node.remove();
        timers.delete(t);
      }, 7000);
      timers.add(t);
      return () => {
        node.remove();
        clearTimeout(t);
        timers.delete(t);
      };
    },
    dispose() {
      document.removeEventListener("keydown", key);
      for (const t of timers) clearTimeout(t);
      view(false);
      home.remove();
      enter.remove();
      wrapper.remove();
    },
  };
}
