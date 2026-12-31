// Shared routing and hand reservations for a two-person kitchen service.
// Coordinates are stage marks; always go through normal collision/seat routing.
import { actors } from "./activity-model.mjs";
import { walks } from "./goals.mjs";
import { assignLeg, legReady, ownsLeg, placesAction, retireJourney } from "./places.mjs";
import { turn } from "./coordinates.mjs";
export const teaBusy = (s) => !!s.tea && s.tea.phase !== "served";
export const cleaning = (s) => {
  const c = s.meal?.cleanup;
  return c && c.phase !== "clean" ? c : null;
};
export const mealBusy = (s) => !!s.meal && (s.meal.phase !== "done" || !!cleaning(s));
export const service = (s) =>
  s.climate?.job ||
  s.laundry?.job ||
  s.plants?.job ||
  s.stoolReturn ||
  cleaning(s) ||
  (mealBusy(s) ? s.meal : teaBusy(s) ? s.tea : null);
const seat = (s, j) => s.places?.roles[j];
const seated = (s, j) => {
  const r = seat(s, j);
  return r?.seat === "sofa" && r.phase === "idle" && r.want === "sofa";
};
const readerBusy = (s, j) => {
  const b = actors(s)[j].book;
  return !!b && (!!b.newLines || b.open !== 1);
};
const prefix = (j) => (j ? "her" : "my");
const next = (v, phase) => {
  v.phase = phase;
  v.t = 0;
};
const person = (s, j) => (j ? s.a : s.p);
function blocked(s, solo = -1) {
  return !!(
    s.daily ||
    s.night?.slots?.some(
      (a, j) => a && (solo < 0 || j === solo || a.id !== "sleep" || a.phase !== "doing" || a.after),
    ) ||
    s.hug ||
    s.nearPair ||
    s.wantHug ||
    s.pat ||
    s.reading ||
    s.wantBook ||
    s.library?.job ||
    s.objects?.job ||
    s.objects?.owner >= 0 ||
    s.activities?.flow ||
    s.activities?.shared ||
    s.sofa?.pillow ||
    s.places?.after ||
    s.places?.active >= 0 ||
    s.placeQueue?.length ||
    s.sofa?.pads.some((p) => p.t < 1 || (p.who >= 0 && p.at === "lap")) ||
    s.places?.roles.some((r) => r.seat !== r.want) ||
    !["talk", "game"].includes(s.mode)
  );
}
const round = (s, v) => v === s.tea || v === s.meal;
function route(s, v, phase, to) {
  next(v, phase);
  v.destination = to;
  const cmd = prefix(v.maker) + to;
  if (round(s, v)) {
    v.makerTrip = true;
    assignLeg(s, v, cmd);
  } else placesAction(s, cmd);
}
// The guest needs a seat for the handoff, not for the maker to start work.
// An existing reader keeps the same cushion, book and page.
export function seatGuest(s, v) {
  v.seatWait = 0;
  v.guestTrip = !seated(s, v.guest);
  if (v.guestTrip) assignLeg(s, v, prefix(v.guest) + "Sofa");
  else if (s.sofa) s.sofa.requested = false;
}
export function startRound(s, v, station) {
  const maker = actors(s)[v.maker];
  maker.task = "idle";
  maker.playOnArrival = false;
  seatGuest(s, v);
  route(s, v, "kitchen", station);
}
export function settleGuest(s, v, dt, stop) {
  const j = v.guest;
  if ((v.makerTrip && !ownsLeg(s, v, v.maker)) || (v.guestTrip && !ownsLeg(s, v, j))) {
    stop(s, "行程变了");
    return false;
  }
  if (v.slot != null) {
    if (!seated(s, j) || (seat(s, j).slot ?? j) !== v.slot) stop(s, "座位变了");
    return false;
  }
  if (!seated(s, j) || s.sofa?.near > 0 || (v.guestTrip && !legReady(s, v, j))) {
    v.seatWait += dt;
    if (v.seatWait > 39) stop(s, "沙发前的过道不通");
    return false;
  }
  v.slot = seat(s, j).slot ?? j;
  for (const c of v.cups ?? v.bowls) c.owner = c.slot === v.slot ? j : v.maker;
  return true;
}
function cancelTrip(s, v) {
  if (round(s, v) && v.travelId != null) {
    v.makerTrip = v.guestTrip = false;
    return retireJourney(s, v);
  }
  if (
    s.climate?.job === v ||
    s.laundry?.job === v ||
    s.plants?.job === v ||
    ["kitchen", "bench", "carry", "seat", "sit", "collect", "toSink", "toTray"].includes(v.phase)
  ) {
    const j = v.phase === "seat" ? v.guest : v.maker,
      r = seat(s, j);
    if (r) {
      if (r.phase === "walk" || r.phase === "clear") r.reroute = true;
      r.want = r.phase === "in" ? r.site : r.phase === "out" ? "" : r.seat;
    } else if (s.placeQueue) s.placeQueue = s.placeQueue.filter((k) => !k.startsWith(prefix(j)));
  }
}
function arrived(s, v, dt, stop, heading) {
  const to = v.destination,
    r = seat(s, v.maker),
    w = person(s, v.maker);
  const assigned = round(s, v) && v.travelId != null;
  if (v.t > 40 || (!assigned && s.places?.blocked > s.now)) {
    stop(s, "过道被挡住了");
    return false;
  }
  if (!r || r.phase !== "idle" || r.seat !== r.want) return false;
  if (assigned ? !legReady(s, v, v.maker) : s.places?.active >= 0) return false;
  if (to === "Sofa") return seated(s, v.maker);
  const [x, z] = walks[to].p[v.maker];
  if (Math.hypot(w.x - x, w.z - z) > 0.037) {
    stop(s, "没走到位");
    return false;
  }
  const aim = heading ?? (["carry", "collect", "toTray"].includes(v.phase) ? Math.PI / 2 : Math.PI);
  const maxTurn = dt * (["carry", "toSink", "collect"].includes(v.phase) ? 2.65 : 4.45);
  w.yaw += Math.max(-maxTurn, Math.min(maxTurn, turn(w.yaw, aim, 1 - Math.exp(-dt * 8)) - w.yaw));
  return Math.cos(w.yaw - aim) > 0.9997;
}

export { seat, seated, readerBusy, prefix, next, person, blocked, route, cancelTrip, arrived };
