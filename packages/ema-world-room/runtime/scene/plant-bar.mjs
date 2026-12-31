import { companionLabel } from "./visitor-name.mjs";
import { plots, potFor } from "./plant-layout.mjs";
import { plantSnapshot, plantLabel, actorName } from "./plant-state.mjs";
import { tripCommands } from "./places.mjs";

const say = (el, s) => {
  if (el.textContent !== s) el.textContent = s;
};
export function installPlants(panel, opts, near) {
  const root = document.createElement("section");
  root.className = "plantBar";
  root.hidden = true;
  root.setAttribute("aria-label", "照顾植物");
  root.innerHTML =
    '<div class="plantGrid">' +
    plots
      .map(
        (p) =>
          '<button data-pot="' +
          p.id +
          '"><small>' +
          p.where +
          "</small><strong>" +
          p.name +
          "</strong><span></span></button>",
      )
      .join("") +
    '</div><div class="potLine"><strong></strong><span></span></div>' +
    '<div class="chooseHand"><button data-gardener="0">我</button><button data-gardener="1">' + companionLabel + '</button>' +
    '<button data-act="care">照顾这盆</button></div>' +
    '<div class="plantOps"><button data-act="check">只检查</button><button data-act="water">浇水</button><button data-act="wipe">擦叶</button></div>' +
    '<div class="plantWork"><span role="status"></span><button data-stop>停下</button></div>' +
    '<small class="plantHint"></small>';
  panel.append(root);
  const find = (q) => root.querySelector(q),
    pots = Array.from(root.querySelectorAll("[data-pot]"));
  let chosen = "living",
    who = 0,
    state,
    job;
  function select(id) {
    if (potFor(id)) chosen = id;
  }
  function update(s, on) {
    root.hidden = !on;
    state = s;
    if (!on) return;
    const { job: v, canMl, pots: items, last, volatile } = plantSnapshot(s);
    if (v && job !== v.id) {
      select(v.id);
      who = v.actor;
    }
    job = v?.id;
    let item;
    for (const [i, el] of pots.entries()) {
      const p = items[i],
        here = chosen === p.id;
      if (here) item = p;
      el.setAttribute("aria-pressed", String(here));
      say(
        el.querySelector("span"),
        p.checkedBy == null
          ? "还没检查"
          : p.moist
            ? p.clean
              ? "土润 · 叶净"
              : "土润 · 有灰"
            : p.clean
              ? "土干 · 叶净"
              : "土干 · 有灰",
      );
    }
    const lastName = item.wateredBy == null ? "" : actorName(item.wateredBy) + "浇过水";
    say(
      find(".potLine strong"),
      lastName || (item.checkedBy == null ? "先看看盆土" : actorName(item.checkedBy) + "检查过"),
    );
    say(find(".potLine span"), "壶里 " + canMl + " ml");
    for (const el of root.querySelectorAll("[data-gardener]")) {
      el.disabled = !!v;
      el.setAttribute("aria-pressed", String(Number(el.dataset.gardener) === who));
    }
    for (const el of root.querySelectorAll("[data-act]")) el.disabled = !!v;
    const status = plantLabel(s) || (last?.id === chosen ? last.message : "");
    find(".plantWork").hidden = !status;
    say(find("[role=status]"), status);
    const stop = find("[data-stop]");
    stop.hidden = !v || (v.cancelled && v.phase !== "held");
    say(stop, v?.phase === "held" ? "再试归位" : "停下");
    say(
      find(".plantHint"),
      s.rehearsal
        ? "演练副本 · 不改变房间里的四盆植物"
        : volatile
          ? "本次照料仅在当前页有效"
          : "先检查，缺水才浇，有灰才擦。两个人共用阳台的水壶。",
    );
  }
  root.addEventListener(
    "click",
    (e) => {
      const el = e.target.closest("button");
      if (!el || !state || el.disabled) return;
      const { pot, gardener, act, stop } = el.dataset;
      if (pot) {
        select(pot);
        near(true);
      }
      if (gardener != null) who = Number(gardener);
      if (act) {
        tripCommands.push("plant:" + act + ":" + who + ":" + chosen);
        near(false);
      }
      if (stop != null) {
        tripCommands.push(state.plants.job?.phase === "held" ? "plant:return" : "plant:stop");
        near(false);
      }
      update(state, true);
    },
    opts,
  );
  return { update, select, target: () => "plant-" + chosen };
}
