import { companionLabel } from "./visitor-name.mjs";
import {
  climate,
  climateSnapshot,
  climateLabel,
  modes,
  speeds,
  directions,
  timers,
  preset,
  settable,
} from "./climate-model.mjs";
import { soundLabel } from "./climate-sound.mjs";
import { tripCommands } from "./places.mjs";

const time = (n) => Math.floor(n / 60) + ":" + String(n % 60).padStart(2, "0");
const group = (name, key, values) =>
  '<div class="acRow" role="group" aria-label="' +
  name +
  '"><span>' +
  name +
  "</span>" +
  Object.entries(values)
    .map(([k, v]) => '<button data-ac="' + key + '" data-value="' + k + '">' + v + "</button>")
    .join("") +
  "</div>";
const actors = ["我", companionLabel];
export function installClimate(panel, opts, near) {
  const root = document.createElement("section");
  root.hidden = true;
  root.className = "climateBar";
  root.setAttribute("aria-label", "空调与环境舒适度");
  root.innerHTML =
    '<div class="acRoom"><div><span>室温</span><b></b><span class="acRh"></span></div><strong></strong></div>' +
    '<div class="acPeople"><div></div><div></div></div>' +
    group("模式", "mode", modes) +
    '<div class="acRow acTemp"><span>设温</span><button data-shift="-1" aria-label="降低设定温度">−</button><output></output><button data-shift="1" aria-label="提高设定温度">＋</button></div>' +
    group("风量", "fan", speeds) +
    group("风向", "wind", directions) +
    group("定时", "timer", Object.fromEntries(timers.map((t) => [t, t ? t + "分" : "不定时"]))) +
    '<div class="acRow acDo"><button data-ac="who" data-value="0">我</button><button data-ac="who" data-value="1">' + companionLabel + '</button><button data-ac-apply>开机</button><button data-ac-off>关机</button><button data-ac-stop>停下</button></div>' +
    '<div class="acHint" role="status"></div><div class="acRow acView"><button data-shot="unit">看室内机</button><button data-shot="panel">看面板</button><button data-ac-sound>启用风声</button></div>';
  panel.append(root);
  const q = (k) => root.querySelector(k);
  const buttons = [...root.querySelectorAll("[data-ac]")];
  const write = (k, text) => {
    const el = q(k);
    if (el.textContent !== text) el.textContent = text;
  };
  let shot = "unit",
    draft,
    who = 0,
    current,
    source,
    changed;
  function update(s, on) {
    root.hidden = !on;
    if (!on) return;
    current = s;
    const c = climate(s),
      busy = !!c.job;
    if (source !== c || changed !== c.changed) {
      draft = preset(c);
      source = c;
      changed = c.changed;
    }
    const { people } = climateSnapshot(s);
    write(".acRoom b", c.temperature.toFixed(1) + "°");
    write(".acRh", "湿度 " + Math.round(c.humidity) + "%");
    const status = !c.power
      ? c.flow > 0
        ? "正在停机"
        : "已关机"
      : modes[c.mode] +
        (settable(c.mode) ? " " + c.setting + "°" : "") +
        (c.remaining
          ? " · " + time(Math.ceil(c.remaining))
          : c.compressor || c.mode === "fan"
            ? " · " + speeds[c.fan]
            : " · 保持");
    write(".acRoom strong", status);
    for (const [j, p] of people.entries())
      write(
        ".acPeople div:nth-child(" + (j + 1) + ")",
        actors[j] +
          " · " +
          p.area +
          " 体感 " +
          p.apparent.toFixed(1) +
          "° " +
          p.feel +
          (p.draft ? " · 直吹" : ""),
      );
    const set = settable(draft.mode);
    q(".acTemp").hidden = !set;
    write("output", draft.setting + " °C");
    q('[data-shift="-1"]').disabled = busy || draft.setting === 18;
    q('[data-shift="1"]').disabled = busy || draft.setting === 30;
    for (const b of buttons) {
      const k = b.dataset.ac,
        pressed = String(k === "who" ? who : draft[k]) === b.dataset.value;
      if (b.getAttribute("aria-pressed") !== String(pressed))
        b.setAttribute("aria-pressed", String(pressed));
      b.disabled = busy;
    }
    q("[data-ac-apply]").hidden = busy;
    q("[data-ac-off]").hidden = busy || !c.power;
    q("[data-ac-stop]").hidden = !busy;
    write("[data-ac-apply]", c.power ? "确认调节" : "开机");
    write("[data-ac-sound]", soundLabel());
    const tip = c.power
      ? speeds[c.fan] +
        " · " +
        directions[c.wind] +
        (people.some((p) => p.draft)
          ? " · 风正吹到人，可改上扬"
          : " · " + (c.compressor ? "压缩机运转中" : "循环送风"))
      : "选择操作人，按下开机后会走到低位面板。";
    write(
      ".acHint",
      climateLabel(s) ||
        (draft.mode === "dry"
          ? "除湿限制高风，不单独设温。"
          : draft.mode === "fan"
            ? "送风只改变体感，不制冷。"
            : tip),
    );
  }
  root.addEventListener(
    "click",
    (e) => {
      const btn = e.target.closest("button");
      if (!btn || !current) return;
      e.stopPropagation();
      const { shot: view, ac, shift, value } = btn.dataset;
      if (view) {
        shot = view;
        near(true, undefined, true);
      } else if (shift) draft.setting += Number(shift);
      else if (ac === "who") who = Number(value);
      else if (ac) draft[ac] = ac === "timer" ? Number(value) : value;
      else if (!btn.hasAttribute("data-ac-sound")) {
        const cmd = btn.hasAttribute("data-ac-stop")
          ? "stop"
          : btn.hasAttribute("data-ac-off")
            ? "off:" + who
            : ["apply", who, draft.mode, draft.setting, draft.fan, draft.wind, draft.timer].join(
                ":",
              );
        tripCommands.push("climate:" + cmd);
        near(false);
      }
      update(current, true);
    },
    opts,
  );
  return {
    update,
    select(id) {
      shot = id === "panel" ? "panel" : "unit";
    },
    target: () => "ac-" + shot,
  };
}
