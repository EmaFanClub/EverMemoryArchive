/**
 * Single-user, opt-in OSC adapter. No networking until the caller binds a
 * loopback socket. Does not log avatar IDs, read files, or send player input.
 */
import dgram from "node:dgram";
import { performance } from "node:perf_hooks";
import { createPartnerMotion } from "../../../packages/ema-action-motion/dist/index.js";

const PREFIX = "/avatar/parameters/EMA/";
const loop = "127.0.0.1";
const sensors = ["NearL", "NearR", "HandL", "HandR"];
function padded(s) {
  const b = Buffer.from(s, "utf8");
  return Buffer.concat([b, Buffer.alloc(4 - (b.length % 4))]);
}
export function osc(name, value) {
  const type = typeof value === "boolean" ? (value ? "T" : "F") : name === "Beat" ? "i" : "f";
  const n = Buffer.alloc(/[if]/.test(type) ? 4 : 0);
  if (type === "f") n.writeFloatBE(value);
  if (type === "i") n.writeInt32BE(value);
  return Buffer.concat([padded(PREFIX + name), padded("," + type), n]);
}
export function* decode(buf, depth = 0) {
  if (depth > 4 || buf.length > 65507 || buf.length < 8) return;
  if (buf.toString("ascii", 0, 8) === "#bundle\0") {
    for (let i = 16; i + 4 <= buf.length;) {
      const n = buf.readUInt32BE(i);
      i += 4;
      if (!n || n % 4 || i + n > buf.length) return;
      yield* decode(buf.subarray(i, i + n), depth + 1);
      i += n;
    }
    return;
  }
  let i = 0;
  const read = () => {
    const end = buf.indexOf(0, i);
    if (end < 0 || end - i > 128) return "";
    const s = buf.toString("utf8", i, end);
    i = (end + 4) & ~3;
    return s;
  };
  const addr = read();
  if (addr === "/avatar/change") {
    yield ["change", 0];
    return;
  }
  if (!addr.startsWith(PREFIX)) return;
  const key = addr.slice(PREFIX.length),
    tag = read();
  if (tag === ",T" || tag === ",F") yield [key, Number(tag === ",T")];
  else if ((tag === ",i" || tag === ",f") && i + 4 <= buf.length) {
    const v = tag === ",i" ? buf.readInt32BE(i) : buf.readFloatBE(i);
    if (Number.isFinite(v)) yield [key, v];
  }
}

// The only writable channels are owned by the companion's two custom layers.
// Heartbeats alternate while moving. If OSC disappears the Animator itself
// restores normal tracking and will require a fresh idle signal before re-entry.
export function session(send, report = () => {}) {
  let armed = false,
    sample,
    manualUntil = 0,
    manual = 0,
    phase = "",
    active = false;
  let lastBeat = -Infinity,
    beat = 1;
  const tracks = new Map();
  function pose(b, x, y, r) {
    for (const [k, v] of [
      ["LookX", x],
      ["LookY", y],
      ["Reach", r],
      ["Beat", b],
    ])
      send(osc(k, v));
  }
  function reset(silent = false) {
    if (armed && !silent) pose(0, 0, 0, 0);
    armed = active = false;
    tracks.clear();
    manualUntil = manual = 0;
    phase = "";
    lastBeat = -Infinity;
    beat = 1;
  }
  function receive(packet, now) {
    for (const [k, v] of decode(packet)) {
      if (k === "change") {
        reset(true);
        report("切换 Avatar，等待重新开启 EMA。");
        continue;
      }
      if (k === "Active") {
        if (v === 1 && !armed) {
          reset(true);
          sample = createPartnerMotion();
          armed = true;
          pose(0, 0, 0, 0);
          report("EMA 已开启 · 1 注视 / 2 单手 / 3 双手 / 0 收回 / Q 退出");
        } else if (v === 0 && armed) {
          reset();
          report("EMA 已关闭");
        }
      } else if (armed && sensors.includes(k)) tracks.set(k, [v, now]);
    }
  }
  function preview(key, now) {
    if (!armed) {
      report("先在 Snow 的表情菜单开启 EMA。");
      return false;
    }
    tracks.clear();
    manual = Number(key);
    manualUntil = now + (manual === 0 ? 500 : 1800);
    return true;
  }
  function tick(now) {
    if (!armed) return;
    const get = (k) => {
      const v = tracks.get(k);
      return v && now - v[1] <= 1200 ? Math.min(1, Math.max(0, v[0])) : 0;
    };
    let [a, b, left, right] = sensors.map(get);
    if (now < manualUntil) {
      a = manual ? 0.34 : 0;
      b = manual ? 0.65 : 0;
      left = manual >= 2 ? 0.86 : 0;
      right = manual === 3 ? 0.86 : 0;
    }
    const f = sample(now, { near: Math.max(a, b), bearing: (b - a) * 1.7, left, right });
    if (f.phase !== phase) {
      phase = f.phase;
      report(phase);
    }
    if (f.reach || f.lookX || f.lookY) {
      if (now - lastBeat >= 350) {
        beat = 3 - beat;
        lastBeat = now;
      }
      pose(beat, f.lookX, f.lookY, f.reach);
      active = true;
    } else if (active) {
      pose(0, 0, 0, 0);
      active = false;
    }
    return f;
  }
  return { receive, tick, preview, stop: () => reset() };
}

export function openBridge({
  listenPort = 9001,
  sendPort = 9000,
  report = console.log,
  clock = () => performance.now(),
  auto = true,
} = {}) {
  const socket = dgram.createSocket("udp4");
  const state = session((b) => socket.send(b, sendPort, loop), report);
  let timer,
    stopped = false;
  socket.on("message", (bytes, info) => {
    if (!stopped && info.address === loop) state.receive(bytes, clock());
  });
  const ready = new Promise((ok, fail) => {
    socket.once("error", fail);
    socket.bind(listenPort, loop, () => {
      socket.off("error", fail);
      socket.on("error", (err) => report("OSC: " + err.code));
      if (auto) timer = setInterval(() => state.tick(clock()), 1000 / 30);
      ok(socket.address().port);
    });
  });
  const close = () =>
    new Promise((resolve) => {
      if (stopped) {
        resolve();
        return;
      }
      stopped = true;
      clearInterval(timer);
      state.stop();
      setTimeout(() => socket.close(resolve), 50);
    });
  return { ready, close, tick: state.tick, preview: (n) => state.preview(n, clock()) };
}
