import type { Quaternion, Vector3 } from "three";
import type { Pair } from "./actor.ts";

// World-space IK targets; directions and rotations are not interchangeable.
export interface HandTarget {
  p: Vector3;
  basis: Quaternion;
  dir: Vector3;
  pole: Vector3;
  n: Vector3;
  curl: number;
  grip?: number;
  thumb?: number;
  index?: number;
}
export interface FootTarget {
  p: Vector3;
  basis: Quaternion;
  r: Quaternion;
  pole: Vector3;
}

export interface ActorPose {
  hip: Vector3;
  q: Quaternion;
  spine: Quaternion;
  head: Quaternion;
  arms: Pair<HandTarget>;
  feet: Pair<FootTarget>;
  dress?: Quaternion;
  tail?: Quaternion;
  motion?: number;
  sleep?: number;
  smile?: number;
  eye?: number;
  low?: number;
  voice?: number;
  sideRest?: number;
  lapRest?: number;
  patCuff?: number;
  patEar?: { side: "L" | "R"; bend: number };
}
export type BodyPoses = Pair<ActorPose>;
