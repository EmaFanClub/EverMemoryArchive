import { residentLabel } from "../scene/label.mjs";
import { choices, startRehearsal, exitRehearsal, rehearsalView } from "./rehearsal.mjs";
import { rates, setRoomRate } from "./room-clock.ts";
import { seekRhythm, rhythmSnapshot } from "./rhythm.mjs";

let update = () => {};
export function showRhythm(s) {
  update(s);
}
function duration(n) {
  const t = Math.max(0, Math.floor(n));
  return [Math.floor(t / 60), t % 60].map((x) => String(x).padStart(2, "0")).join(":");
}
function plan(p, now) {
  const hint = p.tentative;
  if (p.next) return "接着 · " + p.next.label;
  if (!hint) return "还没安排";
  const range =
    hint.until === null
      ? hint.from > now
        ? duration(hint.from - now) + " 后"
        : "时间未定"
      : duration(hint.from - now) + "–" + duration(hint.until - now) + " 后";
  return "想 " + hint.label + " · " + range;
}
function write(el, text) {
  if (el.textContent !== text) el.textContent = text;
}
export function installRhythm(opts) {
  const panel = document.querySelector("#panel"),
    values = document.querySelector("#values");
  if (!panel || !values) return () => {};
  const visiting = document.documentElement?.hasAttribute?.("data-together");
  const root = document.createElement("section");
  root.id = "rhythmLab";
  root.setAttribute("aria-label", "作息调试");
  root.hidden = true;
  root.innerHTML =
    '<div class="rhTop"><strong>' + (visiting ? '本机作息 · 模拟' : '作息') + '</strong><time></time><button type="button" data-clock="pin">固定到画面</button></div>' +
    '<div class="rhRates" role="group" aria-label="房间模拟速度">' +
    rates
      .map(
        (n) =>
          '<button type="button" data-clock="' +
          n +
          '" aria-label="' +
          n +
          ' 倍速">' +
          n +
          "×</button>",
      )
      .join("") +
    '<button type="button" data-clock="seek" title="以 8 倍播放，遇到变化就恢复原速；最长快进 60 秒房间时间">下一步</button></div>' +
    ["我", visiting ? residentLabel : "Astra"]
      .map(
        (name) =>
          '<div class="rhPerson"><b>' +
          name +
          "</b><span></span><time></time><small></small></div>",
      )
      .join("") +
    '<section class="rhScenes" aria-label="一键演练" hidden>' +
    '<div class="rhIntro"><b>一键演练</b><span>临时场景 · 退出后还原</span></div>' +
    '<div class="rhChoices">' +
    choices
      .map(
        ({ id, title }) => '<button type="button" data-scene="' + id + '">' + title + "</button>",
      )
      .join("") +
    "</div>" +
    '<div class="rhTake" hidden><div class="rhMeta"><b></b><span></span></div>' +
    '<div class="rhTrack"><i></i></div><div class="rhBeat" role="status"></div>' +
    '<div class="rhTools"><button type="button" data-scene="again">重演</button>' +
    '<button type="button" data-scene="swap">互换重演</button>' +
    '<button type="button" data-scene="exit" title="回到演练前的房间">退出演练</button></div></div>' +
    '<span class="rhWarning" role="alert" hidden>请等对话结束，或先退出投屏活动。</span></section>' +
    "<details><summary>最近的活动</summary><ol></ol></details>" +
    '<div class="rhNote">仅影响本页模拟。手动走动时回到 1×，不会替任何人做决定。</div>';
  values.before(root);
  const pin = root.querySelector("[data-clock=pin]");
  const seek = root.querySelector("[data-clock=seek]");
  const buttons = rates.map((n) => root.querySelector('[data-clock="' + n + '"]'));
  const people = Array.from(root.querySelectorAll(".rhPerson"));
  const details = root.querySelector("details"),
    historyList = details.querySelector("ol");
  const time = root.querySelector(".rhTop time");
  const lab = root.querySelector(".rhScenes");
  const intro = lab.querySelector(".rhIntro"),
    menu = lab.querySelector(".rhChoices");
  const take = lab.querySelector(".rhTake"),
    swap = lab.querySelector('[data-scene="swap"]');
  const warning = lab.querySelector(".rhWarning");
  function showTake(s) {
    lab.hidden = location.hash !== "#debug";
    if (lab.hidden) return;
    const v = rehearsalView(s);
    intro.hidden = menu.hidden = !!v;
    take.hidden = !v;
    if (!v) return;
    swap.hidden = v.id === "round";
    const state = { done: "完成", manual: "已接管", blocked: "已停下", running: "演练中" }[
      v.status
    ];
    write(take.querySelector("b"), v.title + (v.reverse ? " · 互换" : ""));
    write(take.querySelector(".rhMeta span"), state + " " + v.number + "/" + v.total);
    write(take.querySelector(".rhBeat"), v.text);
    take.querySelector("i").style.width = (100 * v.number) / v.total + "%";
  }
  let current, oldLog;
  function debugLink(s) {
    setRoomRate(s, 4);
    s.debugClock.pinned = true;
  }
  function close(s) {
    exitRehearsal(s);
    warning.hidden = true;
    setRoomRate(s, 1);
    s.debugClock.pinned = false;
    details.open = false;
  }
  const render = (s) => {
    if (current !== s && location.hash === "#debug" && !s.debugClock) debugLink(s);
    current = s;
    const pinOn = !!s.debugClock?.pinned,
      floating = panel.hidden;
    root.hidden = floating && !pinOn;
    if (root.hidden) return;
    if (floating && root.parentNode !== document.body) document.body.append(root);
    if (!floating && root.parentNode !== panel) values.before(root);
    root.classList.toggle("floating", floating);
    showTake(s);
    const view = rhythmSnapshot(s);
    const running =
      view.manual && view.speed > 1 ? "手动 1×" : view.seeking ? "快进中" : view.speed + "×";
    write(time, "+" + duration(view.roomSeconds) + " · " + running);
    write(pin, pinOn ? "关闭并恢复 1×" : "固定到画面");
    pin.setAttribute("aria-pressed", String(pinOn));
    write(seek, view.seeking ? "停下" : "下一步");
    for (const [k, b] of buttons.entries())
      b.setAttribute("aria-pressed", String(view.speed === rates[k]));
    for (const [j, row] of people.entries()) {
      const p = view.people[j];
      write(row.querySelector("span"), p.label);
      write(row.querySelector("time"), duration(p.elapsed));
      write(row.querySelector("small"), plan(p, view.roomSeconds));
    }
    if (details.open) {
      const events = view.people
        .flatMap((p, j) => p.recent.map((e) => ({ ...e, actor: j ? (s.house ? residentLabel : "Astra") : "我" })))
        .sort((a, b) => b.to - a.to)
        .slice(0, 8);
      const key = JSON.stringify(events);
      if (oldLog !== key) {
        const lines = events.map(
          (e) => "+" + duration(e.from) + " — " + duration(e.to) + "　" + e.actor + " · " + e.label,
        );
        historyList.replaceChildren(
          ...(lines.length ? lines : ["还没有结束的活动"]).map((text) => {
            const li = document.createElement("li");
            li.textContent = text;
            return li;
          }),
        );
        oldLog = key;
      }
    }
  };
  root.addEventListener(
    "click",
    (e) => {
      const button = e.target.closest("button");
      if (!current || !button) return;
      const { clock: cmd, scene } = button.dataset;
      const s = current;
      if (scene) {
        if (location.hash !== "#debug") return;
        const v = rehearsalView(s);
        warning.hidden = true;
        if (scene === "exit") exitRehearsal(s);
        else {
          const replay = scene === "again" || scene === "swap";
          warning.hidden = startRehearsal(
            s,
            replay ? v?.id : scene,
            replay && (scene === "swap" ? !v?.reverse : v?.reverse),
          );
          if (warning.hidden) details.open = false;
        }
        render(s);
        return;
      }
      if (!cmd) return;
      if (cmd === "pin") {
        if (s.debugClock?.pinned) close(s);
        else {
          setRoomRate(s, 1);
          s.debugClock.pinned = true;
        }
      } else if (cmd === "seek") {
        if (s.debugClock?.seek) setRoomRate(s, 1);
        else seekRhythm(s);
      } else setRoomRate(s, Number(cmd));
      render(s);
    },
    opts,
  );
  root.addEventListener(
    "keydown",
    (e) => {
      if (e.key === "Enter" || e.key === " ") e.stopPropagation();
    },
    opts,
  );
  window.addEventListener(
    "hashchange",
    (e) => {
      if (!current) return;
      if (location.hash === "#debug") debugLink(current);
      else if (new URL(e.oldURL).hash === "#debug") close(current);
      render(current);
    },
    opts,
  );
  update = render;
  return () => {
    root.remove();
    if (update === render) update = () => {};
  };
}
