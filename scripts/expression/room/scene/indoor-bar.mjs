import { indoorSnapshot, setCurtains } from "./indoor.mjs";
import { rainStatus } from "./rain-sound.mjs";

export function indoorBar(el, opts, look) {
  const card = document.createElement("div");
  card.className = "windowSeat";
  card.innerHTML =
    '<div class="seatHead"><b>窗帘</b><small data-fabric></small><div class="seatShots"><button data-eye="interior">室内</button><button data-eye="bedsideWindow">床边</button><button data-eye="reality">窗边</button></div></div>' +
    '<input aria-label="窗帘开度" type="range" min="0" max="100" step="1" data-rail>' +
    '<div class="shadeKeys"><button data-drape="auto">自动</button><button data-drape="closed">合上</button><button data-drape="half">半开</button><button data-drape="open">拉开</button></div>' +
    '<div class="seatHead"><b>雨声</b><small data-hear></small><button data-rain-mute></button></div>' +
    '<div class="seatHead"><input aria-label="雨声音量" type="range" min="0" max="100" step="1" data-rain-gain><output></output><meter min="0" max="0.11" value="0" aria-label="雨声电平"></meter></div>';
  el.prepend(card);
  const q = (k) => card.querySelector(k);
  const rail = q("[data-rail]"),
    gain = q("[data-rain-gain]"),
    mute = q("[data-rain-mute]"),
    bar = q("meter");
  let s;
  const mark = (b, flag) => {
    if (b.getAttribute("aria-pressed") !== String(flag))
      b.setAttribute("aria-pressed", String(flag));
  };
  const text = (x, value) => {
    if (x.textContent !== value) x.textContent = value;
  };
  const drapes = Array.from(card.querySelectorAll("[data-drape]")),
    views = Array.from(card.querySelectorAll("[data-eye]"));
  function render(state, open = true) {
    s = state;
    if (!open) return;
    if (card.hidden !== !!s.rehearsal) card.hidden = !!s.rehearsal;
    if (card.hidden) return;
    const v = indoorSnapshot(s);
    const n = String(Math.round(v.target * 100));
    text(
      q("[data-fabric]"),
      v.pass ? "通行让位" : (v.mode === "auto" ? "自动 · " : "手动 · ") + n + "%",
    );
    if (rail.value !== n) rail.value = n;
    drapes.forEach((b, i) =>
      mark(
        b,
        i === 0 ? v.mode === "auto" : v.mode === "manual" && v.target === [null, 0, 0.5, 1][i],
      ),
    );
    for (const b of views) mark(b, look() === b.dataset.eye);
    const r = rainStatus();
    const volume = String(Math.round(r.level * 100));
    if (gain.value !== volume) gain.value = volume;
    text(q("output"), volume + "%");
    text(mute, r.label);
    mute.disabled = !globalThis.AudioContext;
    mark(mute, r.enabled && r.ready);
    const mode =
      v.weather === "storm" ? "雨幕与远雷" : v.weather === "rain" ? "雨落窗沿" : "模拟夜雨";
    text(
      q("[data-hear]"),
      !r.enabled || !r.level
        ? "已静音"
        : !v.rain.volume
          ? "无雨 · 静候"
          : mode + (v.gap < 0.4 ? " · 帘后" : ""),
    );
    bar.value = r.rms;
  }
  rail.addEventListener(
    "input",
    () => {
      if (s) {
        setCurtains(s, Number(rail.value) / 100);
        render(s);
      }
    },
    opts,
  );
  card.addEventListener("keydown", (e) => e.stopPropagation(), opts);
  card.addEventListener(
    "click",
    (e) => {
      e.stopPropagation();
      const b = e.target.closest("button");
      if (!b || !s || s.rehearsal) return;
      if (b.dataset.drape) setCurtains(s, b.dataset.drape);
      if (b.dataset.eye) look(b.dataset.eye);
      render(s);
    },
    opts,
  );
  return render;
}
