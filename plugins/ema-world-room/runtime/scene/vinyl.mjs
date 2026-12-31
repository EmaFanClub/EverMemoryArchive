import { stereo } from "./stereo.mjs";
import { releases } from "./score.mjs";

const key = "hd0.vinyl.v1";
const pressing = "window-piano-1";
const clamp = (x, l = 0, h = 1) => Math.max(l, Math.min(h, x));
const slide = (x, to, dt) => x + clamp(to - x, -dt, dt);
const cueId = (v) => 2 * v.selected + v.side;
export function recordState(s) {
  if (s.vinyl) {
    const v = s.vinyl;
    // A hot update also carries the old runtime state, not just localStorage.
    if (v.pressing !== pressing) {
      if (v.selected === 0) Object.assign(v, { seconds: 0, request: false, phase: "idle" });
      v.pressing = pressing;
    }
    return v;
  }
  let last;
  try {
    last = JSON.parse(globalThis.localStorage?.getItem(key) ?? "null");
  } catch {}
  const i = last?.selected;
  const selected = Number.isInteger(i) && releases[i] ? i : 0;
  const where = ["shelf", "sleeve", "deck"].includes(last?.where) ? last.where : "shelf";
  const seconds =
    (selected === 1 || (selected === 0 && last?.pressing === pressing)) &&
    where === "deck" &&
    Number.isFinite(last?.seconds)
      ? Math.max(0, last.seconds)
      : 0;
  return (s.vinyl = {
    pressing,
    selected,
    side: last?.side === 1 ? 1 : 0,
    where,
    phase: seconds ? "paused" : "idle",
    seconds,
    power: last?.power !== false,
    volume: Number.isFinite(last?.volume) ? clamp(last.volume) : 0.32,
    open: false,
    door: 0,
    lid: last?.lid === true ? 1 : 0,
    raised: last?.lid === true,
    arm: 0,
    spin: 0,
    move: null,
    request: false,
    notice: "",
    until: 0,
  });
}
export function rememberDisc(v) {
  try {
    const { selected, side, where, seconds, power, volume, raised } = v;
    globalThis.localStorage?.setItem(
      key,
      JSON.stringify({
        pressing: selected === 0 ? pressing : undefined,
        selected,
        side,
        where,
        power,
        volume,
        lid: raised,
        seconds: selected < 2 && where === "deck" ? seconds : 0,
      }),
    );
  } catch {}
}
function say(s, info) {
  const v = recordState(s);
  v.notice = info;
  v.until = s.now + 3.2;
}
function stop(v, a, phase = "idle") {
  a.reset();
  v.request = false;
  v.phase = phase;
  v.seconds = 0;
  v.notice = "";
  v.until = 0;
  rememberDisc(v);
}
function pause(v, a) {
  if (v.phase === "playing") v.seconds = a.pause();
  else a.pause();
  v.phase = v.where === "deck" ? "paused" : "idle";
  v.request = false;
  v.until = 0;
  rememberDisc(v);
}
function startMove(v, kind) {
  v.move = { kind, progress: 0 };
}
// A quick listen chains only the mechanical steps selected by the user. No
// action is ever chosen from clock time, proximity or a previous visit.
function followRequest(v) {
  if (v.move || !v.request) return;
  if (v.where === "shelf") startMove(v, "take");
  else if (v.where === "sleeve") {
    v.raised = true;
    if (v.lid >= 1) startMove(v, "place");
  }
}
// All control surfaces operate the same needle/audio clock. UI code
// unlocks the audio context synchronously on a real user gesture.
export function primaryAction(v) {
  return ["pause", "play", "listen"].find((key) => v.controls.includes(key));
}
export function vinylSnapshot(s, a = stereo) {
  const v = recordState(s),
    id = cueId(v);
  const playing = v.phase === "playing",
    waiting = v.request,
    track = a.title(id);
  const settled = !v.move && !waiting && !playing && v.arm === 0 && v.spin === 0;
  const controls = ["volume", "power", "cabinet", "stop"];
  if (!v.move && !waiting && !playing && v.arm === 0) controls.push("lid");
  if (playing || waiting) controls.push("pause");
  if (settled) {
    if (v.where === "shelf") controls.push("select", "take");
    if (v.where === "sleeve") controls.push("place", "return");
    if (v.where === "deck") controls.push("unload", "return");
    controls.push("flip");
    if (v.selected === 2) controls.push("bind");
    if (v.power && track) controls.push(v.where === "deck" ? "play" : "listen");
  }
  if (v.where === "deck" && !waiting && !v.move && a.duration(id)) controls.push("seek");
  return {
    id,
    controls,
    track,
    length: a.duration(id),
    notice: v.until > s.now || v.phase === "error" ? v.notice : "",
    ...view(v),
  };
}
function view(v) {
  const { selected, side, where, seconds, volume, power, phase, raised, open } = v;
  return {
    selected,
    side,
    where,
    seconds,
    volume,
    power,
    phase,
    raised,
    open,
    motion: v.move?.kind,
  };
}
function failure(v, a, reason) {
  stop(v, a, "error");
  v.notice = reason;
}
export function vinylIntent(s, cue, a = stereo) {
  if (!cue.startsWith("vinyl:")) return false;
  const v = recordState(s);
  const [, cmd, arg] = cue.split(":");
  const { controls, id, length } = vinylSnapshot(s, a);
  if (!controls.includes(cmd)) {
    if (cmd === "play" && v.where !== "deck") say(s, "先把唱片放到转盘上");
    else if (cmd === "flip") say(s, "先抬针，等转盘停稳");
    return true;
  }
  v.until = 0;
  switch (cmd) {
    case "volume":
      if (Number.isFinite(+arg)) v.volume = clamp(+arg);
      rememberDisc(v);
      break;
    case "cabinet":
      v.open = !v.open;
      break;
    case "power":
      if (v.power && (v.request || v.phase === "playing")) pause(v, a);
      v.power = !v.power;
      rememberDisc(v);
      break;
    case "lid":
      v.raised = !v.raised;
      rememberDisc(v);
      break;
    case "select":
      if (["0", "1", "2"].includes(arg) && +arg !== v.selected) {
        v.selected = +arg;
        v.side = 0;
        stop(v, a);
      }
      break;
    case "take":
      startMove(v, "take");
      break;
    case "place":
    case "unload":
    case "return":
    case "flip":
      stop(v, a);
      if (v.where === "deck" || cmd === "place") v.raised = true;
      if (v.where === "shelf" && cmd === "flip") {
        v.side = 1 - v.side;
        rememberDisc(v);
      } else startMove(v, cmd);
      break;
    case "bind":
      stop(v, a);
      break;
    case "play":
    case "listen":
      if (v.phase === "ended" || v.seconds >= length) v.seconds = 0;
      a.prepare(id);
      v.phase = "loading";
      v.request = true;
      v.wait = 0;
      followRequest(v);
      break;
    case "pause":
      pause(v, a);
      break;
    case "stop":
      stop(v, a);
      break;
    case "seek":
      if (Number.isFinite(+arg)) {
        const running = v.phase === "playing";
        if (running) pause(v, a);
        v.seconds = clamp(+arg, 0, Math.max(0, length - 0.02));
        v.phase = "paused";
        rememberDisc(v);
        if (running) {
          v.request = true;
          v.phase = "loading";
          v.wait = 0;
        }
      }
      break;
  }
  return true;
}
// A leaf has a 59.4 cm sweep. Do not swing it into an occupied space.
// If someone walks up against an open door, it yields instead of clipping legs.
function safeDoor(s, v) {
  const occupied = [s.p, s.a].some((p) => {
    if (p.x < 0.23 || p.x > 1.1) return false;
    return [1.103, 2.897].some((pivot, i) => {
      const z = (p.z - pivot) * (i ? -1 : 1),
        dx = p.x - 0.411;
      return z > -0.17 && z < 0.77 && Math.hypot(dx, z) < 0.78 && dx < Math.max(0, z) * 1.5 + 0.21;
    });
  });
  if (occupied && v.open) {
    say(s, "有人站在柜门前，先留一点空间");
    v.open = false;
  }
}
function progress(v, dt) {
  const m = v.move;
  if (!m) return;
  if ((v.where === "deck" || m.kind === "place") && v.lid < 1) return;
  const span = {
    take: 1.12,
    place: 1.22,
    unload: 1.22,
    flip: 1.15,
    return: v.where === "deck" ? 2.34 : 1.12,
  }[m.kind];
  m.progress = clamp(m.progress + dt / span);
  if (m.progress < 1) return;
  if (m.kind === "flip") v.side = 1 - v.side;
  else v.where = { take: "sleeve", place: "deck", unload: "sleeve", return: "shelf" }[m.kind];
  v.move = null;
  rememberDisc(v);
}
export function tickVinyl(s, dt, a = stereo) {
  const v = recordState(s),
    id = cueId(v);
  if (v.open || v.door > 0) safeDoor(s, v);
  v.door = slide(v.door, +v.open, dt * 1.9);
  v.lid = slide(v.lid, +v.raised, dt * (v.raised ? 1.65 : 1.27));
  progress(v, dt);
  followRequest(v);
  const state = a.snapshot();
  v.length = a.duration(id);
  if (v.request) {
    if (state.error) return failure(v, a, state.error);
    if (!v.move && v.where === "deck") {
      v.wait += dt;
      if (state.loaded === id && state.ready) {
        v.phase = "lowering";
        v.arm = slide(v.arm, 1, dt * 1.64);
        if (v.arm === 1) {
          if (!a.play(id, v.seconds)) return failure(v, a, "唱针没有落下，请再试一次");
          v.phase = "playing";
          v.request = false;
        }
      } else if (v.wait > 12 || (!state.ready && v.wait > 2))
        return failure(v, a, "播放暂未开启，请检查浏览器声音权限再点播放");
    }
  } else if (v.phase === "playing") {
    if (state.loaded !== id || state.error || (!state.playing && !state.ended)) {
      pause(v, a);
      say(s, "声音已暂停，点播放继续");
    } else {
      v.seconds = state.seconds;
      if (state.ended) {
        v.phase = "ended";
        v.seconds = 0;
        rememberDisc(v);
      }
    }
  }
  if (v.phase !== "playing" && v.phase !== "lowering") v.arm = slide(v.arm, 0, dt * 2.3);
  v.spin = slide(v.spin, +(v.phase === "playing"), dt * 3.8);
  if (v.phase === "playing" || v.request)
    a.spatial(globalThis[Symbol.for("HD0.objects.camera")], v.power ? v.volume : 0);
}
