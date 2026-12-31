import { nightKind, personalNight } from "./night-model.mjs";
import { residentJob } from "./household-state.mjs";
import { dayBook, dayLabel } from "./activities.mjs";
import { placeDOM } from "./place-bar.mjs";
import { tripCommands } from "./places.mjs";

// Live resources stay outside the serialisable actor state, including across
// a hot swap. No credentials, tab titles, pixels or audio enter the chat bridge.
const tabKey = Symbol.for("HD0.daily.local-tab");
let dailyUI,
  water,
  share = null,
  ticket = 0,
  casting = "",
  feedback = "";
function ownsDay(a) {
  const s = dailyUI?.owner;
  return a && dailyUI?.current === a && a.phase !== "leaving" && a.phase !== "out" &&
    (s?.daily === a || s?.night?.slots.includes(a));
}
function stopLocalTab() {
  ++ticket;
  casting = "";
  feedback = "";
  const last = share;
  share = null;
  if (last) {
    if (last.activity) last.activity.live = false;
    for (const tr of last.stream.getTracks()) tr.stop();
    last.video.pause();
    last.video.srcObject = null;
    last.video.remove();
  }
  globalThis[tabKey] = null;
  if (dailyUI) dailyUI.screen.hidden = true;
}
function stopDayMedia() {
  stopLocalTab();
  stopWater();
}
// Before painting, not on the slower panel refresh. A copied serial alone
// cannot transfer ownership of a user's browser tab to another activity.
export function syncDayMedia(s) {
  if ((share || casting || water) && (dailyUI?.owner !== s || !ownsDay(dailyUI.current)))
    stopDayMedia();
  const a = s.daily;
  if (dayBook[a?.id]?.screen)
    a.live = share?.activity === a && share.track.readyState === "live" && share.video.readyState >= 2;
}
async function chooseTab(a, container) {
  if (!ownsDay(a) || !dayBook[a.id]?.screen) return;
  stopLocalTab();
  if (!navigator.mediaDevices?.getDisplayMedia) {
    feedback = "请用已登录 B 站的 Chrome 或 Edge 打开这个房间";
    return;
  }
  const token = ticket;
  casting = "选择浏览器标签页";
  let stream, video;
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({
      video: { displaySurface: "browser", frameRate: { ideal: 20, max: 30 } },
      audio: false,
      selfBrowserSurface: "exclude",
      monitorTypeSurfaces: "exclude",
      surfaceSwitching: "exclude",
      systemAudio: "exclude",
    });
    if (ticket !== token || !ownsDay(a)) return;
    const track = stream.getVideoTracks()[0];
    if (!track || track.getSettings?.().displaySurface !== "browser") {
      feedback = "未投屏 · 只接收浏览器标签页，不接收窗口或桌面";
      return;
    }
    if (stream.getAudioTracks().length) for (const t of stream.getAudioTracks()) t.stop();
    video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.autoplay = true;
    video.setAttribute("aria-label", "本机标签页画面");
    video.srcObject = stream;
    container.append(video);
    const lost = () => {
      if (token === ticket) {
        stopLocalTab();
        feedback = "投屏已停止，可重新选择";
      }
    };
    track.addEventListener("ended", lost, { once: true });
    share = { video, stream, track };
    stream = null; // stopLocalTab now owns the stream, even while play() is pending.
    await video.play();
    if (token !== ticket || !ownsDay(a) || track.readyState !== "live") {
      lost();
      return;
    }
    share.activity = a;
    globalThis[tabKey] = { serial: a.serial, video };
    syncDayMedia(dailyUI.owner);
  } catch (e) {
    if (ticket === token) {
      stopLocalTab();
      feedback = ["NotAllowedError", "AbortError"].includes(e.name)
        ? "未共享 · 需要时再选标签页"
        : "无法投屏 · 请在同一浏览器中打开房间和 B 站";
    }
  } finally {
    if (ticket === token) casting = "";
    if (stream) {
      for (const t of stream.getTracks()) t.stop();
      video?.remove();
    }
  }
}
function stopWater() {
  if (!water) return;
  const sound = water;
  water = null;
  sound.node.stop();
  sound.ctx.close().catch(() => {});
}
function toggleWater() {
  if (water) {
    stopWater();
    return;
  }
  if (!globalThis.AudioContext || !ownsDay(dailyUI?.current) || dailyUI.current.id !== "wash") return;
  // Local, opt-in filtered noise. This is not audio capture or speech.
  const ctx = new AudioContext(),
    buf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
  const x = buf.getChannelData(0);
  for (let i = 0; i < x.length; i++) x[i] = (Math.random() - 0.5) * 0.64;
  const node = ctx.createBufferSource(),
    eq = ctx.createBiquadFilter(),
    level = ctx.createGain();
  node.loop = true;
  node.buffer = buf;
  eq.type = "lowpass";
  eq.frequency.value = 2700;
  level.gain.value = 0;
  node.connect(eq).connect(level).connect(ctx.destination);
  node.start();
  water = { node, ctx, level };
}
function installDays(dock, opts) {
  const btn = document.createElement("button"),
    box = dock.parentNode;
  btn.id = "dayButton";
  btn.title = "一起做什么 · T";
  btn.setAttribute("aria-controls", "dayMenu");
  btn.innerHTML =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="m3 10 9-7 9 7v10H3Z"/><path d="M9 20v-6h6v6M16 4v3"/></svg><span>一起</span><kbd>T</kbd>';
  dock.insertBefore(btn, document.querySelector("#talk"));
  const root = document.createElement("div");
  root.id = "together";
  const paths = {
    read: "M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14",
    tv: "M3 5h18v13H3zM8 21h8M9 9l6 3-6 3z",
    game: "M7 7h10c3 0 5 6 5 10s-5 0-6-1H8c-1 1-6 5-6 1S4 7 7 7ZM6 12h4M8 10v4m7-2h.2m2-2h.2",
    web: "M3 4h18v13H3zM12 17v3m-5 1h10M8 8l6 3-3 1-1 3Z",
    wash: "M4 20V6c0-5 8-5 9 0M9 10a4 4 0 0 1 8 0ZM10 13l-1 2m5-2v2m4-2 1 2m-7 3-1 2m6-2 1 2",
    sleep: "M20 15A9 9 0 0 1 9 4a9 9 0 1 0 11 11ZM17 2v6m-3-3h6m-8 5v2m-1-1h2",
  };
  const cards = Object.entries(dayBook)
    .map(
      ([id, v]) =>
        '<button data-life="' +
        id +
        '"><svg viewBox="0 0 24 24"><path d="' +
        paths[id] +
        '"/></svg><span>' +
        v.title +
        "<small>" +
        v.detail +
        "</small></span></button>",
    )
    .join("");
  root.innerHTML =
    '<section id="dayMenu" hidden aria-label="一起做什么"><div class="dayTitle">一起做什么？<button aria-label="收起活动" data-d="hide">×</button></div><div class="dayGrid">' +
    cards +
    "</div><footer>电视和电脑只显示你选的标签页，声音从原页播放。</footer></section>" +
    '<section id="dayNow" hidden><strong></strong><span class="dayTime"></span><button data-d="water">水声</button><button data-d="repeatWash">再搓一轮</button><button data-d="side">看动作</button><button data-d="press"></button><button data-d="gameView">看屏幕 M</button><button data-d="nextGame">换世界 N</button><span id="dayCast" hidden><a href="https://www.bilibili.com/" target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer">打开 B 站 ↗</a><button data-d="share">选择标签页</button><button data-d="zoom">大屏</button><button data-d="drop">停止投屏</button></span><button data-d="nightWater">我去倒水</button><button data-d="end">结束</button><small role="status"></small></section>' +
    '<section id="tabView" hidden><button data-d="back">返回房间</button></section>';
  box.prepend(root);
  const get = (q) => root.querySelector(q),
    button = (id) => get('[data-d="' + id + '"]');
  const menu = get("#dayMenu"),
    now = get("#dayNow"),
    screen = get("#tabView");
  const veil = document.createElement("div");
  veil.id = "washVeil";
  veil.hidden = true;
  veil.setAttribute("aria-hidden", "true");
  document.body.append(veil);
  const ui = (dailyUI = {
    root,
    btn,
    menu,
    now,
    screen,
    button,
    current: null,
    owner: null,
    box,
    veil,
  });
  const focus = () => document.querySelector("#room")?.focus({ preventScroll: true });
  const toggle = (on) => {
    menu.hidden = !on;
    btn.setAttribute("aria-expanded", String(on));
    if (on) placeDOM?.toggle();
    if (on) focus();
  };
  toggle(false);
  btn.onclick = () => toggle(menu.hidden);
  button("hide").onclick = () => toggle(false);
  for (const b of root.querySelectorAll("[data-life]"))
    b.onclick = () => {
      tripCommands.push("life:" + b.dataset.life);
      toggle(false);
    };
  button("nightWater").onclick = () => {
    tripCommands.push("activity:break:0");
    focus();
  };
  button("end").onclick = () => {
    stopDayMedia();
    tripCommands.push(ui.endCue ?? "life:end");
    focus();
  };
  button("share").onclick = () => {
    void chooseTab(ui.current, screen);
  };
  button("drop").onclick = () => {
    stopLocalTab();
    focus();
  };
  button("repeatWash").onclick = () => {
    tripCommands.push("life:repeatWash");
    focus();
  };
  button("water").onclick = () => {
    toggleWater();
    focus();
  };
  button("side").onclick = () => {
    tripCommands.push("life:side");
    focus();
  };
  button("press").onclick = () => {
    tripCommands.push("life:press");
    focus();
  };
  button("gameView").onclick = () => {
    if (placeDOM) placeDOM.toggle("atlas", placeDOM.atlas.hidden);
    focus();
  };
  button("nextGame").onclick = () => {
    tripCommands.push("nextWorld");
    focus();
  };
  button("zoom").onclick = () => {
    if (share) screen.hidden = false;
    focus();
  };
  button("back").onclick = () => {
    screen.hidden = true;
    focus();
  };
  window.addEventListener("pagehide", stopDayMedia, opts);
  document.addEventListener(
    "pointerdown",
    (e) => {
      if (!menu.hidden && !btn.contains(e.target) && !root.contains(e.target)) toggle(false);
    },
    opts,
  );
  window.addEventListener(
    "keydown",
    (e) => {
      if (
        e.repeat ||
        e.ctrlKey ||
        e.metaKey ||
        e.altKey ||
        e.isComposing ||
        e.target.closest("input,textarea,[contenteditable]") ||
        document.querySelector("dialog[open],#conversation:not([hidden]),#panel:not([hidden])")
      )
        return;
      if (e.code === "KeyT" || (e.code === "Escape" && (!screen.hidden || !menu.hidden))) {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (!screen.hidden) screen.hidden = true;
        else toggle(menu.hidden);
      } else if (["KeyG", "KeyB", "Enter", "KeyH", "KeyE", "KeyC", "KeyR", "KeyV"].includes(e.code))
        toggle(false);
    },
    { ...opts, capture: true },
  );
  return () => {
    stopDayMedia();
    veil.remove();
    root.remove();
    btn.remove();
    box.classList.remove("dailyBusy");
    dailyUI = null;
  };
}
function showDays(s) {
  const u = dailyUI;
  if (!u) return;
  const slots = s.night?.slots;
  const j = slots?.findIndex((a) => a?.id === "wash");
  const focus = slots
    ? j >= 0
      ? j
      : slots[s.night.focus]
        ? s.night.focus
        : slots[0]
          ? 0
          : 1
    : null;
  const a = slots ? slots[focus] : s.daily,
    { now, screen, button } = u;
  if (u.owner !== s || u.current !== a) stopDayMedia();
  u.current = a;
  u.owner = s;
  const cover = slots
    ? Math.max(...slots.map((v) => v?.wash?.curtain || 0))
    : a?.wash?.curtain || 0;
  u.veil.hidden = !cover;
  if (cover) u.veil.style.opacity = String(Math.min(1, cover * 1.5));
  now.hidden = !a;
  u.box.classList.toggle("dailyBusy", !!a);
  if (!a) return;
  const info = a.groom ? {} : dayBook[a.id],
    media = !!info.screen,
    live = !!a.live,
    done = a.phase === "leaving";
  if (!live) screen.hidden = true;
  const label = dayLabel(s);
  const text = (n, t) => {
    if (n.textContent !== t) n.textContent = t;
  };
  text(now.querySelector("strong"), label);
  const time = Math.floor(media ? a.played : a.time);
  text(
    now.querySelector(".dayTime"),
    a.phase === "going" || a.phase === "water" || a.phase === "out" || done
      ? ""
      : String(Math.floor(time / 60)).padStart(2, "0") + ":" + String(time % 60).padStart(2, "0"),
  );
  now.dataset.activity = a.id;
  now.dataset.phase = a.phase;
  now.querySelector("#dayCast").hidden = !media || done;
  button("zoom").hidden = button("drop").hidden = !live;
  button("share").disabled = !!casting;
  text(button("share"), live ? "重选标签页" : "选择标签页");
  button("water").hidden = a.id !== "wash" || done;
  text(button("water"), water ? "关闭水声" : "水声");
  button("repeatWash").hidden = done || a.wash?.pair == null;
  button("repeatWash").disabled = !!a.repeat;
  text(button("repeatWash"), a.repeat ? "已加一轮" : "再搓一轮");
  if (water)
    water.level.gain.setTargetAtTime(a.wash?.water ? 0.167 : 0, water.ctx.currentTime, 0.28);
  button("gameView").hidden = button("nextGame").hidden = a.id !== "game" || a.phase !== "doing";
  text(button("gameView"), placeDOM?.atlas.hidden ? "看屏幕 M" : "收起 M");
  button("press").hidden = done || a.phase === "going" || !["tv", "web", "game"].includes(a.id);
  button("side").hidden =
    button("press").hidden || a.k < 1 || !!globalThis[Symbol.for("HD0.seats.camera")];
  text(button("side"), a.side ? "看全景" : "看动作");
  const hand = a.remote;
  text(button("press"), a.id === "web" ? "指给她看" : a.id === "tv"
    ? !hand ? "拿遥控器" : hand.returning ? "正在放回" : hand.amount===1 ? "放回遥控器" : "取消拿取"
    : "加油");
  const solo = !!slots;
  u.endCue = solo ? "activity:leave:" + focus : "life:end";
  const mine = slots ? slots[0] : a;
  button("nightWater").hidden =
    !(mine?.id === "sleep" && mine.phase === "doing") ||
    !!(s.objects?.job || s.objects?.owner >= 0);
  button("end").disabled = !!(solo && ["out", "leaving"].includes(a.phase));
  const person = focus ? "她" : "我";
  text(
    button("end"),
    solo
      ? a.groom
        ? "停止洗漱"
        : a.phase === "water"
          ? "取消回床"
          : a.phase === "going"
            ? "停下"
            : person + (a.id === "sleep" ? "起床" : "洗好了")
      : a.id === "sleep"
        ? "一起起床"
        : a.id === "wash"
          ? "一起洗完"
          : "结束",
  );
  const hint =
    media && !done
      ? casting ||
        feedback ||
        (live
          ? "本机投屏中 · 回原标签页操作，声音从原页播放"
          : "只选 B 站标签页 · 不要共享窗口或桌面")
      : "";
  text(
    now.querySelector("small"),
    a.groom || nightKind(a.id)
      ? personalNight(s)
        ? residentJob(s)?.[0] === "sleep" ? "轻轻起身，不打扰她" : "只安排自己的作息"
        : "O → 随身 · 选择我或 Astra"
      : a.lounge
        ? "物件 O → 随身 · 分别离开或加入 · Page Up / Down 翻页"
        : a.id === "game" && a.phase === "doing"
          ? "WASD 移动 · 点亮五盏灯"
          : hint,
  );
}

export { installDays, showDays };
