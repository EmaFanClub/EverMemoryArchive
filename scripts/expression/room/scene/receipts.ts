import type { ActionReason, ActorActionTurn } from "../../../../packages/ema/src/world-actions.ts";
import type { HouseView, WorldFrame } from "../contracts/world.ts";

type Beat = { kind: string; start: number; duration: number; out?: number };
type House = HouseView & {
  beat?: Beat;
  changed?: boolean;
  withdrawn?: boolean;
  allowAffection?: boolean;
  touchStopped?: boolean;
};
type Room = Pick<WorldFrame, "now" | "rehearsal"> & { house: House };
type Shot = { now: number; body: House; gesture?: Beat; touch?: object };

// The rig and activity controllers own the poses. The live room alone owns
// the callbacks; neither a projected pose nor a cloned save can report them.
const gestures = new WeakMap<Room, { beat: Beat; port: ActorActionTurn }>();
export const bodies = new WeakMap<Room, {
  id: string;
  owner: House;
  local: boolean;
  port: ActorActionTurn;
  cancel?(): void;
  touch?: { contact?: boolean; cancelled?: boolean };
}>();
export const shown = new WeakSet<ActorActionTurn>();

function conclude(port: ActorActionTurn, effective: boolean) {
  if (effective) port.report("completed");
  else port.report("failed", "unconfirmed");
}

export function finishBody(s: Room, port: ActorActionTurn, effective: boolean) {
  if (bodies.get(s)?.port !== port) return;
  bodies.delete(s);
  conclude(port, effective);
}

export function immediate(s: Room, port: ActorActionTurn) {
  if (port.receipt.stage === "started" && bodies.get(s)?.port !== port && gestures.get(s)?.port !== port)
    port.report("completed");
}

function stopGesture(s: Room, why: ActionReason, only?: ActorActionTurn) {
  const current = gestures.get(s);
  if (!current || (only && current.port !== only)) return;
  gestures.delete(s);
  if (current.beat === s.house.beat) current.beat.out ??= s.now;
  current.port.report("cancelled", why);
}

export function cancelSkills(s: Room, why: ActionReason, only?: ActorActionTurn) {
  stopGesture(s, why, only);
  const body = bodies.get(s);
  if (!body || (only && body.port !== only)) return;
  bodies.delete(s);
  try {
    body.cancel?.();
  } finally {
    body.port.report("cancelled", why);
  }
}

export function startGesture(s: Room, kind: string, port: ActorActionTurn) {
  stopGesture(s, "interrupted");
  const beat = { start: s.now, kind, duration: 2.27 };
  s.house.beat = beat;
  gestures.set(s, { beat, port });
  return true;
}

export function stepGesture(s: Room) {
  const beat = s.house.beat;
  const current = gestures.get(s);
  if (current) {
    if (current.beat !== beat || beat.out != null) stopGesture(s, "interrupted");
    else if (s.now - beat.start >= beat.duration) {
      gestures.delete(s);
      conclude(current.port, shown.has(current.port));
    }
  }
  if (beat && beat === s.house.beat && (s.now - beat.start >= beat.duration ||
      (beat.out != null && s.now - beat.out >= .29))) delete s.house.beat;
}

// The renderer returns the exact layer that made a visible contribution.
// Drawing another pose in the same frame is not evidence of a nod or touch.
export function presentedSkill(s: Room, shot?: Shot) {
  const h = s.house;
  if (!h || shot?.body !== h || shot.now !== s.now || h.local || h.changed || s.rehearsal || h.withdrawn) return;
  const face = gestures.get(s);
  if (face && face.beat === h.beat && shot.gesture === face.beat && face.beat.out == null) shown.add(face.port);
  const body = bodies.get(s);
  if (body?.owner === h && body.touch?.contact && !body.touch.cancelled && h.allowAffection &&
      !h.touchStopped && body.touch === h.affection && shot.touch === body.touch) shown.add(body.port);
}
