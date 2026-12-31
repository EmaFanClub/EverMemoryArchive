import {
  patInputs,
  stopInteraction,
  switchInteractionMode,
  finishTouchTap,
  holdTouch,
  interact,
  layers,
  modeNames,
  touchKind,
  layer,
  hugActive,
  liveInteraction,
  patLabel,
} from "./touch.mjs";

// Physical input stays local. A new module has no held keys from the old one.
let patDOM;
// A finger or key owns one channel, not the whole pair.
const grips = new Map();
const gripFor = (cmd) => Array.from(grips.values()).find((g) => g.cmd === cmd);
const touchSets = [
  { id: "hug", title: "抱抱", items: [["hug", "抱在一起", "H"]] },
  {
    id: "pat",
    title: "摸摸",
    items: [
      ["patHer", "我摸她", "P"],
      ["patMe", "摸摸我", "J"],
      ["patBoth", "互相摸摸", "U"],
    ],
  },
  {
    id: "kiss",
    title: "亲亲",
    items: [
      ["kissHer", "我亲她", "K"],
      ["kissMe", "亲亲我", "L"],
      ["kissBoth", "互相亲亲", "I"],
    ],
  },
];
function applyPatInput(s) {
  // The browser can deliver both edges between successive render frames.
  if (patInputs.length)
    for (const q of patInputs.splice(0)) {
      if (q.end) stopInteraction(s, q.end);
      else if (q.retime) switchInteractionMode(s, q.mode, q.retime);
      else if (q.tap) finishTouchTap(s, q.cmd, q.mode);
      else if (q.down !== undefined) holdTouch(s, q.cmd, q.down, "device", q.mode);
      else interact(s, q.cmd, q.mode);
    }
  if (patDOM) {
    if (s.hugIntent?.held === "device" && !gripFor("hug")) holdTouch(s, "hug", false, "device");
    for (const h of layers(s)) {
      if (h.held === "device" && !gripFor(h.command)) holdTouch(s, h.command, false, "device");
      if (h.nextHeld === "device" && !gripFor(h.next)) holdTouch(s, h.next, false, "device");
    }
  }
}
function installPat(dock, opts) {
  const menu = document.createElement("section");
  menu.id = "patChoices";
  menu.hidden = true;
  menu.setAttribute("aria-label", "互动方式和方向");
  const bar = document.createElement("div");
  bar.id = "touchBar";
  bar.setAttribute("role", "group");
  bar.setAttribute("aria-label", "互动");
  dock.insertBefore(bar, document.querySelector("#talk"));
  const pick = document.createElement("button");
  pick.id = "touchMode";
  pick.setAttribute("aria-controls", "patChoices");
  const labels = {
    once: "做一次后收回",
    still: "接触后停住，再点或按 Esc 松开",
    stay: "一直重复，再点或按 Esc 停止",
  };
  const modeRow = document.createElement("div"),
    actions = document.createElement("div");
  modeRow.className = "touchModes";
  actions.className = "touchActions";
  modeRow.setAttribute("role", "group");
  modeRow.setAttribute("aria-label", "互动方式");
  menu.append(modeRow, actions);
  dock.parentNode.prepend(menu);
  const focus = () => document.querySelector("#room")?.focus({ preventScroll: true });
  const u = (patDOM = { menu, on: false, tabs: [], active: new Set(), mode: "once" });
  // Keep one set of live buttons per gesture. Never address an action by
  // whichever toggle happened to receive the most recent pointer event.
  const live = (u.live = document.createElement("div"));
  live.id = "liveModes";
  live.hidden = true;
  live.setAttribute("role", "group");
  live.setAttribute("aria-label", "正在互动");
  dock.before(live);
  u.rows = new Map();
  const retime = (id, target) => {
    if (!target || id === "once") return;
    const g = gripFor(target);
    if (g?.live) g.mode = id;
    patInputs.push({ retime: target, mode: id });
  };
  const end = (cmd) => {
    const g = gripFor(cmd);
    if (g) release(g.src);
    if (cmd) patInputs.push({ end: cmd });
    open("");
    focus();
  };
  for (const set of touchSets) {
    const row = document.createElement("div");
    row.dataset.layer = set.id;
    row.setAttribute("role", "group");
    row.setAttribute("aria-label", set.title + "模式");
    const name = document.createElement("strong");
    name.textContent = set.title;
    row.append(name);
    for (const id of ["still", "stay"]) {
      const b = document.createElement("button");
      b.dataset.liveMode = id;
      b.textContent = modeNames[id];
      b.title = set.title + " · " + (id === "still" ? "保持当前接触" : "从当前动作接着重复");
      b.onclick = () => {
        retime(id, row.dataset.command);
        open("");
        focus();
      };
      row.append(b);
    }
    const close = document.createElement("button");
    close.dataset.end = set.id;
    close.textContent = "×";
    close.title = "结束" + set.title;
    close.setAttribute("aria-label", close.title);
    close.onclick = () => end(row.dataset.command);
    row.append(close);
    u.rows.set(set.id, row);
  }
  const selectMode = (id) => {
    u.mode = id;
    pick.textContent = modeNames[id];
    pick.dataset.mode = id;
    pick.title = "新动作默认方式 · " + labels[id] + "。不改变上方已开始的动作";
    pick.setAttribute("aria-label", "新动作默认方式：" + modeNames[id]);
    for (const b of modeRow.querySelectorAll("[data-mode]"))
      b.setAttribute("aria-pressed", String(b.dataset.mode === id));
  };
  const open = (id) => {
    menu.hidden = !id;
    for (const { btn, set } of u.tabs) btn.setAttribute("aria-expanded", String(set.id === id));
    pick.setAttribute("aria-expanded", String(id === "mode"));
    if (!id) return;
    menu.dataset.kind = id;
    actions.hidden = id === "mode";
    for (const b of menu.querySelectorAll("[data-kind]")) b.hidden = b.dataset.kind !== id;
  };
  u.open = open;
  pick.onclick = () => {
    open(!menu.hidden && menu.dataset.kind === "mode" ? "" : "mode");
    focus();
  };
  for (const [id, label] of Object.entries(modeNames)) {
    const b = document.createElement("button");
    b.dataset.mode = id;
    b.title = labels[id];
    b.innerHTML =
      "<span>" +
      label +
      "</span><small>" +
      { once: "完成收回", still: "贴住不动", stay: "一直重复" }[id] +
      "</small>";
    b.onclick = () => {
      selectMode(id);
      // Live adjustments must name a layer, even if only one is active.
      if (menu.dataset.kind === "mode") open("");
      focus();
    };
    modeRow.append(b);
  }
  selectMode("once");
  const listen = { ...opts, capture: true };
  function release(src, up) {
    if (!src) {
      for (const key of [...grips.keys()]) release(key);
      return;
    }
    const g = grips.get(src);
    if (!g) return;
    grips.delete(src);
    clearTimeout(g.timer);
    if (g.live) {
      // Only a real short up on the same choice/key commits a tap. Neither
      // pointer cancellation, focus loss nor a change of command counts.
      const tap = !!(
        up &&
        !g.tab &&
        !document.hidden &&
        up.timeStamp >= g.start &&
        up.timeStamp - g.start <= 280 &&
        (!g.node ||
          (Math.hypot(up.clientX - g.x, up.clientY - g.y) < 14 &&
            g.node.contains(document.elementFromPoint(up.clientX, up.clientY))))
      );
      patInputs.push({ cmd: g.cmd, down: false, tap, mode: g.mode });
    }
    if (g.node) g.node.removeAttribute("data-holding");
    if (g.live && g.src.startsWith("ptr")) open("");
  }
  function take(cmd, src, node, wait, e) {
    for (const prev of grips.values())
      if (prev.src === src || touchKind(cmd) === touchKind(prev.cmd)) release(prev.src);
    const g = {
      cmd,
      src,
      node,
      live: false,
      tab: wait,
      mode: u.mode,
      start: e.timeStamp,
      x: e.clientX,
      y: e.clientY,
    };
    grips.set(src, g);
    const begin = () => {
      if (g !== grips.get(src)) return;
      g.live = true;
      patInputs.push({ cmd, down: true, mode: g.mode });
      if (node) node.dataset.holding = "yes";
    };
    if (wait) g.timer = setTimeout(begin, 205);
    else begin();
  }
  function stop(cmd = "stop") {
    release();
    patInputs.push({ cmd });
    open("");
    focus();
  }
  function press(node, cmd, isTab) {
    let suppress = false;
    node.onpointerdown = (e) => {
      if (e.button !== 0 || (!e.isPrimary && e.pointerType !== "touch")) return;
      suppress = false;
      if (isTab && u.active.has(node.dataset.kind)) return;
      node.setPointerCapture(e.pointerId);
      take(cmd, "ptr" + e.pointerId, node, isTab, e);
    };
    node.onlostpointercapture = (e) => release("ptr" + e.pointerId);
    node.oncontextmenu = (e) => e.preventDefault();
    node.onpointerup = (e) => {
      const grip = grips.get("ptr" + e.pointerId);
      if (!grip || grip.node !== node) return;
      suppress = grip.live;
      release(grip.src, e);
      if (suppress) focus();
    };
    node.onclick = (e) => {
      if (suppress && e.detail) {
        suppress = false;
        return;
      }
      if (isTab) {
        const id = node.dataset.kind;
        if (u.active.has(id)) return end(u.rows.get(id).dataset.command);
        // A hug has no direction to choose. Its button is the action itself.
        if (id === "hug") {
          patInputs.push({ cmd, mode: u.mode });
          open("");
        } else open(!menu.hidden && menu.dataset.kind === id ? "" : id);
      } else {
        // Enter and Space activate the same selected mode without a pointer.
        patInputs.push({ cmd, mode: u.mode });
        open("");
      }
      focus();
    };
  }
  const keys = {};
  for (const set of touchSets) {
    const btn = document.createElement("button"),
      key = set.items[0][2];
    btn.id = set.id + "Control";
    btn.dataset.kind = set.id;
    if (set.id !== "hug") btn.setAttribute("aria-controls", "patChoices");
    btn.setAttribute("aria-expanded", "false");
    const title =
      (set.id === "hug" ? "抱在一起" : "点开选方向") +
      " · 轻点使用所选模式，长按松手即停 · " +
      set.items.map(([cmd, v, k]) => k + " " + v).join(" / ");
    btn.title = title;
    btn.innerHTML = "<span>" + set.title + "</span><kbd>" + key + "</kbd>";
    bar.append(btn);
    u.tabs.push({ btn, set, title, key });
    press(btn, set.items[0][0], true);
    for (const [cmd, v, k] of set.items) {
      keys["Key" + k] = cmd;
      if (set.id === "hug") continue;
      const b = document.createElement("button");
      b.dataset.pat = cmd;
      b.dataset.kind = set.id;
      b.innerHTML = v + "<kbd>" + k + "</kbd>";
      b.title = v + " · 轻点使用所选模式，长按松手即停";
      actions.append(b);
      press(b, cmd, false);
    }
  }
  bar.append(pick);
  const close = document.createElement("button");
  close.className = "touchClose";
  close.setAttribute("aria-label", "关闭互动选项");
  close.textContent = "×";
  close.onclick = () => {
    open("");
    focus();
  };
  menu.append(close);
  document.addEventListener(
    "pointerdown",
    (e) => {
      // Keep layout fixed between pointerdown and click on another tab.
      if (!menu.contains(e.target) && !bar.contains(e.target) && !e.target.closest?.("#compass"))
        open("");
    },
    opts,
  );
  window.addEventListener("pointerup", (e) => release("ptr" + e.pointerId), opts);
  window.addEventListener("pointercancel", (e) => release("ptr" + e.pointerId), listen);
  window.addEventListener("keyup", (e) => release(e.code, e), listen);
  const reset = () => {
    release();
    open("");
  };
  window.addEventListener("blur", reset, opts);
  window.addEventListener("pagehide", reset, opts);
  document.addEventListener("visibilitychange", reset, opts);
  window.addEventListener(
    "keydown",
    (e) => {
      if (
        e.isComposing ||
        e.keyCode === 229 ||
        e.ctrlKey ||
        e.metaKey ||
        e.altKey ||
        e.target.closest?.("input,textarea,[contenteditable]") ||
        document.querySelector("dialog[open],#conversation:not([hidden]),#panel:not([hidden])")
      )
        return;
      const cmd = keys[e.code];
      if (
        cmd ||
        (e.code === "Escape" && (!menu.hidden || grips.size || u.on || patInputs.length))
      ) {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (e.repeat) return;
        if (!cmd) {
          if (grips.size || u.on || patInputs.length) stop();
          else open("");
          return;
        }
        open("");
        take(cmd, e.code, null, false, e);
        focus();
      } else if (e.code === "Escape") patInputs.push({ cmd: "release" });
      else if (["KeyG", "KeyB", "Enter", "KeyC", "KeyX", "KeyR", "KeyE"].includes(e.code)) reset();
    },
    listen,
  );
  return () => {
    release();
    live.remove();
    bar.remove();
    menu.remove();
    patDOM = null;
  };
}
export function dismissTouchChoices() { patDOM?.open(""); }
function showPat(s) {
  const u = patDOM;
  if (!u) return;
  u.active.clear();
  for (const { btn, set, title, key } of u.tabs) {
    const isHug = set.id === "hug",
      h = isHug ? (s.daily?.embrace ?? s.hug) : layer(s, set.id);
    const on = isHug ? hugActive(s) : !!h;
    if (on) u.active.add(set.id);
    const plan = isHug ? s.hugIntent : h;
    const phase = on ? h?.phase || "seek" : "idle";
    const mode = on ? plan?.mode || "once" : "";
    const row = u.rows.get(set.id),
      cmd = liveInteraction(s, set.id);
    if (cmd) {
      if (!row.parentNode) u.live.append(row);
      if (row.dataset.command !== cmd || row.dataset.mode !== mode) {
        row.dataset.command = cmd;
        row.dataset.mode = mode;
        for (const b of row.querySelectorAll("[data-live-mode]"))
          b.setAttribute(
            "aria-pressed",
            String(b.dataset.liveMode === (mode === "hold" ? "stay" : mode)),
          );
      }
    } else if (row.parentNode) {
      row.remove();
      row.dataset.command = "";
    }
    const verb = isHug ? (h ? "松开" : "取消抱抱") : on ? patLabel(s, h) : "";
    const text = on ? verb : set.title;
    const tip = on ? "×" : key;
    if (btn.firstChild.textContent !== text) btn.firstChild.textContent = text;
    if (btn.lastChild.textContent !== tip) btn.lastChild.textContent = tip;
    if (btn.dataset.phase !== phase || btn.dataset.mode !== mode) {
      if (btn.dataset.phase !== phase) btn.dataset.phase = phase;
      if (btn.dataset.mode !== mode) btn.dataset.mode = mode;
      btn.setAttribute("aria-pressed", String(on));
      btn.title = on ? (modeNames[mode] || "长按") + " · 再点结束，Esc 全部停止" : title;
    }
    const dir = on && !isHug ? String(h.giver) : "";
    if (btn.dataset.giver !== dir) btn.dataset.giver = dir;
  }
  u.on = u.active.size > 0;
  const empty = !u.live.childElementCount;
  if (u.live.hidden !== empty) u.live.hidden = empty;
  if (
    !u.menu.hidden &&
    ((u.active.has(u.menu.dataset.kind) && ![...grips.values()].some((g) => g.node)) ||
      u.menu.closest("#dock")?.hidden)
  )
    u.open("");
}

export { installPat, applyPatInput, showPat };
