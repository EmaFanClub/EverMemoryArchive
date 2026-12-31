import { debugWindow, setWindowPreview } from "./window-preview.mjs";
import { weatherNames } from "./real-world.mjs";
import { windowOutlook } from "./outlook.mjs";

export function previewBar(el, opts) {
  const card = document.createElement("div");
  card.className = "skyLab";
  card.hidden = true;
  card.innerHTML =
    '<div class="skyHead"><b>窗景预览 · 调试</b><input type="time" aria-label="预览时间"></div>' +
    '<input type="range" aria-label="预览时刻" min="0" max="1439" step="1">' +
    '<div class="skyTimes"></div><div class="skyWeather"></div>' +
    '<div class="skyHead"><small>只预览声光，不改实况</small><button data-clear>结束预览</button></div>';
  el.prepend(card);
  const q = (a) => card.querySelector(a);
  const time = q('[type="time"]'),
    slider = q('[type="range"]'),
    clear = q("[data-clear]");
  let s;
  for (const [t, name] of [
    ["06:20", "清晨"],
    ["12:30", "正午"],
    ["18:40", "黄昏"],
    ["23:10", "深夜"],
  ]) {
    const b = document.createElement("button");
    b.dataset.time = t;
    b.textContent = name;
    q(".skyTimes").append(b);
  }
  for (const [k, name] of Object.entries(weatherNames)) {
    const b = document.createElement("button");
    b.dataset.sky = k;
    b.textContent = name;
    q(".skyWeather").append(b);
  }
  const pad = (x) => String(x).padStart(2, "0");
  const selected = () => windowOutlook(s.windowPreview ?? s.realWorld?.data);
  function select(clock, sky) {
    if (!s || s.rehearsal) return;
    const o = selected();
    setWindowPreview(s, {
      time: clock ?? o.clock ?? "23:10",
      condition: sky ?? o.condition ?? (o.rain ? "rain" : "clear"),
    });
    render(s);
  }
  slider.addEventListener(
    "input",
    () => {
      const m = Number(slider.value);
      select(pad(Math.floor(m / 60)) + ":" + pad(m % 60));
    },
    opts,
  );
  time.addEventListener(
    "change",
    () => {
      if (time.value) select(time.value);
    },
    opts,
  );
  card.addEventListener("keydown", (e) => e.stopPropagation(), opts);
  card.addEventListener(
    "click",
    (e) => {
      e.stopPropagation();
      const b = e.target.closest("button");
      if (!b || !s) return;
      if (b === clear) {
        setWindowPreview(s, null);
        render(s);
      } else select(b.dataset.time, b.dataset.sky);
    },
    opts,
  );
  window.addEventListener(
    "hashchange",
    () => {
      if (s && !debugWindow()) setWindowPreview(s, null);
    },
    opts,
  );
  const buttons = [...card.querySelectorAll("[data-time],[data-sky]")];
  function render(state, open = true) {
    s = state;
    const hidden = !debugWindow() || !!s.rehearsal;
    if (card.hidden !== hidden) card.hidden = hidden;
    if (card.hidden || !open) return;
    const o = selected(),
      enabled = !!s.windowPreview;
    const t = o.clock ?? "23:10";
    if (document.activeElement !== time && time.value !== t) time.value = t;
    const m = String(Number(t.slice(0, 2)) * 60 + Number(t.slice(-2)));
    if (slider.value !== m) slider.value = m;
    if (slider.getAttribute("aria-valuetext") !== t) slider.setAttribute("aria-valuetext", t);
    if (clear.disabled === enabled) clear.disabled = !enabled;
    for (const b of buttons) {
      const v = String(enabled && (b.dataset.time === t || b.dataset.sky === o.condition));
      if (b.getAttribute("aria-pressed") !== v) b.setAttribute("aria-pressed", v);
    }
  }
  return render;
}
