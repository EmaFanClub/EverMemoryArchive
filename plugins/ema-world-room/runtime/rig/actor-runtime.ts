import type { Quaternion, Vector3 } from "three";
import type { MotionOwner, MotionSample, Pair, Slot } from "../contracts/actor.ts";
import type {
  MotionChannel,
  ChannelRule,
  MotionMark,
  MotionCheckpoint,
  MotionHandlers,
  Stride,
  Focus,
} from "../contracts/motion.ts";
import type { ActorPose, BodyPoses } from "../contracts/pose.ts";
import type { WorldFrame } from "../contracts/world.ts";
// One instance per simulated body *per rig*. Never store solver or Three
// objects on a World state: frames, snapshots and network data are disposable.
import { motionSample } from "../scene/pose-frame.ts";
import { blend } from "./math.ts";

// Key the mask by the actual pose field, not an untyped string array.
// The record must cover every channel; the limb slot determines its side.
type ScalarKey = Exclude<keyof ActorPose, "arms" | "feet">;
interface Spec {
  matches(f: ActorPose, old: ActorPose): boolean;
  commit(dst: ActorPose, src: ActorPose, weight: number): void;
}
function vector(value: object): value is Vector3 {
  return "isVector3" in value && value.isVector3 === true;
}
function quaternion(value: object): value is Quaternion {
  return "isQuaternion" in value && value.isQuaternion === true;
}
// Only plain targets, arrays, Vector3 and Quaternion live in a pose or
// checkpoint. In particular, never recursively copy a simulation owner.
function copy<T>(value: T): T {
  if (!value || typeof value !== "object") return value;
  if (vector(value) || quaternion(value)) return value.clone() as T;
  if (Array.isArray(value)) return value.map(copy) as T;
  const out = {} as T;
  for (const key of Object.keys(value) as (keyof T)[]) out[key] = copy(value[key]);
  return out;
}
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  if (vector(a)) return vector(b) && a.equals(b);
  if (quaternion(a)) return quaternion(b) && a.equals(b);
  const left = a as Record<string, unknown>,
    right = b as Record<string, unknown>;
  for (const k in left) if (!same(left[k], right[k])) return false;
  for (const k in right) if (!(k in left)) return false;
  return true;
}
function finite(v: unknown): boolean {
  if (typeof v === "number") return Number.isFinite(v);
  if (!v || typeof v !== "object") return true;
  if (vector(v) || quaternion(v))
    return (
      Number.isFinite(v.x) &&
      Number.isFinite(v.y) &&
      Number.isFinite(v.z) &&
      (!quaternion(v) || Number.isFinite(v.w))
    );
  for (const key in v) if (!finite((v as Record<string, unknown>)[key])) return false;
  return true;
}

// The IK solvers do in-place lerps. Copy only the changed channels and
// restore denied writes, including any intermediate draw during contact.
function scalar<K extends ScalarKey>(...keys: K[]): Spec {
  return {
    matches(f, old) {
      for (const key of keys) if (!same(f[key], old[key])) return false;
      return true;
    },
    commit(dst, src, k) {
      for (const key of keys) {
        if (k < 1) dst[key] = blend(src[key], dst[key], k);
        else if (src[key] === undefined) delete dst[key];
        else dst[key] = copy(src[key]);
      }
    },
  };
}
function limb<K extends "arms" | "feet">(field: K, index: Slot): Spec {
  return {
    matches: (f, old) => same(f[field][index], old[field][index]),
    commit(dst, src, k) {
      const start = src[field][index];
      dst[field][index] = k === 1 ? copy(start) : blend(start, dst[field][index], k);
    },
  };
}
const constraints = {
  root: scalar("hip", "q"),
  spine: scalar("spine"),
  head: scalar("head", "patEar"),
  gaze: scalar("eye", "low"),
  expression: scalar("sleep", "smile"),
  mouth: scalar("voice"),
  leftHand: limb("arms", 0),
  rightHand: limb("arms", 1),
  leftFoot: limb("feet", 0),
  rightFoot: limb("feet", 1),
  secondary: scalar("dress", "tail", "motion", "sideRest", "lapRest", "patCuff"),
} satisfies Record<MotionChannel, Spec>;
const channels = Object.keys(constraints) as MotionChannel[];
function all<T>(rank: T): Record<MotionChannel, T> {
  return Object.fromEntries(channels.map((k) => [k, rank])) as Record<MotionChannel, T>;
}
type Owner = LayerId | "locomotion";
interface Blocked {
  channel: MotionChannel;
  source: LayerId;
  owner: Owner;
}
class ActorRuntime {
  readonly slot: Slot;
  readonly owners = all<Owner>("locomotion");
  readonly priority = all(0);
  readonly blocked: Blocked[] = [];
  owner?: MotionOwner;
  time = 0;
  stride: Stride | null = null;
  focus: Focus = {};
  saved!: ActorPose; // start() always runs before any layer.
  constructor(slot: Slot) {
    this.slot = slot;
  }
  bind(view: WorldFrame): MotionSample {
    const sample = motionSample(view, this.slot);
    if (sample.owner !== this.owner || sample.now < this.time || sample.now - this.time > 0.19) {
      this.stride = null;
      this.focus = {};
    }
    this.owner = sample.owner;
    this.time = sample.now;
    return sample;
  }
  start(base: ActorPose) {
    this.saved = copy(base);
    this.blocked.length = 0;
    for (const ch of channels) {
      this.priority[ch] = 0;
      this.owners[ch] = "locomotion";
    }
  }
  accept(name: LayerId, rule: ChannelRule, pose: ActorPose, k: number) {
    let rejected = false;
    for (const ch of channels) {
      const spec = constraints[ch];
      if (spec.matches(pose, this.saved)) continue;
      const rank = rule[ch];
      if (rank == null || rank < this.priority[ch]) {
        spec.commit(pose, this.saved, 1);
        this.blocked.push({ channel: ch, source: name, owner: this.owners[ch] });
        rejected = true;
      } else {
        if (k < 1) spec.commit(pose, this.saved, k);
        spec.commit(this.saved, pose, 1);
        this.priority[ch] = rank;
        this.owners[ch] = name;
      }
    }
    return rejected;
  }
  // Transfer values, never callbacks, meshes, active drafts or the previous
  // rig's mutable caches. The next bind still checks actor/time continuity.
  checkpoint(): MotionMark {
    const stride = this.stride && copy({ ...this.stride, owner: null });
    return { owner: this.owner, time: this.time, focus: copy(this.focus), stride };
  }
  resume(mark: MotionMark) {
    this.owner = mark.owner;
    this.time = mark.time;
    this.focus = mark.focus;
    this.stride = mark.stride && mark.owner ? { ...mark.stride, owner: mark.owner } : null;
  }
  status() {
    return {
      slot: this.slot,
      channels: { ...this.owners },
      blocked: this.blocked.map((x) => ({ ...x })),
    };
  }
}

const hands = (n: number): ChannelRule => ({ leftHand: n, rightHand: n });
const face = (n: number): ChannelRule => ({ head: n, gaze: n, expression: n });
const upper = (n: number): ChannelRule => ({ ...hands(n), ...face(n), spine: n });
const support = (n: number): ChannelRule => ({ root: n, leftFoot: n, rightFoot: n });
const work = { ...upper(50), root: 50 };
const seated = all(22);
// Order supplies the coordinate frame; rank decides conflicting writes.
// A gesture has a high rank for nodding but a low rank for waving. There
// is no equivalent of "talking" owning the entire body.
export const motionLayers = {
  desk: all(10),
  cue: { ...upper(15) },
  embrace: all(20),
  sharedRead: seated,
  seat: seated,
  activity: all(30),
  objects: { ...upper(35), root: 35 },
  sofa: all(38),
  personal: { ...upper(42), root: 42 },
  tea: work,
  meal: { ...all(50) },
  vanity: all(50),
  plants: work,
  laundry: work,
  climate: work,
  fixture: { head: 50, ...hands(50) },
  bed: all(55),
  pat: all(60),
  speech: { mouth: 65 },
  cheek: all(70),
  attention: { head: 75, gaze: 75, spine: 75 },
  gesture: { ...face(80), leftHand: 25 },
  sideEmbrace: upper(85),
  seatFit: { ...support(90), secondary: 90 },
  objectGrip: hands(95),
  teaGrip: hands(95),
  mealGrip: hands(95),
  vanityGrip: hands(95),
  cheekIK: all(100),
  bedIK: hands(105),
  pillowIK: hands(105),
  patIK: hands(110),
} satisfies Record<string, ChannelRule>;
export type LayerId = keyof typeof motionLayers;

// A new accessory or overlay must be able to fail independently. Structural
// support and clothing remain strict; never draw an unsafe partial base.
const structural = new Set<LayerId>(["desk", "seat", "activity", "bed", "seatFit"]);
const targetLayer: Partial<Record<LayerId, LayerId>> = {
  objectGrip: "objects",
  teaGrip: "tea",
  mealGrip: "meal",
  vanityGrip: "vanity",
  pillowIK: "sofa",
};
export function createMotionComposer({ redraw, onFault }: MotionHandlers = {}) {
  const bodies: Pair<ActorRuntime> = [new ActorRuntime(0), new ActorRuntime(1)];
  let poses: BodyPoses;
  let contacting = false;
  const failed = new Set<LayerId>();
  function begin(view: WorldFrame, solve: (sample: MotionSample) => ActorPose): BodyPoses {
    contacting = false;
    failed.clear();
    function start(body: ActorRuntime) {
      const p = solve(body.bind(view));
      body.start(p);
      return p;
    }
    poses = [start(bodies[0]), start(bodies[1])];
    return poses;
  }
  function layer<T>(name: LayerId, solve: (poses: BodyPoses) => T, weight = 1): T | undefined {
    if (!Object.hasOwn(motionLayers, name) || !(weight >= 0 && weight <= 1))
      throw Error("Invalid motion layer: " + name);
    if (!weight) return;
    // An after-draw solver can only consume a target created this frame.
    const parent = targetLayer[name];
    if (parent && failed.has(parent)) return;
    let result;
    const first = poses[0],
      second = poses[1];
    try {
      result = solve(poses);
      if (!poses[0]?.arms || !poses[1]?.arms || !poses[0]?.feet || !poses[1]?.feet)
        throw Error("Bad body layer: " + name);
    } catch (error) {
      if (!onFault || structural.has(name)) throw error;
      failed.add(name);
      // Both participants form one transaction. In-place IK references
      // retained by another solver must still point at the restored poses.
      poses[0] = first;
      poses[1] = second;
      for (const b of bodies) {
        const f = poses[b.slot];
        for (const k of Object.keys(f))
          if (!Object.hasOwn(b.saved, k)) Reflect.deleteProperty(f, k);
        Object.assign(f, copy(b.saved));
        if (contacting) redraw?.(b.slot, f);
      }
      onFault("motion." + name);
      return;
    }
    for (const b of bodies) {
      const rejected = b.accept(name, motionLayers[name], poses[b.slot], weight);
      // Some contact solvers must draw an intermediate IK pass to measure
      // distances. A refused write must not survive on the actual skeleton.
      if (rejected && contacting) redraw?.(b.slot, poses[b.slot]);
    }
    return result;
  }
  function validate() {
    for (const f of poses) {
      if (
        !f.hip?.isVector3 ||
        !f.q?.isQuaternion ||
        !f.head?.isQuaternion ||
        !f.spine?.isQuaternion ||
        f.arms.length !== 2 ||
        f.feet.length !== 2 ||
        !f.arms.every((x) => x?.p?.isVector3 && x.dir?.isVector3 && x.pole?.isVector3) ||
        !f.feet.every((x) => x?.p?.isVector3 && x.r?.isQuaternion) ||
        !finite(f)
      )
        throw Error("Invalid composed pose");
    }
  }
  return {
    bodies,
    begin,
    layer,
    validate,
    healthy: () => !failed.size,
    startIK() {
      validate();
      contacting = true;
    },
    status: () => bodies.map((b) => b.status()),
    checkpoint: (): MotionCheckpoint => ({
      v: 1,
      slots: [bodies[0].checkpoint(), bodies[1].checkpoint()],
    }),
    resume(mark?: MotionCheckpoint) {
      if (mark?.v === 1 && mark.slots?.length === 2)
        for (const b of bodies) b.resume(mark.slots[b.slot]);
    },
  };
}
