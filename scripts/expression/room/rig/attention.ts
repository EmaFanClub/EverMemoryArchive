import type { Focus } from "../contracts/motion.ts";
import type { ActorPose } from "../contracts/pose.ts";
import type { WorldFrame, HouseView } from "../contracts/world.ts";
import { V, rot, clamp, ease, slerp } from "./math.ts";

// HD0 metre-space sight lines, not camera positions. The renderer resolves
// the same points against the final bones after contact correction.
export function gazeSpot(target?: string) {
  switch (target) {
    case "desk": return V(4.10, 0.73, -0.52);
    case "sofa": return V(2.38, 0.55, -2.06);
    case "bed": return V(4.69, 0.57, -3.49);
    case "shelf": return V(0.20, 0.94, -3.32);
    case "table": return V(1.44, 0.40, -2.03);
    case "window": return V(5.66, 1.20, -1.27);
    default: return null;
  }
}

// A short visual request can turn the head, never teleport or turn the
// whole character. Targets behind her can still require a separate move.
function visualGaze(s: WorldFrame, h: HouseView, visitor: ActorPose, resident: ActorPose) {
  const a = h.gaze;
  if (!a || a.action === "observe" || a.revision !== h.revision ||
      !(a.start <= s.now && s.now < a.until) || h.affection || s.daily ||
      s.sofa?.pillow || ["sleep", "shower"].includes(s.residentWork?.id ?? "")) return false;
  const forward = V(0, 0, 1).applyQuaternion(resident.q);
  const base = Math.atan2(forward.x, forward.z);
  const point = a.target === "visitor"
    ? visitor.hip.clone().add(V(0, 0.29, 0))
    : gazeSpot(a.target);
  let yaw = a.target === "right" ? -1.09 : 1.09, pitch = 0.08;
  if (point) {
    const d = point.sub(resident.hip).sub(V(0, 0.31, 0));
    const angle = Math.atan2(d.x, d.z) - base;
    yaw = clamp(Math.atan2(Math.sin(angle), Math.cos(angle)), -1.48, 1.48);
    pitch = clamp(-Math.atan2(d.y, Math.hypot(d.x, d.z)), -0.50, 0.58);
  } else if (a.target !== "left" && a.target !== "right" && a.action !== "lookAround") return false;
  const w = ease(0, 0.59, s.now - a.start) * ease(0, 0.41, a.until - s.now);
  // Share an extreme turn with the upper body, keeping the hips planted.
  const twist = yaw - clamp(yaw, -1.10, 1.10);
  if (twist) resident.spine = slerp(resident.spine, rot(0.04, base + twist), w);
  resident.head = slerp(resident.head, rot(pitch, base + yaw), w);
  resident.eye = (resident.eye || 0) * (1 - w);
  resident.low = (resident.low || 0) * (1 - w);
  return true;
}

// Render-local, non-serializable. After listening ends, relax from the
// last drawn pose without continuing to track a departing visitor.
const standalone = new WeakMap<HouseView, Focus>();
function getFocus(h: HouseView): Focus {
  let focus = standalone.get(h);
  if (!focus) standalone.set(h, (focus = {}));
  return focus;
}
function settle(focus: Focus, r: ActorPose, id: number, elapsed: number): null {
  const prev = focus.last;
  if (prev?.id !== id || elapsed < 0 || elapsed >= 1.3) {
    delete focus.last;
    return null;
  }
  r.head = slerp(prev.head, r.head, ease(0, 1.12, elapsed));
  if (r.spine && prev.spine) r.spine = slerp(prev.spine, r.spine, ease(0.12, 1.3, elapsed));
  const eye = ease(0, 0.46, elapsed);
  r.low = prev.low + ((r.low || 0) - prev.low) * eye;
  r.eye = prev.eye + ((r.eye || 0) - prev.eye) * eye;
  return null;
}

// Apply a speech choice after the task's own IK. Never write a hand,
// route or pose clock, and never acknowledge a Studio glance as an E call.
export function speechGaze(s: WorldFrame, visitor: ActorPose, resident: ActorPose): void {
  const h = s.house,
    a = h?.speechFocus;
  if (
    !h ||
    !a ||
    h.local ||
    s.rehearsal ||
    a.revision !== h.revision ||
    !resident.head ||
    s.now >= a.until ||
    a.choice === "stay" ||
    h.affection ||
    s.daily ||
    s.sofa?.pillow ||
    s.residentWork?.id === "sleep" ||
    s.residentWork?.id === "shower"
  )
    return;
  const delta = visitor.hip.clone().sub(resident.hip);
  const range = Math.hypot(delta.x, delta.z);
  if (range < 0.1) return;
  const forward = V(0, 0, 1).applyQuaternion(resident.q);
  const base = Math.atan2(forward.x, forward.z);
  const angle = Math.atan2(delta.x, delta.z) - base;
  const offset = Math.atan2(Math.sin(angle), Math.cos(angle));
  const busy = !!s.residentWork || ["reading", "browsing"].includes(h.foreground ?? "") || !!h.pair;
  const listening = a.choice === "listen",
    t = s.now - a.start;
  const cap = busy ? 0.61 : 1.04;
  const w = ease(0.03, 0.38, t) * ease(0, a.out != null ? 0.31 : 0.56, a.until - s.now);
  // Return some attention to a book or tool halfway through a longer
  // response. This is animation timing, not a decision to switch activities.
  const beat = busy && listening ? 0.78 + 0.22 * Math.cos(2.65 * t) : 1;
  const k = w * beat * (busy ? 0.67 : 0.94);
  const target = rot(
    clamp(-Math.atan2(delta.y, range), -0.28, 0.29),
    base + clamp(offset, -cap, cap),
    0.024 * Math.sign(offset),
  );
  resident.head = slerp(resident.head, target, k);
  resident.eye = (resident.eye || 0) * (1 - k) - clamp(offset * 0.13, -0.18, 0.18) * w;
  resident.low = (resident.low || 0) * (1 - 0.82 * w);
}

// A short additive gaze layer after the seated/reading pose. Keep the lap,
// book and hands owned by their existing constraints. Never pathfind here.
export function attend(
  s: WorldFrame,
  visitor: ActorPose,
  resident: ActorPose,
  focus?: Focus,
): number | null {
  const h = s.house;
  if (!h || h.local || s.rehearsal) return null;
  if (visualGaze(s, h, visitor, resident)) return null;
  focus ??= getFocus(h);
  if (h.speechFocus) {
    speechGaze(s, visitor, resident);
    return null;
  }
  if (s.residentWork && ["sleep", "shower"].includes(s.residentWork.id)) return null;
  const a = h.attention,
    tail = h.settling;
  if (!a && tail?.revision === h.revision && tail)
    return settle(focus, resident, tail.id, s.now - tail.at);
  if (!a || h.revision !== a.revision || !["glance", "listen"].includes(a.kind)) return null;
  const t = s.now - a.start,
    long = a.kind === "listen";
  if (t <= 0) return null;
  if (t >= a.duration) return long ? settle(focus, resident, a.id, t - a.duration) : null;
  const w = long
    ? ease(0, 0.58, t)
    : ease(0, 0.3, t) * (1 - ease(a.duration - 0.55, a.duration, t));
  const delta = visitor.hip.clone().sub(resident.hip);
  const range = Math.hypot(delta.x, delta.z);
  if (range < 0.1) return null;
  const forward = V(0, 0, 1).applyQuaternion(resident.q);
  const base = Math.atan2(forward.x, forward.z);
  const error = Math.atan2(delta.x, delta.z) - base;
  const turn = Math.atan2(Math.sin(error), Math.cos(error));
  const busy = !!s.residentWork || ["reading", "browsing"].includes(h.foreground ?? "");
  const limit = busy ? 0.64 : long ? 1.16 : 0.94;
  const yaw = base + clamp(turn, -limit, limit);
  const pitch = clamp(-Math.atan2(delta.y, range), -0.36, 0.35);
  const tip = 0.038 * Math.sin(Math.PI * w * 0.5) * Math.sign(turn);
  const head = rot(pitch, yaw, tip);
  let next = slerp(resident.head, head, busy ? w * 0.69 : w);
  const prev = long ? focus.last : null;
  if (prev?.id === a.id && s.now > prev.at && s.now - prev.at < 0.25) {
    const step = prev.head.angleTo(next),
      limit = 3.4 * (s.now - prev.at);
    if (step > limit) next = slerp(prev.head, next, limit / step);
  }
  const angle = next.angleTo(resident.head);
  resident.head = next;
  if (long && !busy && resident.spine) {
    const torso = rot(0.015, base + clamp(turn, -0.28, 0.28), tip * 0.4);
    resident.spine = slerp(resident.spine, torso, w * 0.52);
  }
  if (long) {
    // Reading eye channels must not keep looking down through a listen.
    const eyes = ease(0, 0.29, t);
    resident.low = (resident.low || 0) * (1 - eyes);
    resident.eye =
      (resident.eye || 0) * (1 - eyes) - clamp((turn - yaw + base) * 0.36, -0.15, 0.15) * eyes;
    focus.last = {
      id: a.id,
      at: s.now,
      head: next.clone(),
      spine: resident.spine?.clone(),
      eye: resident.eye,
      low: resident.low,
    };
  }
  // Return a candidate receipt only for a measurable rendered pose, never a timer.
  return w > 0.7 && angle > 0.015 ? a.id : null;
}
