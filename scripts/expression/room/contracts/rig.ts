import type {
  Bone,
  BufferGeometry,
  Group,
  Material,
  Skeleton,
  SkinnedMesh,
  Vector3,
  Quaternion,
} from "three";
import type { Pair } from "./actor.ts";
import type { ActorPose } from "./pose.ts";

// Adapter to the existing Snow decoder. The runtime consumes handles only;
// source files and decoded assets do not belong to the simulation contract.
interface ModelPart {
  file: string;
  bones: { name: string; bind: number[]; parent: number }[];
  skin: { name: string; geo: BufferGeometry; mat: Material | Material[] }[];
}
export type RigAssets = readonly ModelPart[] & {
  readonly player?: import("../rig/partner.ts").PartnerPack;
  readonly partner?: import("../rig/partner.ts").PartnerPack;
};
export interface Character {
  B: Record<string, Bone | undefined>;
  meshes: Record<string, SkinnedMesh>;
  skeleton: Skeleton;
  hat?: Group;
  face: SkinnedMesh;
  base: Group;
}
export interface SkeletonDriver {
  grips: ReturnType<typeof import("../rig/grip.ts").gripProfile>[];
  pos(joint: string): Vector3;
  draw(pose: ActorPose, now: number): void;
}
export interface RigPair {
  actors: Pair<Character>;
  rigs: Pair<SkeletonDriver>;
}

// Contact evidence returned by the standing, lap and bed solvers. A standing
// palm tracks the target head rotation; seated contacts carry the partner index.
interface PalmContact {
  j: number;
  sign: number;
  hand: number;
  reach: number;
  centre: Vector3;
  shoulder: Vector3;
  point: Vector3;
  dir: Vector3;
}
export type HandContact = PalmContact &
  ({ q: Quaternion; normal: Vector3 } | { k: number; normal?: Vector3 });
