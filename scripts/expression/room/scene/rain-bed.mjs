// Local, deterministic stereo ambience. Long independent loop lengths;
// no remote samples, microphone, timers or simulation-time pitch changes.
export const rate = 24000;
const tau = 2 * Math.PI;
export function rainLayer(kind, channel) {
  let seed = 0xc0a57 + kind * 7831 + channel * 12281;
  const rand = () => (seed = (1664525 * seed + 1013904223) >>> 0) / 4294967296;
  const length = [8.39, 11.67, 23.31][kind];
  const data = new Float32Array(Math.round(rate * length));
  if (kind === 1) {
    // Impacts on the rail, a second class of softer glass ticks, and runoff.
    for (let time = 0; time < length; time += 0.002 + rand() ** 2 * 0.026) {
      const pos = Math.round(time * rate),
        soft = rand() < 0.74;
      const hz = soft ? 420 + rand() * 1100 : 1250 + rand() * 2460;
      const weight = (0.065 + rand() ** 3 * 0.32) * (soft ? 0.83 : 1);
      const life = 0.0045 + rand() * 0.014;
      let phase = 0;
      for (let j = 0; j < 5 * life * rate; j++) {
        const t = j / rate;
        phase += ((tau * hz) / rate) * (1 + 0.21 * Math.min(1, t / life));
        const x = weight * Math.min(1, t * 1150) * Math.exp(-t / life);
        data[(pos + j) % data.length] +=
          x * (0.64 * Math.sin(phase) + 0.38 * Math.sin(phase * 1.51) + 0.84 * (rand() - 0.5));
      }
    }
  } else {
    let fast = 0,
      slow = 0,
      rumble = 0,
      deep = 0;
    for (let i = 0; i < data.length; i++) {
      const noise = rand() * 2 - 1;
      fast += 0.73 * (noise - fast);
      slow += 0.16 * (fast - slow);
      rumble += 0.033 * (slow - rumble);
      deep += 0.009 * (rumble - deep);
      const p = i / data.length;
      if (kind === 0) {
        const swell = 0.91 + 0.08 * Math.sin(tau * p * 2) + 0.045 * Math.sin(tau * p * 5 + channel);
        data[i] = swell * (0.255 * fast + 0.37 * slow + 0.24 * rumble - 0.865 * deep);
      } else {
        const t = i / rate;
        const echo = (at, width) => Math.exp(-(((t - at) / width) ** 2));
        const thunder =
          0.09 +
          echo(4.75, 0.63) +
          0.75 * echo(5.64, 0.9) +
          0.55 * echo(7.12, 1.45) +
          0.85 * echo(17.3, 0.95) +
          0.53 * echo(18.75, 1.41);
        data[i] = thunder * 1.9 * (rumble - deep);
      }
    }
    // Equal-power overlap where the filtered noise wraps.
    const overlap = Math.round(rate * 0.078),
      end = data.length - overlap;
    for (let i = 0; i < overlap; i++) {
      const k = ((i + 0.5) / overlap) * Math.PI * 0.5;
      data[i] = data[end + i] * Math.cos(k) + data[i] * Math.sin(k);
    }
    return data.subarray(0, end);
  }
  return data;
}

export function rainPlayer(ctx) {
  const output = ctx.createGain(),
    filter = ctx.createBiquadFilter(),
    pan = ctx.createStereoPanner();
  const meter = ctx.createAnalyser();
  meter.fftSize = 512;
  const values = new Float32Array(meter.fftSize);
  filter.type = "lowpass";
  filter.Q.value = -3;
  output.gain.value = 0;
  filter.connect(pan);
  pan.connect(output);
  output.connect(meter);
  meter.connect(ctx.destination);
  const parts = [0, 1, 2].map((kind) => {
    const source = ctx.createBufferSource(),
      gain = ctx.createGain();
    const samples = rainLayer(kind, 0);
    const sound = ctx.createBuffer(2, samples.length, rate);
    sound.copyToChannel(samples, 0);
    sound.copyToChannel(rainLayer(kind, 1), 1);
    gain.gain.value = kind === 0 ? 1 : 0;
    source.buffer = sound;
    source.loop = true;
    source.connect(gain);
    gain.connect(kind === 2 ? output : filter);
    return { source, gain };
  });
  for (const p of parts) p.source.start();
  const move = (param, target, tau) => param.setTargetAtTime(target, ctx.currentTime, tau);
  let done = false;
  return {
    mix(m, level) {
      move(output.gain, level * m.volume, m.volume > 0 ? 0.31 : 0.19);
      move(filter.frequency, m.cutoff, 0.16);
      move(pan.pan, m.pan * 0.72, 0.12);
      move(parts[1].gain.gain, m.drops * 0.93, 0.17);
      move(parts[2].gain.gain, m.thunder, 0.62);
    },
    quiet() {
      move(output.gain, 0, 0.045);
    },
    level() {
      meter.getFloatTimeDomainData(values);
      let sum = 0;
      for (const v of values) sum += v * v;
      return Math.sqrt(sum / values.length);
    },
    stop() {
      if (done) return;
      done = true;
      for (const { source, gain } of parts) {
        source.stop();
        source.disconnect();
        gain.disconnect();
      }
      for (const node of [filter, pan, output, meter]) node.disconnect();
    },
  };
}
