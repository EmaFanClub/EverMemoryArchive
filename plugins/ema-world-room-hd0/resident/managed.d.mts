import type { Residence } from "@prism-shadow/EverMemoryArchive/actor";

export const residence: Readonly<Required<Pick<Residence, "Runtime" | "restore" | "port" | "readEpisodes">>>;
