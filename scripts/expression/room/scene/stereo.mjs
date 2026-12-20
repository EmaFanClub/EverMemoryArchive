import { renderSide, duration, releases } from "./score.mjs";

// The actual sources in HD0, ordered left to right from the listening seat.
export const speakers = [
  [0.331, 0.59, -1.21],
  [0.331, 0.59, -2.79],
];
export function soundField(camera) {
  const eye = camera?.position ?? { x: 2.32, y: 0.73, z: -2 },
    right = camera?.matrixWorld?.elements ?? [0, 0, -1];
  return speakers.map(([x, y, z]) => {
    const dx = x - eye.x,
      dy = y - eye.y,
      dz = z - eye.z;
    const r = Math.max(0.01, Math.hypot(dx, dy, dz));
    const side = (dx * right[0] + dy * right[1] + dz * right[2]) / r;
    return {
      pan: Math.max(-0.91, Math.min(0.91, side)),
      gain: 0.84 / (1 + 0.225 * Math.max(0, r - 1.25)),
    };
  });
}

// Nodes, user-selected File objects and PCM must never enter room snapshots,
// hot-reload structuredClone, localStorage, the chat bridge or a network request.
export function createStereo(
  make = () => new AudioContext({ latencyHint: "playback" }),
  render = renderSide,
) {
  let ctx,
    mix,
    analyser,
    outputs,
    samples,
    source,
    cache,
    token = 0,
    offset = 0,
    startAt = 0,
    loading = -1,
    error = "",
    ended = false;
  const custom = new Map();
  const title = (id) =>
    releases[id >> 1]?.tracks[id % 2] ??
    custom
      .get(id)
      ?.name?.replace(/\.[^.]+$/u, "")
      .slice(0, 56) ??
    "";
  function bind(id, file) {
    if (loading >= 0 || source || ![4, 5].includes(id)) return false;
    if (file && (file.size > 32 * 1024 * 1024 || !file.size)) return false;
    if (cache?.id === id) cache = null;
    if (file) custom.set(id, file);
    else custom.delete(id);
    error = "";
    return true;
  }
  function unlock() {
    try {
      if (!ctx) {
        ctx = make();
        mix = ctx.createGain();
        mix.gain.value = 0.22;
        analyser = ctx.createAnalyser();
        analyser.fftSize = 1024;
        samples = new Float32Array(analyser.fftSize);
        mix.connect(analyser);
        analyser.connect(ctx.destination);
        outputs = speakers.map(() => {
          const gain = ctx.createGain(),
            pan = ctx.createStereoPanner();
          gain.connect(pan);
          pan.connect(mix);
          return { gain, pan };
        });
      }
      if (ctx.state !== "running") {
        const now = ctx;
        ctx.resume().catch(() => {
          if (ctx === now) error = "浏览器没有开启声音，请再点一次播放";
        });
      }
      return true;
    } catch {
      error = "当前页面不能打开音频，请检查浏览器声音设置";
      return false;
    }
  }
  function clock() {
    return source
      ? Math.min(cache.buffer.duration, offset + Math.max(0, ctx.currentTime - startAt))
      : offset;
  }
  function snapshot() {
    return {
      loaded: cache?.id ?? -1,
      instrument: cache?.instrument,
      seconds: clock(),
      playing: !!source && ctx?.state === "running",
      ended,
      error,
      loadedSeconds: cache?.buffer.duration || 0,
      loading,
      ready: ctx?.state === "running",
    };
  }
  function pause() {
    token++;
    loading = -1;
    if (source) {
      offset = clock();
      const old = source;
      source = null;
      old.node.onended = null;
      const now = ctx.currentTime;
      old.fade.gain.cancelScheduledValues(now);
      old.fade.gain.setValueAtTime(old.fade.gain.value, now);
      old.fade.gain.linearRampToValueAtTime(0, now + 0.018);
      old.node.stop(now + 0.021);
    }
    return offset;
  }
  function reset() {
    pause();
    offset = 0;
    ended = false;
    error = "";
  }
  function prepare(id) {
    reset();
    if (!ctx) {
      error = "请在唱机上点一次播放以开启声音";
      return;
    }
    if (!title(id)) {
      error = "这一面还没有音乐，请先选择本机音频";
      return;
    }
    if (cache?.id === id) return;
    const tag = token,
      device = ctx;
    loading = id;
    cache = null;
    async function load() {
      let buffer, instrument;
      if (id < 4) {
        const rendered = await render(id, async () => {
          if (tag !== token) throw Error("cancelled");
          await new Promise((resolve) => setTimeout(resolve, 0));
        });
        if (tag !== token) return;
        const { channels, sampleRate } = rendered;
        instrument = rendered.instrument;
        buffer = device.createBuffer(2, channels[0].length, sampleRate);
        channels.forEach((values, i) => buffer.copyToChannel(values, i));
      } else {
        const file = custom.get(id);
        const bytes = await file.arrayBuffer();
        if (tag !== token) return;
        buffer = await device.decodeAudioData(bytes);
      }
      if (tag !== token) return;
      if (!(buffer.duration > 0.01) || !Number.isFinite(buffer.duration)) throw Error("empty");
      cache = { id, buffer, instrument };
      loading = -1;
    }
    load().catch(() => {
      if (tag === token) {
        loading = -1;
        error = id < 4 ? "合成未完成，请重试" : "无法解码，请另选一首 MP3、WAV 或浏览器支持的音频";
      }
    });
  }
  function play(id, seconds) {
    if (!ctx || ctx.state !== "running" || cache?.id !== id || source) return false;
    const { buffer } = cache;
    try {
      const node = ctx.createBufferSource(),
        fade = ctx.createGain(),
        split = ctx.createChannelSplitter(2);
      node.buffer = buffer;
      node.connect(fade);
      fade.connect(split);
      outputs.forEach(({ gain }, i) => split.connect(gain, buffer.numberOfChannels === 1 ? 0 : i));
      startAt = ctx.currentTime + 0.012;
      offset = Math.max(0, Math.min(seconds, buffer.duration - 0.01));
      fade.gain.setValueAtTime(0, startAt);
      fade.gain.linearRampToValueAtTime(buffer.numberOfChannels === 1 ? 0.71 : 1, startAt + 0.025);
      node.onended = () => {
        if (source?.node !== node) return;
        source = null;
        offset = buffer.duration;
        ended = true;
      };
      node.start(startAt, offset);
      source = { node, fade };
      ended = false;
      return true;
    } catch {
      error = "未能开始播放，请重试";
      return false;
    }
  }
  let previousTime = -1,
    previousVolume = -1;
  function spatial(camera, volume) {
    if (!ctx || !mix || !outputs) return;
    const now = ctx.currentTime;
    if (previousVolume !== volume) {
      mix.gain.setTargetAtTime(volume * 0.86, now, 0.018);
      previousVolume = volume;
    }
    if (now - previousTime < 0.075) return;
    previousTime = now;
    soundField(camera).forEach(({ gain, pan }, i) => {
      outputs[i].gain.gain.setTargetAtTime(gain, now, 0.085);
      outputs[i].pan.pan.setTargetAtTime(pan, now, 0.085);
    });
  }
  function level() {
    if (!source || !analyser || ctx.state !== "running") return 0;
    analyser.getFloatTimeDomainData(samples);
    let sum = 0;
    for (const v of samples) sum += v * v;
    return Math.sqrt(sum / samples.length);
  }
  function dispose() {
    reset();
    cache = null;
    custom.clear();
    if (ctx && ctx.state !== "closed") ctx.close().catch(() => {});
    ctx = null;
    outputs = null;
    analyser = null;
    mix = null;
    previousTime = -1;
    previousVolume = -1;
  }
  return {
    bind,
    title,
    unlock,
    snapshot,
    prepare,
    pause,
    reset,
    play,
    spatial,
    level,
    dispose,
    duration: (id) => (cache?.id === id ? cache.buffer.duration : duration(id)),
  };
}
export const stereo = createStereo();
