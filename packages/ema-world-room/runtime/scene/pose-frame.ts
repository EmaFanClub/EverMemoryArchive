import type { ActorSample, MotionOwner, MotionSample, Pair, Slot } from "../contracts/actor.ts";
import type { WorldFrame } from "../contracts/world.ts";
// The behavior and rig are separate browser bundles. Share only this local
// property key, never a global store. Symbol keys survive another {...view}
// but stay out of JSON, save files and structuredClone rollback snapshots.
const sources = Symbol.for("HD0.pose.motionSources.v1");

// Fork the presentation, not the two underlying actors. A layer may replace
// even view.a (e.g. to aim at a plant) without creating a new motion owner.
// Only preserve the original reference, never mutate it or track it globally.
function identity(source: object): MotionOwner {
  return source as MotionOwner;
}
type MotionView = WorldFrame & { readonly [sources]?: Pair<ActorSample> };

export function poseView<S extends MotionView>(state: S): S & { [sources]: Pair<ActorSample> } {
  return { ...state, [sources]: state[sources] ?? [state.p, state.a] };
}

// One sample per actor. Use the projected transform for this frame; identity
// is opaque to the solver. Replacing the simulated actor starts a new lifetime.
export function motionSample(view: MotionView, slot: Slot): MotionSample {
  const actor = slot === 0 ? view.p : view.a;
  const seated = (view.places?.roles[slot]?.down ?? 0) > 0 || (view.reading?.down?.[slot] ?? 0) > 0;
  const deskPose = slot === 1 && ["rise", "sit", "wait", "game", "notice"].includes(view.mode);
  return {
    slot,
    owner: identity(view[sources]?.[slot] ?? actor),
    actor,
    now: view.now,
    seated,
    feetLocked: seated || deskPose || !!actor.lift,
  };
}
