import { Quaternion, Vector3, type SkinnedMesh } from "three";
import {
  fitPinch,
  leadingPad,
  type FingerPad,
  type PinchFit,
  type SupportLip,
} from "../../../../packages/ema/src/expression/pinch.ts";
import type { HandTarget } from "../contracts/pose.ts";

// Distance from the IK wrist joint to the ordinary palm target, in metres.
export const palmOffset = 0.033;
const tilt = 0.56;
const tangent = new Vector3(0, Math.cos(tilt), Math.sin(tilt));
const roll = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -tilt);
const sideSign = (side: string) => (side === "R" ? 1 : -1);

/** Palm space is shared by hierarchical and flattened skin palettes. */
export function gripRotation(arm: HandTarget, side: string, digit: string) {
  const angle = digit === "Thumb" ? arm.thumb : digit === "Index" ? arm.index : 0;
  return new Quaternion().setFromAxisAngle(tangent, sideSign(side) * (angle ?? 0));
}

// Read weights once, in bind space. No per-frame traversal or mesh edits.
// A mesh can be omitted, or declare only a palm: then use the caller's
// ordinary coarse grip, never invent visible fingertips.
export function gripProfile(
  side: string,
  meshes: SkinnedMesh[],
  point: (name: string) => Vector3 | undefined,
  correction: Quaternion,
) {
  const wrist = point("Hand" + side);
  if (!wrist) return;
  const sign = sideSign(side);
  const q = roll.clone().multiply(correction);
  const section = (p: Vector3) => {
    p.sub(wrist).applyQuaternion(q);
    return { inward: -sign * p.x, height: p.z };
  };
  const pad = (name: string): FingerPad | undefined => {
    const pivot = point(name + "Proximal" + side);
    if (!pivot) return;
    const points = [];
    const v = new Vector3();
    for (const mesh of meshes) {
      const match = mesh.skeleton.bones.map(
        (b) => b.name.startsWith(name) && b.name.endsWith(side),
      );
      if (!match.some(Boolean)) continue;
      const { position, skinIndex, skinWeight } = mesh.geometry.attributes;
      if (!position || !skinIndex || !skinWeight) continue;
      for (let i = 0; i < position.count; i++) {
        let weight = 0;
        for (let k = 0; k < 4; k++)
          if (match[skinIndex.getComponent(i, k)]) weight += skinWeight.getComponent(i, k);
        if (weight >= 0.5)
          points.push({
            ...section(mesh.getVertexPosition(i, v).applyMatrix4(mesh.matrixWorld)),
            weight: Math.min(1, weight),
          });
      }
    }
    return points.length ? { pivot: section(pivot), points } : undefined;
  };
  const thumb = pad("Thumb"),
    index = pad("Index");
  if (!thumb || !index) return;
  const straight = ["Middle", "Ring", "Little"].flatMap((name) => pad(name)?.points ?? []);
  const cache = new Map<string, (PinchFit & { lead: ReturnType<typeof leadingPad> }) | null>();
  return (thickness: number, rim = false, lip?: SupportLip) => {
    const aperture = Math.round(thickness * 10000);
    const key = [
      aperture,
      rim,
      Math.round((lip?.overhang ?? 0) * 10000),
      Math.round((lip?.rise ?? 0) * 10000),
    ].join(":");
    if (!cache.has(key)) {
      if (cache.size >= 24) cache.clear();
      const fit = fitPinch(thumb, index, aperture / 10000, rim, lip);
      cache.set(key, fit && { ...fit, lead: leadingPad(index, straight, fit.index) });
    }
    return cache.get(key);
  };
}

type Profile = ReturnType<typeof gripProfile>;

// edge is the contact point on the *back* face. The caller supplies the
// physical moving frame, never a guessed wrist trajectory.
export function gripTarget(
  arm: HandTarget,
  profile: Profile,
  sign: number,
  edge: Vector3,
  frame: Quaternion,
  thickness: number,
  closed = 0,
  lip?: SupportLip,
  slide = 0,
  guide = 0,
) {
  const fit = profile?.(thickness, false, lip);
  if (!fit) return false;
  const rim = closed ? (profile?.(2 * thickness, true, lip) ?? fit) : fit;
  const start = fit.offset + (rim.offset - fit.offset) * closed;
  const end = fit.lead.inward + (lip?.overhang ?? 0) + 0.00025;
  const offset = start + (end - start) * slide;
  const edgeHeight = thickness * (1 + closed) - 0.5 * (lip?.rise ?? 0);
  const height = fit.height + (edgeHeight - fit.lead.height - fit.height) * guide;
  const wrist = edge.clone().add(new Vector3(sign * offset, 0, height).applyQuaternion(frame));
  const rotation = frame.clone().multiply(roll);
  arm.dir.set(-sign, 0, 0).applyQuaternion(rotation);
  arm.n.set(0, 1, 0).applyQuaternion(rotation);
  arm.p.copy(wrist).addScaledVector(arm.dir, palmOffset);
  arm.thumb = fit.thumb + (rim.thumb - fit.thumb) * closed;
  arm.index = fit.index;
  arm.grip = 1;
  return true;
}
