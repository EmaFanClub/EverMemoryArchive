import { placeOf } from "./activity-model.mjs";
import { supports } from "./activity-adapters.mjs";
import { startWater, cancelWater, objectLabel } from "./objects.mjs";
import { initPlaces, runLeg } from "./places.mjs";
import { seatRoute } from "./movement.mjs";
import { loc } from "./coordinates.mjs";

// An opt-in interruption is independent of the task underneath. Only a
// completion carrying the exact ticket may resume the interrupted activity.
export const interludes = {
  water: {
    begin: startWater,
    cancel: cancelWater,
    label: objectLabel,
    state(s, ticket) {
      if (s.objects.job?.serial === ticket) return "running";
      return s.objects.waterDone === ticket ? "complete" : "stopped";
    },
  },
};

// A standing position is a transient anchor. Route back through the normal
// collision graph; never snap onto a spot another person has since occupied.
export function returnToPoint(s, j, point) {
  if (!s.places) initPlaces(s);
  const path = seatRoute(
    loc(j ? s.a : s.p),
    point,
    loc(j ? s.p : s.a),
    j === 1 && s.places.roles[0].seat === "desk",
  );
  if (!path) return false;
  s.places.focus = j;
  runLeg(s.places, j, "clear", "", path);
  return true;
}

export function available(s, j, onDay = false) {
  return !(
    s.activities?.flow ||
    (s.daily && !onDay) ||
    s.reading ||
    s.hug ||
    s.nearPair ||
    s.wantHug ||
    s.wantBook ||
    s.library?.job ||
    s.objects?.job ||
    s.objects?.owner >= 0 ||
    s.sofa?.pillow ||
    s.pat ||
    s.placeQueue?.length ||
    s.places?.after ||
    s.places?.active >= 0 ||
    s.places?.roles.some((r) => r.want !== r.seat) ||
    placeOf(s, j) === "moving" ||
    !["talk", "game"].includes(s.mode)
  );
}
export function stopRoute(s, f) {
  if (f.phase === "interlude") {
    interludes[f.interlude].cancel(s, f.serial);
    return;
  }
  if (s.placeQueue) s.placeQueue = s.placeQueue.filter((x) => x !== f.route);
  const r = s.places?.roles[f.actor];
  if (!r) return;
  if (r.phase === "walk" || r.phase === "clear") r.reroute = true;
  r.want = r.phase === "in" ? r.site : r.phase === "out" ? "" : r.seat;
}
export function transitionLabel(f) {
  if (!f) return "";
  const site = supports[f.site]?.label;
  return (
    {
      parking: "拿去" + site,
      lowering: "轻轻放下",
      fetching: "去" + site + "取回",
      lifting: "拿起来",
      returning: "回到刚才的位置",
    }[f.phase] ?? ""
  );
}
