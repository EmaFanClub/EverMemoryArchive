import { HD0World } from "../../ema-world-room-hd0/runtime/world.mjs";
import { chat } from "../../ema-world-room-hd0/src/room-turn.js";
import { ActorMcp } from "@prism-shadow/ema-actor/mcp.js";
import { residence } from "../../ema-world-room-hd0/resident/managed.mjs";
import type { ActorHost } from "@prism-shadow/EverMemoryArchive/actors/actor-host";
import type { OpenScene } from "@prism-shadow/EverMemoryArchive/world/world-client";

// Use the actual child adapter with a controllable clock, not a second simulator.
export const openScene: OpenScene = async (home, saved, onFrame, offline) => {
  const hd0 = new HD0World(async (_, frame) => frame ? onFrame(frame) : offline());
  const { frame } = await hd0.request(1, { op:"open", home, saved:structuredClone(saved) });
  return {
    frame: structuredClone(frame!),
    send: async input => structuredClone(await hd0.request(1, structuredClone(input))),
    close: async () => hd0.dispose(),
  };
};

export const hd0 = { id:"hd0", code:{...residence,chat}, openScene };
export function mountedHD0() {
  return { residence:hd0, mcp:new ActorMcp(), mounted:(id:string)=>id===hd0.id,
    port:()=>undefined, managed:()=>undefined, status:()=>({state:"unmanaged" as const}) };
}
export const { readEpisodes } = residence;
export function withHD0(host: ActorHost) {
  host.residence = hd0;
  return host;
}
