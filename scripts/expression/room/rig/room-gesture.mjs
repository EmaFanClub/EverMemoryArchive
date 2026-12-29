import { V, arm, around, bank, pitch, yaw, ease, blend, clamp } from "./math.mjs";

// A transient, additive layer. The seat, feet, camera and existing gaze/prop
// constraints are not rerouted to a generic standing talk animation.
export function roomGesture(s, visitor, fish) {
  const b = s.house?.beat;
  if (!b?.kind || s.house.local || s.rehearsal || !fish.head ||
      (s.daily && (b.kind === "wave" || ["sleep","wash"].includes(s.daily.id)))) return;
  const t = s.now - b.start;
  const w =
    ease(0, 0.29, t) *
    (1 - ease(1.42, b.duration ?? 2.27, t)) *
    (b.out == null ? 1 : 1 - ease(0, 0.29, s.now - b.out));
  if (!(w > 0)) return;
  const a = s.activities?.actors?.[1];
  if (a?.task === "nap") return;
  const before = fish.smile ?? 0;
  if (b.kind === "smile") fish.smile = Math.max(before, 0.73 * w);
  if ((b.kind === "look" || (!s.house.attention && !s.house.speechFocus && !s.house.pair)) && fish.hip && visitor.hip) {
    const d = visitor.hip.clone().sub(fish.hip);
    const f = V(0, 0, 1).applyQuaternion(fish.head);
    const e = Math.atan2(d.x, d.z) - Math.atan2(f.x, f.z);
    const turn = clamp(Math.atan2(Math.sin(e), Math.cos(e)), -0.69, 0.69);
    fish.head.premultiply(yaw(turn * w * (b.kind === "look" ? 1 : 0.64)));
    fish.eye = (fish.eye ?? 0) * (1 - w) - 0.17 * turn * w;
    fish.low = (fish.low ?? 0) * (1 - 0.76 * w);
    if (b.kind === "look" && Math.abs(turn * w) > 0.015) return b;
  }
  // Report the requested channel, never a coincident gaze or a hidden wave.
  if (b.kind === "smile" && fish.smile > before + 0.1) return b;
  if (b.kind === "nod") {
    const dip =
      ease(0.09, 0.47, t) * (1 - ease(0.48, 0.97, t)) -
      0.23 * ease(0.97, 1.13, t) * (1 - ease(1.13, 1.55, t));
    fish.head.multiply(pitch(0.22 * dip * w));
    if (Math.abs(dip * w) > 0.2) return b;
  }
  if (b.kind === "tilt") {
    fish.head.multiply(bank(-0.143 * w));
    if (w > 0.5) return b;
  }
  if (
    b.kind !== "wave" || s.residentWork || ["reading","browsing"].includes(s.house.foreground) ||
    !fish.arms?.[0] ||
    a?.book ||
    s.house.pair ||
    s.tea ||
    s.objects?.job ||
    s.pat ||
    s.hug ||
    s.sofa?.pillow ||
    s.places?.active >= 0 ||
    s.sofa?.pads?.some((p) => p.who === 1) ||
    a?.task === "game"
  )
    return;
  const q = fish.q;
  const aim = around(fish.hip, q, 0.164 + 0.032 * Math.sin(t * 9), 0.283, 0.162);
  const hand = arm(q, 1, aim, 0.34 * Math.cos(t * 9), 1, 0.12, V(0.65, -0.9, -0.2), V(0, 0, -1), 0.16);
  fish.arms[0] = blend(fish.arms[0], hand, w);
  if (w > 0.5) return b;
}
