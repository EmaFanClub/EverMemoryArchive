// All distances are metres, +Z towards the kitchen. The walk target stays
// outside the footprint. Only a reserved kitchen job may use the two steps.
export const footstool = {
  x: 4.12,
  approach: 5.614,
  rise: 0.161,
  start: 5.753,
  edge: 5.934,
  back: 6.118,
  first: 5.828,
  top: 6.008,
  half: 0.239,
  socket: 0.213,
  socketZ: 5.847,
  ledge: 0.764,
};
// The sink has a retracting pair of steps; it never blocks an idle corridor.
export const sinkX = 3.38;
export const stairTime = 1.12;
export const parkTime = 2.22;
export const stoolBlock = [
  footstool.x - footstool.half,
  footstool.start,
  footstool.x + footstool.half,
  footstool.back,
  "厨房脚凳",
  0.125,
  footstool.ledge,
];
export const newStool = () => ({ stage: "approach", u: 0, height: 0, park: 0 });
export const stageName = {
  up: "扶稳，踩上脚凳",
  rest: "把两碗饭放稳",
  down: "空手下凳",
  floor: "从碗托取饭",
};
const smooth = (a, b, x) => {
  const k = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return k * k * (3 - 2 * k);
};
// Continuous support cycle. Each lead foot is planted before the centre of
// mass rises; the rear foot stays on the lower step until that contact.
export function support(q) {
  const level = q.u >= 1 ? 1 : 0;
  const t = q.u - level;
  const push = smooth(0.436, 0.816, t);
  return { level, t, push, height: (level + push) * footstool.rise };
}
export function advanceStool(q, dt, up) {
  q.stage = up ? "up" : "down";
  q.u = Math.max(0, Math.min(2, q.u + (up ? dt : -dt) / stairTime));
  q.height = support(q).height;
  if (up && q.u === 2) q.stage = "stand";
  if (!up && q.u === 0) q.stage = "floor";
  return q.u === (up ? 2 : 0);
}
export function parkMeal(v, dt) {
  const q = v.stool;
  if (q.stage === "down") return advanceStool(q, dt, false);
  q.stage = "rest";
  q.park = Math.min(parkTime, q.park + dt);
  for (const b of v.bowls) {
    const t = q.park - b.slot * 0.09;
    if (t >= 0.48) b.at = t < 1.62 ? "maker" : "rest";
  }
  if (q.park === parkTime && v.bowls.every((b) => b.at === "rest")) q.stage = "down";
  return false;
}
