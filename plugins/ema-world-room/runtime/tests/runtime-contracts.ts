// Compile only. A widened import, implicit 'any' or unchecked string index
// must break this check just as surely as a typo at a call site.
import type { Slot, MotionSample, MotionOwner, ActorSample } from "../contracts/actor.ts";
import type { FrameOps } from "../contracts/frame.ts";
import type { WorldFrame } from "../contracts/world.ts";
import type { ActorPose, HandTarget, FootTarget } from "../contracts/pose.ts";
import type { MotionChannel, MotionCheckpoint } from "../contracts/motion.ts";
import type { createMotionComposer } from "../rig/actor-runtime.mjs";
import type { createRoomRig } from "../rig/entry.mjs";
import type { motionSample } from "../scene/pose-frame.mjs";

type Check<T extends true> = T;
type Accepts<X, T> = [X] extends [T] ? true : false;
type Rejects<X, T> = [X] extends [T] ? false : true;
type Composer = ReturnType<typeof createMotionComposer>;
type Rig = ReturnType<typeof createRoomRig>;
type Ops = FrameOps<WorldFrame, WorldFrame, ReturnType<Rig["driveLive"]>>;
type KnownChannel = keyof ReturnType<Composer["status"]>[number]["channels"];

export type ContractChecks = [
  Check<Accepts<"leftHand" | "rightHand" | "mouth", KnownChannel>>,
  Check<Rejects<"leftHnad", KnownChannel>>,
  Check<Accepts<KnownChannel, MotionChannel>>,
  Check<Accepts<MotionChannel, KnownChannel>>,
  Check<Rejects<"unregistered", Parameters<Composer["layer"]>[0]>>,
  Check<Accepts<"speech" | "plants" | "patIK", Parameters<Composer["layer"]>[0]>>,
  Check<Rejects<2, Slot>>,
  Check<Rejects<2, Parameters<typeof motionSample>[1]>>,
  Check<Rejects<ActorSample, MotionOwner>>,
  Check<Rejects<ActorSample, ReturnType<typeof motionSample>["owner"]>>,
  Check<Rejects<ActorPose, MotionSample>>,
  Check<Rejects<MotionSample, Parameters<Rig["driveLive"]>[0]>>,
  Check<Rejects<FootTarget, HandTarget>>,
  Check<Rejects<HandTarget, FootTarget>>,
  Check<Rejects<ActorPose["hip"], ActorPose["head"]>>,
  Check<Accepts<ReturnType<Composer["checkpoint"]>, MotionCheckpoint>>,
  Check<Rejects<{ v: 2; slots: MotionCheckpoint["slots"] }, Parameters<Composer["resume"]>[0]>>,
  Check<Rejects<Promise<void>, ReturnType<Ops["advance"]>>>,
  Check<Rejects<string, Parameters<Ops["receipt"]>[0]>>,
];
