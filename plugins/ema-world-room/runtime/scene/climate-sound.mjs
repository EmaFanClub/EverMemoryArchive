// Local synthesis only. Room time moves the blades; audio runs at wall rate.
export function fanMix(c, cam) {
  const p = cam?.position;
  const d = p ? Math.hypot(p.x - 0.2, p.y - 2.25, p.z + 3.4) : 3;
  const right = cam?.matrixWorld?.elements;
  const side =
    !right || !p
      ? 0
      : ((0.2 - p.x) * right[0] + (2.25 - p.y) * right[1] + (-3.4 - p.z) * right[2]) /
        Math.max(0.1, d);
  const level = c?.flow || 0;
  return {
    volume: (level * 0.115) / (1 + 0.22 * d),
    pitch: 46 + level * 23,
    filter: 355 + level * 600,
    pan: Math.max(-0.7, Math.min(0.7, side)),
    motor: c?.compressor ? 0.049 : 0.018,
  };
}
export function hiss(a) {
  let seed = 77;
  for (let i = 0; i < a.length; i++) {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    a[i] = seed / 2147483648 - 1;
  }
}
export function blower(ctx) {
  const air = ctx.createBufferSource(),
    band = ctx.createBiquadFilter(),
    hum = ctx.createOscillator(),
    weight = ctx.createGain(),
    master = ctx.createGain(),
    side = ctx.createStereoPanner();
  air.buffer = ctx.createBuffer(1, Math.round(ctx.sampleRate * 2), ctx.sampleRate);
  hiss(air.buffer.getChannelData(0));
  air.loop = true;
  band.type = "lowpass";
  band.Q.value = -3;
  master.gain.value = 0;
  air.connect(band);
  band.connect(master);
  hum.connect(weight);
  weight.connect(master);
  master.connect(side);
  side.connect(ctx.destination);
  air.start();
  hum.start();
  const ramp = (param, value) => param.setTargetAtTime(value, ctx.currentTime, 0.095);
  return {
    mix(m) {
      ramp(master.gain, m.volume);
      ramp(side.pan, m.pan * 0.72);
      ramp(band.frequency, m.filter);
      ramp(hum.frequency, m.pitch);
      ramp(weight.gain, m.motor);
    },
    stop() {
      air.stop();
      hum.stop();
      side.disconnect();
    },
  };
}

let muted = false,
  update = () => {},
  context;
export const soundLabel = () =>
  !globalThis.AudioContext
    ? "无风声"
    : muted
      ? "开启风声"
      : context?.state === "running"
        ? "关闭风声"
        : "启用风声";
export const showFan = (s) => update(s);
export function installFan(opts) {
  let sound,
    active = false,
    last = -1,
    offAt = null;
  const unlock = (e) => {
    if (!globalThis.AudioContext) return;
    const b = e.target.closest?.("button");
    if (b?.hasAttribute("data-ac-sound")) muted = context?.state === "running" ? !muted : false;
    else if (!active && !b?.matches('[data-scene="climate"],[data-ac-apply]')) return;
    if (muted) return;
    try {
      context ??= new AudioContext();
      if (context.state === "suspended") context.resume().catch(() => {});
    } catch {}
  };
  document.addEventListener("click", unlock, { ...opts, capture: true });
  update = (s) => {
    const c = s.climate;
    active = !!(c?.power || c?.job || s.rehearsal?.id === "climate");
    if (!context || context.state !== "running") return;
    const t = context.currentTime;
    if (t - last < 0.05) return;
    last = t;
    if (!muted && c?.flow > 0) {
      offAt = null;
      sound ??= blower(context);
      sound.mix(fanMix(c, globalThis[Symbol.for("HD0.objects.camera")]));
    } else if (sound) {
      offAt ??= t;
      sound.mix(fanMix(null));
      if (t - offAt > 0.65) {
        sound.stop();
        sound = null;
      }
    }
  };
  return () => {
    update = () => {};
    sound?.stop();
    context?.close().catch(() => {});
    context = null;
  };
}
