import { ease } from "./math.mjs";

export function arrivalPose(a, j) {
  return a?.arrival && a.arrival[j] > a.k ? { ...a, k: a.arrival[j] } : a;
}

// Compose room props from both people. The camera is not the owner of
// the shower, the wardrobe, or either half of the duvet.
export function nightStage(s) {
  const roles = s.night?.slots ?? [arrivalPose(s.daily, 0), s.daily?.solo ? null : arrivalPose(s.daily, 1)];
  const cover = roles.map((r) => (r?.id === "sleep" ? ease(0.57, 0.98, r.k) : 0));
  const bath = roles.map((r) => (r?.id === "wash" && r.k > 0 ? r : null));
  const shower = bath.reduce((v, r) => (r && (!v || r.k > v.k) ? r : v), null);
  const wet = bath.map((r) => !!r?.wash?.water);
  const focus = s.night?.focus ?? 0;
  const a = s.night ? (roles[focus] ?? roles[1 - focus]) : s.daily;
  return { roles, a, cover, pull: Math.max(...cover), bath, shower, wet };
}
