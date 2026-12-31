import type { ActorBinding } from "@prism-shadow/ema-actor";
import type { Residence } from "@prism-shadow/ema-penguin/observation.js";
import type { ActorFrame } from "@prism-shadow/ema-memory";

export const residence: Readonly<Required<Pick<Residence, "Runtime" | "restore" | "port">> & {
  readEpisodes(home: string, binding: ActorBinding, nowMs: number): ActorFrame["recorded"];
}>;
