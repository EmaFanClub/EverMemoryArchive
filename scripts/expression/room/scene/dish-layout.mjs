import { sofaClaimed } from "./sofa-layout.mjs";

// Coordinates in simulation space (positive z). Renderer converts z exactly once.
export const trayStops = [[2.157, 1.505], [2.157, 2.618]];

// A plate belongs to a person, not to a cushion. Resolve both sides from a
// single reservation. Lock the assignment through pickup, receipts and return.
export function diningSide(s) {
  if (s.itemTrip?.diningSide != null) return s.itemTrip.diningSide;
  const [me, her] = s.places?.roles ?? [];
  if (sofaClaimed(me)) return me.slot ?? 0;
  if (sofaClaimed(her)) return 1 - (her.slot ?? 1);
  return s.house?.diningSide ?? 0;
}
export const dishDock = (side, owner) => owner === 0 ? side : 1 - side;
export const dishMark = (side, owner) => dishDock(side, owner) ? "DishAisle" : "DishWindow";
export function atTray(actor, role, dock) {
  const [x, z] = trayStops[dock];
  return role?.seat === "sofa" && role.down > .93 && role.slot === dock &&
    Math.hypot(actor.x - x, actor.z - z) < .36;
}

// Shared contact times in room seconds.
export const washTimes = {
  pick: 0.53,
  dock: 1.55,
  scrub: 4.42,
  start: 0.53,
  stop: 2.34,
  drain: 3.1,
  place: 1.24,
  wipe: 2.51,
};
