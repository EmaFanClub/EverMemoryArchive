// One overlay for the live Studio room. Scene hits are resolved in the *current*
// behavior module. This module holds no game state, saves, audio or API handles.
const $ = (s) => document.querySelector(s);
const glyphs = {
  pillowShape:
    "M3 7Q0 1 7 4q5 2 10 0 7-3 4 3-1 5 0 10 3 6-4 3-5-2-10 0-7 3-4-3Q5 12 3 7ZM7 8l2 2m6 4 2 2M8 15l1-1m7-5-1 1",
  hug: "M6 13c-6-2-5-10 0-10 3 0 5 4 6 4s3-4 6-4c5 0 6 8 0 10M2 12l6 2 4 4 4-4 6-2m-19 5 7 4h4l7-4",
  pat: "M3 10l4 5V5a1.5 1.5 0 0 1 3 0v6-8a1.5 1.5 0 0 1 3 0v8-7a1.5 1.5 0 0 1 3 0v8-5a1.5 1.5 0 0 1 3 0v8a7 7 0 0 1-13 3l-4-6q-1-2 1-2Z",
  kiss: "M12 21S2 14 2 8a5 5 0 0 1 10-1 5 5 0 0 1 10 1c0 6-10 13-10 13ZM5 9q0-3 3-3",
  walk: "m3 6 6-3 6 3 6-3v15l-6 3-6-3-6 3V6ZM9 3v15m6-12v15",
  pair: "M9 11a4 4 0 1 0-.01 0M2 20a7 7 0 0 1 14 0M15 4a4 4 0 0 1 0 7m2 2q5 1 5 7",
  screen: "M3 4h18v13H3ZM12 17v4m-5 0h10",
  game: "M8 6h8q5 0 6 11c0 3-3 3-5 0l-2-2H9l-2 2q-5 5-5 0Q3 6 8 6ZM6 11h4m-2-2v4m7-1h.1m2-2h.1",
  meal: "M2 11h20a10 9 0 0 1-20 0ZM6 21h12M7 11l9-9m-6 9 11-7",
  plant: "M12 22V10q0-8 9-8 0 10-9 10M12 18q0-10-10-10 0 10 10 10M7 22h10",
  air: "M2 8h12a3 3 0 1 0-3-3M2 12h17a3 3 0 1 1-3 3M2 16h6a3 3 0 1 1-3 3",
  seat: "M5 12V8q0-3 3-3h8q3 0 3 3v4M5 19v2m14-2v2M12 5v8M2 17q0 2 2 2h16q2 0 2-2v-4a2.4 2.4 0 0 0-4.8 0v1H6.8v-1a2.4 2.4 0 0 0-4.8 0Z",
  talk: "M12 4C6 4 2 7 2 12q0 4 5 6l-1 4 5-3c7 0 11-3 11-7S18 4 12 4ZM8 11v2m4-5v8m4-6v4",
  book: "M3 5q4-2 9 2 5-4 9-2v13q-5-2-9 1-5-3-9-1Zm9 2v12M1 9v11q7-1 11 2 5-3 11-2V9",
  list: "M4 6h16M4 12h10M4 18h16M19 10v4m-2-2h4",
  home: "m2 11 10-8 10 8m-17-2v12h14V9m-10 12v-8h6v8",
  moon: "M20 15A9 9 0 0 1 9 4a9 9 0 1 0 11 11ZM17 2v6m-3-3h6",
  more: "M12 2a10 10 0 1 0 .01 0ZM17 7l-3 7-7 3 3-7Z",
  rise: "M12 17V4M6 10l6-6 6 6M4 17v4h16v-4",
  cup: "M5 8h12v6a6 6 0 0 1-12 0ZM17 9h2a3 3 0 0 1 0 6h-2M9 2v3m4-3v3M3 22h17",
  light: "M8 16c0-4-4-4-4-8a8 7 0 0 1 16 0c0 4-4 4-4 8Zm0 3h8m-6 3h4",
  disc: "M12 2a10 10 0 1 0 .01 0ZM12 9a3 3 0 1 0 .01 0ZM5 11q1-5 6-6",
  pause: "M9 5v14m6-14v14",
  stop: "M5 5h14v14H5Z",
  memory: "M3 10a9 9 0 1 1 2 8M3 4v7h6m3-5v7l4 2",
  bag: "M5 8h14l2 13H3L5 8ZM8 9V6a4 4 0 0 1 8 0v3",
};
const symbols = {
  sit: "seat",
  beside: "seat",
  sofa: "seat",
  pillow: "seat",
  talk: "talk",
  invite: "book",
  ask: "talk",
  shelf: "book",
  memory: "memory",
  quiet: "moon",
  book: "book",
  home: "home",
  menu: "list",
  personal: "bag",
  people: "talk",
  take: "cup",
  sip: "cup",
  put: "cup",
  water: "cup",
  light: "light",
  lights: "light",
  space: "moon",
  living: "home",
  stop: "stop",
  deck: "disc",
  play: "disc",
  listen: "disc",
  pause: "pause",
  rise: "rise",
  things: "home",
};
const icon = (id) =>
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' +
  (glyphs[
    symbols[id] ??
      {
        stand: "rise",
        desk: "screen",
        tv: "screen",
        bed: "moon",
        sofa: "seat",
        lamp: "light",
        glass: "cup",
        note: "list",
        sun: "light",
        wind: "air",
        shirt: "bag",
      }[id] ??
      id
  ] ?? glyphs.more) +
  '"/></svg>';
const seal =
  '<svg viewBox="0 0 70 64" aria-hidden="true"><path d="M24 6a25 25 0 1 0 34 27M18 25C-5 45 3 54 34 40S73 12 46 20" stroke-width="1.25"/><path fill="currentColor" stroke="none" d="M34 8Q36 28 52 29Q36 30 34 51Q32 30 16 29Q32 28 34 8M52 2l2 6 4 1-4 1-2 6-2-6-4-1 4-1Z"/></svg>';
function mount() {
  const root = document.createElement("div");
  root.id = "rainHUD";
  root.innerHTML =
    '<button id="rainEdge" aria-label="房间菜单，Tab 键" aria-expanded="false">' +
    seal +
    "</button>" +
    '<div id="rainTip" hidden>点物件互动　长按或右键展开星盘　点中心返回　Enter 接话</div>' +
    '<div id="rainMark" hidden aria-hidden="true"><svg viewBox="0 0 60 60"><path d="M30 3Q35 21 55 30 35 39 30 57 23 38 5 30 25 20 30 3Z"/><path fill="currentColor" stroke="none" d="M30 12Q31 29 46 30Q31 31 30 48Q28 31 14 30Q28 29 30 12Z"/></svg><span><b></b><small></small></span></div>' +
    '<section id="rainWheel" role="group" aria-label="星盘" hidden><div class="rainDisk">' +
    '<svg viewBox="0 0 400 400" aria-hidden="true"><defs><linearGradient id="rainGold" x2=".3" y2="1"><stop stop-color="#fff7dd"/><stop offset="1" stop-color="#ecc384"/></linearGradient></defs>' +
    '<circle cx="200" cy="200" r="193"/><circle cx="200" cy="200" r="187" stroke-dasharray="1 7"/>' +
    '<circle cx="200" cy="200" r="180" fill="#121c37ee"/><g class="rainSlices"></g>' +
    '<circle cx="200" cy="200" r="69"/><circle cx="200" cy="200" r="61" fill="#131a33"/>' +
    '<path fill="currentColor" stroke="none" d="M200 0l4 7-4 8-4-8ZM200 385l4 8-4 7-4-7ZM0 200l7-4 8 4-8 4ZM385 200l8-4 7 4-7 4Z"/></svg>' +
    '<button id="rainBack" aria-label="取消，收起星盘" title="收起星盘">' +
    seal +
    "<span></span></button></div></section>";
  document.body.append(root);
  const sigil = $("#say .who");
  sigil.insertAdjacentHTML("afterbegin", seal);
  const line = $("#say p");
  line.setAttribute("dir", "auto");
  const toolbar = document.createElement("div");
  toolbar.id = "rainStrip";
  toolbar.innerHTML =
    '<button type="button" data-rain="restore" hidden>回到实况</button><button type="button" data-rain="history">' +
    icon("memory") +
    '回看</button><button type="button" data-rain="clear">' +
    icon("quiet") +
    '净屏</button><button type="button" data-rain="back">收起</button>';
  $("header").append(toolbar);
  return root;
}
const otherPanels =
  "#compass:not([hidden]),#roomThings:not([hidden]),#placesMenu:not([hidden]),#panel:not([hidden]),dialog[open]";
const interactive = "input,textarea,select,[contenteditable],[role=textbox]";
const body = document.documentElement;
export function installRainHUD({
  canvas,
  chat,
  msg,
  toast,
  focusRoom,
  speak,
  resetSize,
  clearKeys,
  read,
  perform,
  serve,
  restoreLive,
  stop,
}) {
  const root = mount(),
    edge = $("#rainEdge"),
    tip = $("#rainTip"),
    mark = $("#rainMark"),
    wheel = $("#rainWheel"),
    disk = $(".rainDisk"),
    hub = $("#rainBack"),
    sectors = $(".rainSlices");
  const halt = document.createElement("button");
  halt.id = "rainStop";
  halt.textContent = "停止配合　Esc";
  halt.hidden = true;
  halt.onclick = () => {
    stop();
    reset();
    focusRoom();
  };
  root.append(halt);
  let debugItems, debugHit="";
  document.addEventListener("keydown",e=>{
    if(e.code!=="F8"||e.repeat||e.target?.closest?.("textarea,input,[contenteditable]"))return;
    e.preventDefault();
    if(debugItems){debugItems.remove();debugItems=null;debugHit="";return}
    debugItems=document.createElement("output");
    debugItems.style.cssText="position:fixed;top:14%;left:2%;font:13px monospace;z-index:1000;background:#0b1426e6;color:#f7e7b9;padding:8px 14px;border-radius:5px;pointer-events:none";
    debugItems.textContent="物件检查 · 移到物品上查看 · F8 关闭";document.body.append(debugItems);
  });
  let local = false;
  function sync(h) {
    const state=read().s,trip=state?.itemTrip;
    if(debugItems){
      const claims=state?.itemLedger?.active??[];
      const details=claims.map(c=>[c.item,c.phase,c.hands.join("+"),c.completed+"/"+c.units,"v"+c.version].join(" · "));
      const text=[debugHit||"物件检查 · 移到物品上查看 · F8 关闭",...details].join("　|　");
      if(debugItems.textContent!==text)debugItems.textContent=text;
    }
    const busy = !!(trip || h?.affection || h?.pair || h?.readSeat);
    const stopText=trip?"停下　Esc":"停止配合　Esc";
    if(halt.textContent!==stopText)halt.textContent=stopText;
    if (halt.hidden === busy) halt.hidden = !busy;
    if (!!h?.local !== local) {
      local = !!h?.local;
      $("#rainStrip [data-rain=restore]").hidden = !local;
      if (local) toast("本机演练 · 不控制真实的她，可从房间菜单返回实况");
    }
  }
  let ring,
    arm,
    press,
    idle,
    tipTime,
    hoverTime,
    hoverAt = 0,
    candidate,
    lastFocus,
    pointed;
  const cells = [];
  function flash(t, timeout = 3400) {
    clearTimeout(tipTime);
    tip.textContent = t;
    tip.hidden = false;
    tipTime = setTimeout(() => (tip.hidden = true), timeout);
  }
  function tray(on) {
    body.toggleAttribute("data-rain-tray", on);
    edge.setAttribute("aria-expanded", String(on));
    tip.hidden = true;
    if (on) {
      body.removeAttribute("data-rain-clean");
      clearKeys();
      hideFocus();
    }
  }
  const trayOpen = () => body.hasAttribute("data-rain-tray");
  function hideFocus() {
    clearTimeout(idle);
    clearTimeout(hoverTime);
    hoverTime = 0;
    candidate = null;
    lastFocus = null;
    mark.hidden = true;
    canvas.classList.remove("rainOver");
  }
  function cancelPress() {
    clearTimeout(arm);
    if (press) press.cancelled = true;
    press = null;
  }
  function close() {
    if (!ring) return;
    wheel.hidden = true;
    ring = null;
    if (wheel.contains(document.activeElement)) focusRoom();
  }
  function reset() {
    cancelPress();
    hideFocus();
    close();
    tray(false);
    body.removeAttribute("data-rain-clean");
  }
  function quiet() {
    reset();
    body.setAttribute("data-rain-clean", "");
    tip.hidden = true;
    focusRoom();
  }
  const compose = (text) => {
    speak(true);
    if (!text) return;
    if (msg.value.trim()) {
      toast("保留了你的草稿，未替换或发送");
      return;
    }
    msg.value = text;
    resetSize();
    msg.setSelectionRange(text.length, text.length);
  };
  function history() {
    speak(true);
    $("#historyToggle").click();
  }
  function menu() {
    tray(true);
    $("#compassButton")?.focus({ preventScroll: true });
  }
  const restore = () => {
    restoreLive();
    reset();
  };
  const ports = { compose, stop, history, menu, quiet, perform, serve, restore };
  const exitLocal = document.createElement("button");
  exitLocal.id = "rainLive";
  exitLocal.textContent = "回到实况";
  exitLocal.onclick = restore;
  wheel.append(exitLocal);
  function blocked() {
    return (
      !chat.hidden ||
      document.hidden ||
      !!$(otherPanels) ||
      !!$("#roomOffer") ||
      !!globalThis[Symbol.for("HD0.objects.view")]
    );
  }
  function point(x, y) {
    const { ready, active, s, env } = read();
    if (!ready || !active?.ai.pointRain || !s || !env?.cam) return;
    const rect = canvas.getBoundingClientRect();
    const card = active.ai.pointRain(
      s,
      x == null
        ? null
        : {
            cam: env.cam,
            actors: active.rig.pickActors ?? active.rig.actors,
            stage: active.stage,
            x: x - rect.left,
            y: y - rect.top,
            w: rect.width,
            h: rect.height,
          },
    );
    return card && { active, s, card, x, y };
  }
  function currentRow(row) {
    if (!row || blocked()) {
      close();
      return;
    }
    const next = point(row.x, row.y);
    if (!next || next.active !== row.active || next.s !== row.s || next.card.token !== row.card.token) {
      close();
      toast("眼前的情况变了，再选一次吧");
      return;
    }
    return next;
  }
  function resolve(row, verb) {
    const next = currentRow(row);
    if (!next) return;
    if (!next.active.ai.useRain(next.s, next.card, verb, ports)) toast("这时做不了这个动作");
  }
  // Never let an error in a prompt break the frame loop or steal the old menu.
  function safe(fn) {
    try {
      return fn();
    } catch (err) {
      reset();
      console.warn("HD0: focus unavailable", err?.name);
      return undefined;
    }
  }
  function hover(e) {
    if (
      e.pointerType === "touch" ||
      e.buttons ||
      !e.isPrimary ||
      ring ||
      trayOpen() ||
      press ||
      body.hasAttribute("data-rain-clean") ||
      blocked()
    ) {
      hideFocus();
      return;
    }
    candidate = { x: e.clientX, y: e.clientY };
    if (hoverTime) return;
    hoverTime = setTimeout(
      () => {
        hoverTime = 0;
        if (!candidate || blocked()) return hideFocus();
        const { x, y } = candidate;
        hoverAt = performance.now();
        const entry = safe(() => point(x, y));
        if(debugItems){
          const hit=entry?.card?.hit;
          debugHit=[hit?.kind??"无目标",hit?.key??hit?.slot??hit?.id??"",entry?.card?.primary??"—",
            entry?.card?.prompt??""].join("  ");
        }
        if (!entry) return hideFocus();
        const { hit, prompt } = entry.card;
        if (lastFocus?.card.token !== entry.card.token) {
          const book = hit.kind === "book";
          mark.classList.toggle("rainPaper", book);
          mark.querySelector("b").textContent = book ? hit.title : prompt;
          mark.querySelector("small").textContent = book
            ? [hit.author && hit.author + " 著", prompt].filter(Boolean).join("　")
            : "";
          mark.querySelector("small").hidden = !book;
        }
        lastFocus = entry;
        mark.hidden = false;
        canvas.classList.add("rainOver");
        mark.classList.toggle("rainWest", x > innerWidth * 0.51);
        mark.classList.toggle("rainLow", y < 110);
        mark.style.left = x + "px";
        mark.style.top = y + "px";
        clearTimeout(idle);
        idle = setTimeout(hideFocus, 1900);
      },
      Math.max(8, 125 - (performance.now() - hoverAt)),
    );
  }
  function highlight(i) {
    pointed = i;
    cells.forEach(({ b, path }, n) => {
      b.classList.toggle("on", n === i);
      path.classList.toggle("on", n === i);
    });
    hub.lastChild.textContent = i < 0 && !ring?.trail.length ? "收起" : (ring?.page.name ?? "");
  }
  function choose(i) {
    const row = ring;
    if (!row || i < 0) return;
    safe(() => {
      const next = currentRow(row);
      if (!next) return;
      const item = row.page.choices[i],
        ai = next.active.ai;
      if (!ai.expandRain) {
        close();
        focusRoom();
        return resolve(next, item.id);
      }
      if (item.branch) {
        if (row.page.token !== ai.expandRain(next.s, next.card, row.trail)?.token) return changed();
        return turn(next, [...row.trail, item.id]);
      }
      close();
      focusRoom();
      if (!ai.chooseRain(next.s, next.card, row.trail, item.id, row.page.token, ports)) changed();
    });
  }
  for (let i = 0; i < 4; i++) {
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("transform", "rotate(" + i * 90 + " 200 200)");
    path.setAttribute("d", "M76 73 A177.5 177.5 0 0 1 324 73 L250 147 A73 73 0 0 0 150 147 Z");
    sectors.append(path);
    const b = document.createElement("button");
    b.style.left = [50, 81.5, 50, 18.5][i] + "%";
    b.style.top = [19, 50, 81, 50][i] + "%";
    disk.append(b);
    for (const el of [path, b]) {
      el.addEventListener("pointerenter", () => highlight(i));
      el.addEventListener("focus", () => highlight(i));
      el.addEventListener("click", (e) => {
        if (e.detail < 2) choose(i);
      });
    }
    cells.push({ b, path });
  }
  function open(row, x, y) {
    if (!row || blocked()) return;
    hideFocus();
    tray(false);
    if (!turn(row, [])) return;
    const radius = disk.offsetWidth / 2 + 9;
    const clamp = (v, size) => Math.max(radius, Math.min(v, size - radius));
    // Leave the person or book in the clear. In a narrow side panel
    // there may only be free space above or below the hit.
    const portrait = ["me", "resident", "book", "myBook"].includes(row.card.hit.kind);
    const narrow = innerWidth < 3.1 * radius;
    const offset = portrait
      ? (x > innerWidth / 2 ? -1 : 1) * radius * 1.29
      : (x > innerWidth * 0.58 ? -0.72 : 0.4) * radius;
    disk.style.left = clamp(x + offset, innerWidth) + "px";
    const bottom = $("#say").hidden ? 0 : Math.min(innerHeight * 0.18, 100);
    const lift = narrow && portrait ? (y > innerHeight * 0.5 ? -1 : 1) * radius * 1.32 : 0;
    disk.style.top = clamp(y + lift, Math.max(2 * radius, innerHeight - bottom)) + "px";
  }
  function changed() {
    close();
    toast("眼前的情况变了，再选一次吧");
  }
  function back() {
    const row = ring;
    if (!row?.trail.length) return close();
    safe(() => {
      const next = currentRow(row);
      if (next) turn(next, row.trail.slice(0, -1));
    });
  }
  function turn(row, trail) {
    const ai = row.active.ai;
    const page = ai.expandRain ? ai.expandRain(row.s, row.card, trail) : row.card;
    if (!page || page.choices.length !== 4) return changed();
    ring = { ...row, trail, page };
    wheel.hidden = false;
    exitLocal.hidden = !row.s.house?.local;
    hub.title = trail.length ? "返回上一层" : "收起星盘";
    hub.setAttribute("aria-label", hub.title);
    hub.classList.toggle("parent", !!trail.length);
    cells.forEach(({ b }, i) => {
      const item = page.choices[i],
        { id, label } = item;
      const hint = item.branch
        ? "展开"
        : item.scope === "local"
          ? "本机演练"
          : item.scope === "draft"
            ? "邀请草稿"
            : item.scope === "world" ? "房间实况"
            : item.scope === "shared"
              ? "共享书位"
              : "";
      b.dataset.verb = id;
      b.dataset.hint = hint;
      b.classList.toggle("branch", !!item.branch);
      b.classList.toggle("long", label.length > 4);
      b.innerHTML = icon(item.icon ?? id) + "<span></span>";
      b.lastChild.textContent = label;
      b.setAttribute("aria-label", label + (hint ? " · " + hint : ""));
    });
    wheel.setAttribute("aria-label", page.name + " · " + hub.title);
    hub.focus({ preventScroll: true });
    highlight(trail.length ? -1 : 0);
    return true;
  }
  function begin(tap, e, dismiss) {
    hideFocus();
    tip.hidden = true;
    const blank = body.hasAttribute("data-rain-clean");
    const wasTray = trayOpen();
    if (wasTray || blank) reset();
    if (e.shiftKey || ![0, 2].includes(e.button)) return;
    const now = read();
    if (!now.ready || !now.active?.ai.pointRain) return;
    if (!blank && !dismiss && !wasTray && !$("#roomThings")?.hidden) return;
    tap.rain = true;
    // A clean HUD has no modal to dismiss; do not discard the first hit.
    if (dismiss || wasTray || blocked()) {
      tap.cancelled = true;
      return;
    }
    const entry = safe(() => point(tap.x, tap.y));
    tap.entry = entry;
    tap.right = e.button === 2;
    press = tap;
    arm = setTimeout(() => {
      if (press !== tap || tap.moved || blocked()) return;
      tap.held = true;
      press = null;
      safe(() => open(entry || point(), tap.x, tap.y));
    }, 385);
  }
  function release(tap, e) {
    if (tap.cancelled || blocked()) return;
    safe(() => {
      if (tap.right) return open(tap.entry || point(), tap.x, tap.y);
      if (tap.entry?.card.wheel && tap.entry.active.ai.expandRain) return open(tap.entry, tap.x, tap.y);
      if (tap.entry) resolve(tap.entry, tap.entry.card.primary);
      else if(!tap.cancelled)flash("这里没有可用动作 · 右键展开房间星盘",1400);
    });
  }
  hub.addEventListener("pointerenter", () => highlight(-1));
  hub.onclick = back;
  wheel.onclick = (e) => {
    if (e.target === wheel) close();
  };
  // Windows dispatches contextmenu *after* the release that opened the wheel.
  wheel.oncontextmenu = (e) => e.preventDefault();
  wheel.onpointerdown = (e) => {
    if (e.button === 2) {
      e.preventDefault();
      back();
    }
  };
  edge.onclick = () => (trayOpen() ? reset() : menu());
  $("#rainStrip").onclick = (e) => {
    const action = e.target.closest("button")?.dataset.rain;
    if (action === "history") history();
    if (action === "restore") restore();
    if (action === "clear") quiet();
    if (action === "back") {
      reset();
      focusRoom();
    }
  };
  document.addEventListener("click", (e) => {
    if (trayOpen() && e.target.closest("#dock .bar > button,header .tools button")) tray(false);
  });
  canvas.addEventListener("pointerleave", hideFocus);
  for (const t of ["blur", "resize", "pagehide"]) window.addEventListener(t, reset);
  document.addEventListener("visibilitychange", reset);
  window.addEventListener(
    "keydown",
    (e) => {
      if (
        !read().ready ||
        e.defaultPrevented ||
        e.isComposing ||
        e.keyCode === 229 ||
        e.ctrlKey ||
        e.altKey ||
        e.metaKey ||
        e.target.closest?.(interactive) ||
        $("dialog[open]")
      )
        return;
      const k = e.key;
      if (press) cancelPress();
      if (k === "Escape" && !halt.hidden) {
        if(read().s?.itemTrip){e.preventDefault();e.stopImmediatePropagation();stop();}
        reset();
        return;
      }
      const eat = () => {
        e.preventDefault();
        e.stopImmediatePropagation();
      };
      hideFocus();
      tip.hidden = true;
      if (body.hasAttribute("data-rain-clean")) {
        reset();
        if (k === "Escape" || k === "F2") {
          eat();
          return;
        }
      }
      if (ring) {
        const i = ["ArrowUp", "ArrowRight", "ArrowDown", "ArrowLeft"].indexOf(k);
        if (i >= 0) {
          eat();
          highlight(i);
          cells[i].b.focus({ preventScroll: true });
          return;
        }
        if (k === "Escape" || k === "Backspace") {
          eat();
          back();
          return;
        }
        if (k === "Tab") {
          eat();
          const n = (pointed + (e.shiftKey ? 3 : 1)) % 4;
          cells[n].b.focus({ preventScroll: true });
          return;
        }
        if (k === "Enter" || k === " ") {
          eat();
          if (!e.repeat) {
            if (pointed >= 0) choose(pointed);
            else back();
          }
          return;
        }
        close();
      }
      if (trayOpen() && k === "Escape") {
        eat();
        reset();
        focusRoom();
        return;
      }
      if (blocked()) return;
      if (k === "Tab" && !trayOpen() && (e.target === canvas || e.target === document.body)) {
        eat();
        menu();
        return;
      }
      if (k === "F2") {
        eat();
        if (!e.repeat) quiet();
        return;
      }
      if (trayOpen() && k !== "Tab" && !e.target.closest?.("button")) tray(false);
    },
    true,
  );
  body.setAttribute("data-rain", "");
  return {
    begin,
    orbit(name) {
      const branch={tea:"tea",meal:"meal",plant:"plants",laundry:"linen",climate:"air"}[name];
      if (!branch) return;
      reset();
      const row=point();
      if (!row || blocked()) return;
      open(row,innerWidth*.5,innerHeight*.54);
      turn(row,["things",name==="climate"?"space":"living",branch]);
    },
    compose,
    release,
    sync,
    cancelPress: () => {
      clearTimeout(arm);
      press = null;
    },
    hover,
    reset,
    intro: () => flash("点物件互动　长按或右键展开星盘　点中心返回　Enter 接话", 4500),
  };
}
