import type {ConversationVisualPart, ConversationVisualPorts} from "@prism-shadow/EverMemoryArchive/world-sdk";
export const roomEntities: Readonly<Record<string, {name:string;kind:string}>>;
export const details: readonly string[];
export const visualDigest: ConversationVisualPorts["digest"];
export function bindLens(actor:string, service:string, directory:string):
  | (Pick<ConversationVisualPorts, "hold" | "settle"> & {
    current():boolean;
    frame(input:unknown): ConversationVisualPart | undefined;
    close():void;
  }) | undefined;
