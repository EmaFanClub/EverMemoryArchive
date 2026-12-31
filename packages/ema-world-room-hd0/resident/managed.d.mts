import type { Residence } from "../../ema/runtime/actor/managed.mjs";

export const residence: Readonly<Required<Pick<Residence, "Runtime" | "restore" | "port" | "readEpisodes">>>;
export type { Residence, WorldObservation } from "../../ema/runtime/actor/managed.mjs";
