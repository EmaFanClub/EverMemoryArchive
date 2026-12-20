export const stand = { x: 3.66, y: 0.47, z: 4.013 };
export const lamps = [
  [4, 1.083, -4.216],
  [5.4, 1.083, -4.216],
];
export const capacity = 4;

// Snow can reach a low cabinet-mounted water dispenser without getting on the counter.
export const tap = { x: 3.256, y: 0.744, z: 6.016 };
export const cupUnderTap = { x: tap.x, y: 0.58, z: tap.z };
export const flowStart = 0.68,
  flowEnd = 2.12;
export const levelAt = (b) => {
  const j = b.job;
  if (j?.phase !== "pour") return b.sips;
  const k = Math.min(1, Math.max(0, (j.t - flowStart) / (flowEnd - flowStart)));
  return j.start + (capacity - j.start) * k;
};
