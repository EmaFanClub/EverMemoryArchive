import { startActor as start, type ActorBinding, type Residence as ActorResidence } from "#actor";
import type { ActorFrame } from "#memory";

export * from "#actor";
export * from "#memory";

/** A residence may supply recorded episodes to the host, outside the actor loop. */
export type Residence = ActorResidence & {
  readEpisodes?(home: string, binding: ActorBinding, nowMs: number): ActorFrame["recorded"];
};

export const startActor: typeof start<Residence> = start;
