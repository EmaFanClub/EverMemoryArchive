import { PLACE_ACTIONS, placesAction } from "./places.mjs";
import { actors } from "./activity-model.mjs";
import { garden, agePlants, saveGarden, moist, clean, actorName } from "./plant-state.mjs";
import { potFor, capacity, cycle, spans } from "./plant-layout.mjs";
import { blocked, service, arrived, route, cancelTrip, next } from "./service.mjs";

function note(s, text) {
  s.plantNote = { text, until: s.now + 4.6 };
  return true;
}
function end(s, v, reason) {
  const g = s.plants,
    p = potFor(v.id);
  const message =
    reason ||
    (v.cancelled
      ? "已收好，照料进度保留"
      : v.ml > 0
        ? "浇了 " + Math.round(v.ml) + " ml，壶已归位"
        : v.action === "check"
          ? moist(g.pots[v.id])
            ? "盆土还润"
            : "盆土有点干"
          : v.action === "wipe"
            ? v.wiped
              ? "叶片已擦净"
              : "叶片很干净，先不用擦"
            : "盆土还润，先不浇水");
  g.last = {
    id: v.id,
    actor: v.maker,
    action: v.action,
    ml: Math.round(v.ml),
    wiped: v.wiped,
    cancelled: v.cancelled,
    message,
  };
  g.job = null;
  saveGarden(s);
  note(s, actorName(v.maker) + " · " + p.where + " · " + message);
}
const walking = new Set(["walk", "fetch", "tap", "carry", "return", "away"]);
function stop(s, v, reason) {
  v.tap = v.pouring = false;
  v.cancelled = true;
  saveGarden(s);
  if (!walking.has(v.phase)) return;
  cancelTrip(s, v);
  if (!v.held) return end(s, v, reason);
  // Don't delete a carried tool when its aisle is blocked. Clear the failed
  // route and let the resident move out of the way before trying again.
  if (v.phase === "return") next(v, "held");
  else route(s, v, "return", "CanStand");
}
function begin(s, action, j, p) {
  if (service(s) || blocked(s, j) || actors(s)[j].book || actors(s)[j].task === "nap")
    return note(s, "先放好手里的东西，等走稳再照料");
  const g = garden(s);
  const v = (g.job = {
    maker: j,
    id: p.id,
    action,
    phase: "",
    t: 0,
    ml: 0,
    tap: false,
    pouring: false,
    held: false,
    wiped: false,
    cancelled: false,
  });
  const r = actors(s)[j];
  r.task = "idle";
  r.playOnArrival = false;
  if (s.night) s.night.freeView = true;
  route(s, v, "walk", p.mark);
  return true;
}
export function plantIntent(s, cmd) {
  const v = s.plants?.job;
  if (v) {
    if (cmd === "plant:stop" || cmd === "release" || cmd === "prop:cancel") {
      if (!v.cancelled) stop(s, v);
      return true;
    }
    if (cmd === "plant:return" && v.phase === "held") {
      route(s, v, "return", "CanStand");
      return true;
    }
    if (cmd.startsWith("plant:")) return note(s, "先等这次照料结束");
    const other = 1 - v.maker;
    // If the other person is blocking the can, let them vacate the aisle.
    // Don't turn a request to move them into a two-person command.
    if (v.phase === "held" && PLACE_ACTIONS[cmd]?.[0] === other && !s.night?.slots?.[other])
      return placesAction(s, cmd);
    if (
      cmd.startsWith("activity:task:" + other + ":read") ||
      cmd === "activity:next:" + other ||
      cmd === "activity:prev:" + other ||
      cmd === "activity:task:" + other + ":idle"
    )
      return false;
    return true;
  }
  if (!cmd.startsWith("plant:")) return false;
  const [, action, n, id, extra] = cmd.split(":");
  const p = potFor(id);
  if (
    extra != null ||
    !p ||
    !["0", "1"].includes(n) ||
    !["care", "check", "water", "wipe"].includes(action)
  )
    return true;
  return begin(s, action, Number(n), p);
}
const proceed = (s, v, p, item) => {
  if ((v.action === "care" || v.action === "water") && !moist(item)) {
    v.need = Math.ceil((1 - item.wet) * p.dose);
    route(s, v, "fetch", "CanStand");
  } else route(s, v, "away", p.mark + "Out");
};
const phases = { walk: "test", fetch: "lift", tap: "fill", carry: "pour", return: "park" };
// Numeric changes are made only under the visible jet. A partial pour is
// retained even when the user cancels or a route can no longer be followed.
export function tickPlants(s, dt) {
  // Hydrate the mesh even before the first visit to the object panel.
  if (!s.plants && typeof window !== "undefined") garden(s);
  agePlants(s, dt);
  const g = s.plants,
    v = g?.job;
  if (!v) return;
  const p = potFor(v.id),
    item = g.pots[v.id],
    phase = v.phase;
  v.t += dt;
  if (phase === "held") {
    if (v.t > 2.5 && !(s.places?.active >= 0) && !s.places?.roles.some((r) => r.want !== r.seat))
      route(s, v, "return", "CanStand");
    return;
  }
  if (walking.has(phase)) {
    const aim = phase === "tap" ? Math.PI : phase === "fetch" || phase === "return" ? 0 : p.aim;
    if (!arrived(s, v, dt, (_, msg) => stop(s, v, msg), aim)) return;
    if (phase === "away") return end(s, v);
    next(v, phases[phase]);
    return;
  }
  const t = v.t;
  if (!v.cancelled) {
    if (phase === "test" && t >= 1.61 && !v.checked) {
      item.checkedBy = v.maker;
      v.checked = true;
      saveGarden(s);
    }
    if (phase === "wipe" && t >= 3.28 && !v.wiped) {
      item.dust = 0;
      item.wipedBy = v.maker;
      v.wiped = true;
      saveGarden(s);
    }
    if (phase === "fill") {
      v.tap = t >= cycle.tapOn && t < cycle.tapOff;
      if (v.tap) g.ml = Math.min(capacity, g.ml + (dt * capacity) / 2.04);
    }
    if (phase === "pour") {
      const on = t >= cycle.spoutOn && t < cycle.spoutOff;
      const amount = on ? Math.max(0, Math.min(g.ml, v.need - v.ml, (dt * v.need) / 1.76)) : 0;
      v.pouring = amount > 0;
      if (v.pouring) {
        g.ml -= amount;
        v.ml += amount;
        item.wet = Math.min(1, item.wet + amount / p.dose);
        item.wateredBy = v.maker;
        if (!v.savedAt || s.now - v.savedAt > 0.45 || v.ml >= v.need) {
          v.savedAt = s.now;
          saveGarden(s);
        }
      }
    }
  }
  if (t < spans[phase]) return;
  v.tap = v.pouring = false;
  if (phase === "lift") v.held = true;
  if (phase === "park") v.held = false;
  saveGarden(s);
  if (phase === "park") return route(s, v, "away", "CanAway");
  if (v.cancelled) return v.held ? route(s, v, "return", "CanStand") : end(s, v);
  switch (phase) {
    case "test":
      if ((v.action === "care" || v.action === "wipe") && !clean(item)) return next(v, "wipe");
      return proceed(s, v, p, item);
    case "wipe":
      return proceed(s, v, p, item);
    case "lift":
      return g.ml < v.need ? route(s, v, "tap", "PlantTap") : route(s, v, "carry", p.mark);
    case "fill":
      return route(s, v, "carry", p.mark);
    case "pour":
      return route(s, v, "return", "CanStand");
  }
}
