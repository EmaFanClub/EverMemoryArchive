import type { ActorSample, GroundPoint, Pair, Slot } from "./actor.ts";

// Narrow read model, not the resident wire protocol, simulation save or DOM.
// The JavaScript world may own additional data; never import it into a solver.
export interface FrameState {
  now: number;
  p: GroundPoint;
  a: GroundPoint;
}
export interface Embrace {
  dir: number;
  progress: number;
  wrap: number;
  response: number;
  upper: number;
  lower: number;
  lean: number;
  relax?: number;
  armLevel?: number;
}
export interface HouseView {
  revision: number;
  local?: boolean;
  foreground?: string;
  pair?: object | null;
  affection?: { phase: string; side?: boolean } | null;
  settling?: { id: number; revision: number; at: number };
  gaze?: {
    action: "observe" | "lookAt" | "inspect" | "lookAround";
    target?: string;
    revision: number;
    start: number;
    until: number;
  };
  attention?: {
    kind: "listen" | "glance" | "stay";
    id: number;
    revision: number;
    start: number;
    duration: number;
  };
  speechFocus?: {
    choice: "listen" | "glance" | "stay";
    revision: number;
    start: number;
    until: number;
    out?: number;
  };
}
export interface WorldFrame extends FrameState {
  p: ActorSample;
  a: ActorSample;
  mode: string;
  since: number;
  cue: string;
  cued: number;
  thinking?: boolean;
  speaking?: boolean;
  roomVoice?: number;
  rehearsal?: boolean;
  daily?: object | null;
  activities?: { actors: Pair<{ book?: object | null }> } | null;
  residentWork?: { id: string; u: number; t: number } | null;
  house?: HouseView | null;
  places?: {
    age: number;
    patJoin?: boolean;
    roles: Pair<{ down: number; site?: string }>;
  } | null;
  reading?: { down: Pair<number>; first: Slot } | null;
  sofa?: { pillow?: { k: number } | null } | null;
  hug?: Embrace | null;
  nearPair?: Embrace | null;
}
export interface MotionConfig {
  beat: number;
}
