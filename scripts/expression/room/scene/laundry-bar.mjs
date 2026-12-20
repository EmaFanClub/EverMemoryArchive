import { companionLabel } from "./visitor-name.mjs";
import { linens, linen, laundryLabel, laundrySnapshot, nameOf } from "./laundry-model.mjs";
import { tripCommands } from "./places.mjs";
import { visiting } from "./visit-actions.mjs";

function text(el, v) {
  if (el.textContent !== v) el.textContent = v;
}
const clock = (t) => Math.floor(t / 60) + ":" + String(t % 60).padStart(2, "0");
export function installLaundry(panel, opts, near) {
  const root = document.createElement("section");
  root.hidden = true;
  root.className = "laundryBar";
  root.setAttribute("aria-label", "晾晒与家务");
  root.innerHTML =
    '<div class="lineHeader"><strong>晾晒与家务</strong><span></span><button data-air>加强通风</button></div>' +
    '<div class="linenList">' +
    linens
      .map(
        (p) =>
          '<button data-linen="' +
          p.id +
          '"><i></i><b>' +
          p.name +
          "</b><span></span><small></small></button>",
      )
      .join("") +
    "</div>" +
    '<div class="linenRead"><span></span><small></small></div><div class="linenGauge"><i></i></div>' +
    '<div class="linenBy"><button data-who="0">我</button><button data-who="1">' + companionLabel + '</button><button data-do="wash">洗好晾上</button><button data-do="collect">收下叠好</button></div>' +
    '<div class="linenOps"><button data-do="use"></button><button data-do="hang">直接晾晒</button><button data-view>看晾衣杆</button></div>' +
    '<div class="linenStatus"><span role="status"></span><button data-halt>停下</button></div><small class="linenHint"></small>';
  panel.append(root);
  const q = (k) => root.querySelector(k),
    list = [...root.querySelectorAll("[data-linen]")];
  let chosen = "shirt",
    who = 0,
    state,
    onLine = false,
    active;
  function select(id) {
    if (linen(id)) chosen = id;
    onLine = id === "line" || state?.laundry?.items?.[chosen]?.at === "line";
  }
  function update(s, on) {
    root.hidden = !on;
    state = s;
    if (!on) return;
    const { items, job: v, air, last, floor, volatile } = laundrySnapshot(s);
    const live = visiting(s);
    const room = live && s.house.objectsGranted && !s.house.local &&
      s.now - s.house.receivedAt <= 32 ? s.house.dwelling : null;
    if (live) {
      const towel = items.find(a => a.id === "towel");
      towel.at = room?.state[2] ? "line" : "home";
      who = 0;
    }
    if (v && active !== v.id) {
      chosen = v.id;
      who = v.actor;
    }
    active = v?.id;
    q("[data-air]").setAttribute("aria-pressed", String(air));
    text(q(".lineHeader span"), "阳台 " + items.filter((a) => a.at === "line").length + "/" + items.length);
    for (const [i, a] of items.entries()) {
      const el = list[i];
      el.setAttribute("aria-pressed", String(a.id === chosen));
      if (live && a.id === "towel") {
        text(el.querySelector("span"), !room ? "未同步" : a.at === "line" ? "阳台" : "卫浴");
        text(el.querySelector("small"), "房间共享");
        continue;
      }
      text(
        el.querySelector("span"),
        a.at === "line" ? "阳台" : a.at === "hand" ? nameOf(v.actor) + "手中" : linens[i].where,
      );
      text(
        el.querySelector("small"),
        a.dry
          ? a.dirty
            ? "待清洗"
            : a.at === "line"
              ? "可以收了"
              : "干爽"
          : a.at === "line"
            ? clock(a.remaining)
            : "湿 " + a.wet + "%",
      );
    }
    const p = linen(chosen),
      a = items.find((x) => x.id === chosen),
      shared = live && chosen === "towel",
      hanging = a.at === "line";
    const msg =
      a.at === "hand"
        ? "照料中"
        : hanging
          ? a.dry
            ? "已晾干，可收回"
            : "约 " + clock(a.remaining) + " 后晾干"
          : a.returnedBy != null
            ? nameOf(a.returnedBy) + "已收回"
            : a.dirty
              ? "用过，待清洗"
              : "在原处";
    text(q(".linenRead span"), shared ? "共享白毛巾" : msg);
    text(q(".linenRead small"), shared ? "" : "湿度 " + a.wet + "%");
    q(".linenGauge").hidden = shared;
    q(".linenGauge i").style.width = a.wet + "%";
    for (const el of root.querySelectorAll("[data-who]")) {
      el.hidden = live && el.dataset.who !== "0";
      el.disabled = !!v;
      el.setAttribute("aria-pressed", String(Number(el.dataset.who) === who));
    }
    for (const el of root.querySelectorAll("[data-do]")) {
      const op = el.dataset.do;
      el.hidden = op === "collect" ? !hanging : op === "wash" ? hanging :
        shared || (op === "use" && !p.use);
      if (op === "wash") text(el, shared ? "晾毛巾" : "洗好晾上");
      if (shared) {
        el.disabled = !!v || !room?.visitor?.includes(hanging ? "collect" : "laundry");
        continue;
      }
      el.disabled =
        !!v ||
        (op === "collect" ? !a.dry : hanging) ||
        (op === "use" &&
          (a.wet > (p.id === "mat" ? 86 : 40) || (p.id === "mat" ? !floor : a.dirty)));
    }
    text(q('[data-do="use"]'), p.use ?? "");
    const status = laundryLabel(s) || (last?.id === chosen ? last.message : "");
    q(".linenStatus").hidden = !status;
    text(q("[role=status]"), status);
    const stop = q("[data-halt]");
    stop.hidden = !v || (v.cancelled && v.phase !== "held");
    text(stop, v?.phase === "held" ? "再试放回" : "停下");
    text(
      q(".linenHint"),
      shared ? "白毛巾以房间实况为准。洗衣服请选择短袖上衣。" : s.rehearsal
        ? s.rehearsal.id === "laundry" && s.rehearsal.status === "running"
          ? "独立演练 · 风干 ×8，不影响日常房间。"
          : "独立演练，不影响日常房间。"
        : volatile
          ? "当前页临时保存"
          : hanging
            ? nameOf(a.hungBy) + "晾的。干透后谁都可以收，叠好送回原处。"
            : chosen === "mat"
              ? "地面水迹 " + floor + "% · 洗澡后吸水。地垫拿走后，水迹留在地面。"
              : "晾晒不占用双手。下雨天在檐下晾，通风会干得快些。",
    );
  }
  root.addEventListener(
    "click",
    (e) => {
      const el = e.target.closest("button");
      if (!el || el.disabled || !state) return;
      const d = el.dataset;
      if (d.who != null) who = Number(d.who);
      if (d.linen) {
        select(d.linen);
        near(true);
      }
      if (d.view != null) {
        onLine = true;
        near(true, undefined, true);
      }
      if (d.air != null) tripCommands.push("laundry:air");
      if (d.do) {
        tripCommands.push("laundry:" + d.do + ":" + who + ":" + chosen);
        near(false);
      }
      if (d.halt != null) {
        tripCommands.push(state.laundry.job?.phase === "held" ? "laundry:retry" : "laundry:stop");
        near(false);
      }
      update(state, true);
    },
    opts,
  );
  return { update, select, target: () => (onLine ? "linen-line" : "linen-" + chosen) };
}
