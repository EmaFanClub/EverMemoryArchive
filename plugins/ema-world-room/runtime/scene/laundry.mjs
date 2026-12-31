import { actors } from "./activity-model.mjs";
import { PLACE_ACTIONS, placesAction } from "./places.mjs";
import { service, blocked, route, next, arrived, cancelTrip } from "./service.mjs";
import { laundry, saveLinen, linen, timing, dry, nameOf, laundryMarks } from "./laundry-model.mjs";

const message = (s, text) => {
  s.laundryNote = { text, until: s.now + 5 };
  return true;
};
const toLine = (s, v) => route(s, v, "carry", "Line" + v.id);
const toHome = (s, v) => route(s, v, "back", linen(v.id).mark);
function idle(s, v, place) {
  const site = place === "line" ? "Line" : v.id === "kitchen" ? "Kitchen" : "Bath";
  const [x, z] = laundryMarks["Clear" + site].p[0],
    mate = v.maker ? s.p : s.a;
  route(s, v, "away", (Math.hypot(mate.x - x, mate.z - z) < 0.48 ? "Rest" : "Clear") + site);
}
const walking = new Set(["walk", "sink", "carry", "back", "away"]);
function transfer(s, v, at) {
  s.laundry.items[v.id].at = at;
  v.held = at === "hand";
  if (!v.held) v.origin = at;
  saveLinen(s);
}
function end(s, v, error) {
  const l = s.laundry,
    a = l.items[v.id];
  const text =
    error ||
    (v.cancelled
      ? "已停下，物品已放稳"
      : a.at === "line"
        ? "已夹好，可以去做别的了"
        : v.action === "use"
          ? linen(v.id).use + "完成，已放回"
          : "已收好，放回原处");
  l.last = {
    id: v.id,
    actor: v.maker,
    action: v.action,
    cancelled: v.cancelled,
    at: a.at,
    message: text,
  };
  l.job = null;
  saveLinen(s);
  message(s, nameOf(v.maker) + " · " + linen(v.id).name + " · " + text);
}
function recover(s, v) {
  if (v.origin === "line") toLine(s, v);
  else toHome(s, v);
}
function stop(s, v, reason) {
  if (v.phase === "away" && reason) {
    cancelTrip(s, v);
    return end(s, v);
  }
  v.cancelled = true;
  v.tap = false;
  saveLinen(s);
  if (!walking.has(v.phase)) return;
  cancelTrip(s, v);
  if (!v.held) return end(s, v, reason);
  if (reason) {
    next(v, "held");
    return;
  }
  recover(s, v);
}
export function laundryIntent(s, cmd) {
  const job = s.laundry?.job;
  if (cmd === "laundry:air") {
    const l = laundry(s);
    l.air = !l.air;
    saveLinen(s);
    return true;
  }
  if (job) {
    const v = job,
      other = 1 - v.maker;
    if (["release", "laundry:stop", "prop:cancel"].includes(cmd)) {
      if (!v.cancelled) stop(s, v);
      return true;
    }
    if (cmd === "laundry:retry" && v.phase === "held") {
      recover(s, v);
      return true;
    }
    if (cmd.startsWith("laundry:")) return message(s, "先把手里的这件放好");
    if (v.phase === "held" && PLACE_ACTIONS[cmd]?.[0] === other && !s.night?.slots?.[other])
      return placesAction(s, cmd);
    if (
      [
        "activity:task:" + other + ":read",
        "activity:task:" + other + ":idle",
        "activity:next:" + other,
        "activity:prev:" + other,
      ].includes(cmd)
    )
      return false;
    return true;
  }
  if (!cmd.startsWith("laundry:")) return false;
  const [, action, n, id, extra] = cmd.split(":");
  const p = linen(id);
  if (
    extra != null ||
    !["use", "wash", "hang", "collect"].includes(action) ||
    !p ||
    !["0", "1"].includes(n)
  )
    return true;
  const j = Number(n),
    l = laundry(s),
    a = l.items[id];
  if (action === "collect") {
    if (a.at !== "line") return message(s, "这件没有晾在阳台");
    if (a.wet > 0) return message(s, "还没干透，再晾一会儿");
  } else if (a.at !== "home") return message(s, "这件已经在晾了");
  if (action === "use") {
    if (!p.use) return message(s, "这件衣物只用于洗晒");
    if (id === "mat" && !l.floor) return message(s, "地面已经干了");
    if (a.dirty && id !== "mat") return message(s, "先把这件洗干净");
    if (a.wet > (id === "mat" ? 0.86 : 0.4)) return message(s, "这件还很湿，先晾一晾");
  }
  if (service(s) || s.itemTrip || s.house?.joint || s.house?.pair || s.house?.affection ||
      blocked(s, j) || actors(s)[j].book || actors(s)[j].task === "nap")
    return message(s, "等走稳、腾出手再做家务");
  const v = (l.job = {
    id,
    maker: j,
    action,
    origin: a.at,
    t: 0,
    held: false,
    tap: false,
    cancelled: false,
    phase: "",
  });
  const r = actors(s)[j];
  r.task = "idle";
  r.playOnArrival = false;
  if (s.night) s.night.freeView = true;
  route(s, v, "walk", a.at === "line" ? "Line" + id : p.mark);
  return true;
}
// A shower wets the bathroom exit, not a mat half a room away. The original
// mat absorbs only up to its available capacity; wetness is never cloned.
function absorb(l, limit = 1) {
  const a = l.items.mat,
    used = Math.min(limit, l.floor, 1 - a.wet);
  l.floor -= used;
  a.wet += used;
  if (used > 0) a.dirty = true;
}
function updateAir(s, dt) {
  const washing = s.night?.slots.some((a) => a?.id === "wash" && a.phase === "doing");
  if (!s.laundry && !washing && typeof window === "undefined") return;
  const l = laundry(s);
  const activeDry = l.floor > 0 || Object.values(l.items).some(a => a.wet > 0);
  const becameDry = dry(
    l,
    dt * (s.rehearsal?.id === "laundry" && s.rehearsal.status === "running" ? 8 : 1),
    s.climate,
    s.realWorld?.data,
  );
  if (washing && !l.shower) {
    l.floor = Math.min(1, l.floor + 0.72);
    if (l.items.mat.at === "home") absorb(l, 0.46);
    saveLinen(s);
  }
  if (!s.rehearsal && activeDry) {
    // Preserve accelerated room time as well as wall time across reloads.
    l.elapsed = (l.elapsed || 0) + dt;
    if (becameDry || l.elapsed > 5) {
      saveLinen(s);
      l.elapsed = 0;
    }
  }
  l.shower = !!washing;
}
export function tickLaundry(s, dt) {
  updateAir(s, dt);
  const l = s.laundry,
    v = l?.job;
  if (!v) return;
  const { id, phase } = v,
    p = linen(id),
    a = l.items[id],
    kitchen = id === "kitchen";
  const t = (v.t += dt);
  if (phase === "held") {
    if (t > 3 && !(s.places?.active >= 0) && !s.places?.roles.some((r) => r.want !== r.seat))
      recover(s, v);
    return;
  }
  if (walking.has(phase)) {
    const line = phase === "carry" || (phase === "walk" && v.origin === "line");
    const aim = line ? Math.PI / 2 : phase === "sink" ? (kitchen ? Math.PI : -Math.PI / 2) : p.yaw;
    if (!arrived(s, v, dt, (_, msg) => stop(s, v, msg), aim)) return;
    if (phase === "away") return end(s, v);
    next(v, line ? "lower" : phase === "walk" ? "lift" : phase === "sink" ? "scrub" : "put");
    return;
  }
  if (phase === "scrub") {
    v.tap = !v.cancelled && t >= 0.86 && t < 5.83;
    if (v.tap && a.wet < 0.99) {
      a.wet = 1;
      saveLinen(s);
    }
  }
  if (t < timing[phase]) return;
  v.tap = false;
  switch (phase) {
    case "lift":
      transfer(s, v, "hand");
      if (v.cancelled) return next(v, "put");
      if (v.action === "use") return next(v, "work");
      if (v.action === "wash") return route(s, v, "sink", kitchen ? "TubKitchen" : "TubBath");
      return toLine(s, v);
    case "work":
      if (!v.cancelled) {
        if (id === "mat") absorb(l);
        else {
          a.wet = id === "towel" ? 0.51 : 0.68;
          a.dirty = true;
        }
        a.usedBy = v.maker;
        saveLinen(s);
      }
      return next(v, "put");
    case "scrub":
      if (!v.cancelled) {
        a.dirty = false;
        a.washedBy = v.maker;
        saveLinen(s);
      }
      return next(v, "wring");
    case "wring":
      a.wet = Math.min(a.wet, 0.84);
      saveLinen(s);
      return v.cancelled ? toHome(s, v) : toLine(s, v);
    case "lower":
      if (v.cancelled && v.origin !== "line") return next(v, "raise");
      if (v.cancelled && !v.held) return next(v, "raise");
      return next(v, v.held ? "clip" : "unclip");
    case "clip":
      if (v.origin !== "line") {
        a.hungBy = v.maker;
        a.returnedBy = null;
      }
      transfer(s, v, "line");
      return next(v, "raise");
    case "unclip":
      transfer(s, v, "hand");
      return next(v, v.cancelled ? "clip" : "fold");
    case "fold":
      return next(v, v.cancelled ? "clip" : "raise");
    case "raise":
      if (!v.held) return idle(s, v, "line");
      if (v.cancelled && v.origin === "line") return next(v, "lower");
      return toHome(s, v);
    case "put":
      if (v.action === "collect") a.returnedBy = v.maker;
      transfer(s, v, "home");
      if (id === "mat") absorb(l, 0.46);
      saveLinen(s);
      return idle(s, v, "home");
  }
}
