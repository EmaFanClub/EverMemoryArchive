// Cross section of an opposed grip. Coordinates are measured in the palm
// frame: inward from the wrist, height along the surface normal, in metres.
// Samples belong to the bind pose, not to any particular skeleton or engine.
export interface Pad {
  inward: number;
  height: number;
}
export interface PadSample extends Pad {
  weight: number;
}
export interface FingerPad {
  pivot: Pad;
  points: PadSample[];
}
export interface PinchFit {
  kind: "pinch" | "rim";
  offset: number;
  height: number;
  thumb: number;
  index: number;
}

function validPad(pad: FingerPad) {
  return (
    Number.isFinite(pad.pivot.inward) &&
    Number.isFinite(pad.pivot.height) &&
    pad.points.length > 0 &&
    pad.points.every(
      (p) =>
        Number.isFinite(p.inward) && Number.isFinite(p.height) && p.weight > 0 && p.weight <= 1,
    )
  );
}

/** Protrusion of a support beyond the thin object on top of it. */
export interface SupportLip {
  overhang: number;
  rise: number;
}

/** Project one rigid knuckle onto the contact plane, with skin weights. */
function extent(pad: FingerPad, angle: number, inset: number, sign: 1 | -1) {
  const c = Math.cos(angle) - 1,
    s = Math.sin(angle);
  const { inward: x, height: z } = pad.pivot;
  let result = -Infinity;
  for (const p of pad.points) {
    const u = p.inward - x,
      h = p.height - z;
    if (p.inward + p.weight * (u * c - h * s) < inset) continue;
    result = Math.max(result, sign * (p.height + p.weight * (u * s + h * c)));
  }
  return result * sign;
}

/**
 * Calibrate against both faces, not a fixed wrist offset. Only run on a
 * changed bind or aperture. No feasible pinch => explicitly decline precision
 * rather than lengthening a finger or certifying a palm touch as a pinch.
 */
export function fitPinch(
  thumb: FingerPad,
  index: FingerPad,
  thickness: number,
  rimOnly = false,
  lip?: SupportLip,
): PinchFit | null {
  if (
    lip &&
    !(
      Number.isFinite(lip.rise) &&
      Number.isFinite(lip.overhang) &&
      lip.rise >= 0 &&
      lip.overhang >= 0
    )
  )
    return null;
  if (!(Number.isFinite(thickness) && thickness >= 0) || !validPad(index) || !validPad(thumb))
    return null;
  const length = extentAlong(thumb);
  if (!(length > 0) || thickness > length) return null;
  const offset = length * 0.65;
  const indexAngle = 0.235;
  const height = -extent(index, indexAngle, offset, 1) - 0.00024;
  if (!Number.isFinite(height)) return null;
  let lo = -0.8,
    hi = 1.25;
  for (let i = 0; i < 15; i++) {
    const angle = (lo + hi) * 0.5;
    const face = extent(thumb, angle, offset, -1) + height;
    if (face < thickness + 0.00028) lo = angle;
    else hi = angle;
  }
  const gap = extent(thumb, hi, offset, -1) + height - thickness;
  if (rimOnly || !(gap >= 0 && gap < 0.001)) {
    // An edge too thick to span can still be supported from below.
    // Keep the opposing pad against the rim, never inside the volume.
    // Rest on the near third, clear of both raised covers and the split.
    const { inward: x, height: z } = thumb.pivot;
    let rim = 0,
      level = 0,
      angle = 0;
    lo = -0.7;
    hi = 0.95;
    for (let i = 0; i < 14; i++) {
      angle = (lo + hi) / 2;
      const c = Math.cos(angle) - 1,
        s = Math.sin(angle);
      rim = 0;
      for (const p of thumb.points) {
        const u = p.inward - x,
          h = p.height - z;
        const edge = p.inward + p.weight * (u * c - h * s);
        if (edge > rim) {
          rim = edge;
          level = height + p.height + p.weight * (u * s + h * c);
        }
      }
      if (level < thickness * 0.29) lo = angle;
      else hi = angle;
    }
    if (!(rim > 0 && level > 0 && level < thickness)) return null;
    // A pad can clear the top layer but still penetrate a wider base.
    // Only the part of the pad at the height of that lip needs to move.
    if (lip) {
      const c = Math.cos(angle) - 1,
        s = Math.sin(angle);
      for (const p of thumb.points) {
        const u = p.inward - x,
          h = p.height - z;
        const y = height + p.height + p.weight * (u * s + h * c);
        if (y < 0 || y > lip.rise) continue;
        const edge = p.inward + p.weight * (u * c - h * s);
        rim = Math.max(rim, edge + lip.overhang);
      }
    }
    if (rim + 0.00025 >= extentAlong(index)) return null;
    return { kind: "rim", offset: rim + 0.00025, height, thumb: angle, index: indexAngle };
  }
  return { kind: "pinch", offset, height, thumb: hi, index: indexAngle };
}

/** Leading contact of the extended fingers, after bending the index.
 * For thin objects resting flat, meet this edge before reaching underneath. */
export function leadingPad(index: FingerPad, straight: Pad[], angle: number): Pad {
  const c = Math.cos(angle) - 1,
    s = Math.sin(angle);
  const { inward: x, height: z } = index.pivot;
  let result: Pad = { inward: 0, height: 0 };
  for (const p of straight) if (p.inward > result.inward) result = p;
  for (const p of index.points) {
    const u = p.inward - x,
      h = p.height - z;
    const inward = p.inward + p.weight * (u * c - h * s);
    if (inward > result.inward) result = { inward, height: p.height + p.weight * (u * s + h * c) };
  }
  return result;
}

function extentAlong(pad: FingerPad) {
  let end = 0;
  for (const p of pad.points) end = Math.max(end, p.inward);
  return end;
}
