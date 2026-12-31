import type { Quaternion, Vector3 } from "three";
import type { MotionOwner, Pair, Slot } from "./actor.ts";
import type { ActorPose, FootTarget } from "./pose.ts";

export type MotionChannel =
  | "root"
  | "spine"
  | "head"
  | "gaze"
  | "expression"
  | "mouth"
  | "leftHand"
  | "rightHand"
  | "leftFoot"
  | "rightFoot"
  | "secondary";
export type ChannelRule = Readonly<Partial<Record<MotionChannel, number>>>;
export interface MotionHandlers {
  redraw?: (slot: Slot, pose: ActorPose) => void;
  onFault?: (stage: string) => void;
}

export interface FootAnchor {
  point: Vector3;
  yaw: number;
  pitch?: number;
}
interface Swing {
  i: Slot;
  start: Vector3;
  angle: number;
  u: number;
  length: number;
  first: boolean;
  unit: boolean;
  loft: number;
  tip?: number;
}
export interface Stride {
  owner: MotionOwner;
  id: number;
  t: number;
  x: number;
  z: number;
  feet: Pair<FootAnchor>;
  angle: number;
  last: Slot;
  lean: number;
  flow: number;
  swing?: Swing | null;
  stepping?: boolean;
  yAt?: number;
  yCap?: number;
}
export interface GaitMemory {
  stride?: Stride | null;
}
export interface WalkFrame {
  feet: Pair<FootTarget>;
  swing: number;
  lean: number;
  run: number;
}
export interface Focus {
  last?: {
    id: number;
    at: number;
    head: Quaternion;
    spine?: Quaternion;
    eye: number;
    low: number;
  };
}
export interface MotionMark {
  owner?: MotionOwner;
  time: number;
  focus: Focus;
  stride: (Omit<Stride, "owner"> & { owner: null }) | null;
}
export interface MotionCheckpoint {
  v: 1;
  slots: Pair<MotionMark>;
}
export interface MotionSource {
  motionCheckpoint?(): MotionCheckpoint;
}
