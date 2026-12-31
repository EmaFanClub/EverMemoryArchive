import { rainPlayer } from "./rain-bed.mjs";
import { indoorSnapshot } from "./indoor.mjs";

const preference = Symbol.for("HD0.rain.level");
const settings = () => (globalThis[preference] ??= { enabled: true, level: 0.14 });
let context,
  update = () => {},
  rms = 0;
export function rainStatus() {
  const { enabled, level } = settings();
  const ready = context?.state === "running";
  return {
    enabled,
    level,
    ready,
    rms,
    label: !globalThis.AudioContext
      ? "不支持声音"
      : !enabled
        ? "开启雨声"
        : ready
          ? "静音雨声"
          : "启用雨声",
  };
}
export const showRain = (s) => update(s);
export function installRain(opts) {
  let player,
    latest,
    last = -1,
    stopAt = null;
  const silence = () => {
    player?.quiet();
    rms = 0;
  };
  function unlock(e) {
    if (document.hidden || !globalThis.AudioContext) return;
    const pref = settings();
    if (e?.target?.closest?.("[data-rain-mute]") && e.type === "click") {
      pref.enabled = !pref.enabled || context?.state !== "running";
      if (pref.enabled && !pref.level) pref.level = 0.14;
    }
    if (e?.target?.matches?.("[data-rain-gain]") && e.type === "input") {
      pref.level = Math.max(0, Math.min(1, Number(e.target.value) / 100));
      pref.enabled = pref.level > 0;
    }
    if (!pref.enabled) {
      silence();
      return;
    }
    if (context?.state !== "running") {
      try {
        context ??= new AudioContext();
        if (context.state !== "running") context.resume().catch(() => {});
      } catch {
        return;
      }
    }
    if (latest) update(latest);
  }
  document.addEventListener("click", unlock, { ...opts, capture: true });
  document.addEventListener(
    "keydown",
    (e) => {
      if (!e.repeat && !e.target?.closest?.("button,input,textarea,[contenteditable]")) unlock(e);
    },
    { ...opts, capture: true },
  );
  document.addEventListener(
    "input",
    (e) => {
      if (e.target.matches?.("[data-rain-gain]")) unlock(e);
    },
    opts,
  );
  document.addEventListener(
    "visibilitychange",
    () => {
      if (document.hidden) {
        silence();
        context?.suspend().catch(() => {});
      } else if (context && settings().enabled) context.resume().catch(() => {});
    },
    opts,
  );
  update = (s) => {
    latest = s;
    if (!context || context.state !== "running" || document.hidden) return;
    const now = context.currentTime;
    if (now - last < 0.045) return;
    last = now;
    const pref = settings();
    const m = indoorSnapshot(s, globalThis[Symbol.for("HD0.objects.camera")]).rain;
    if (!pref.enabled || !pref.level || s.rehearsal || !m.volume) {
      if (!player) return;
      stopAt ??= now;
      if (!pref.enabled || s.rehearsal || !m.volume) player.quiet();
      else player.mix({ ...m, volume: 0 }, 0);
      if (now - stopAt > 1.65) {
        player.stop();
        player = null;
        rms = 0;
      }
    } else {
      stopAt = null;
      player ??= rainPlayer(context);
      player.mix(m, pref.level);
    }
    rms = player?.level() ?? 0;
  };
  return () => {
    update = () => {};
    player?.stop();
    context?.close().catch(() => {});
    context = null;
    rms = 0;
  };
}
