import { HD0World } from "../../ema-world-room-hd0/runtime/world.mjs";
import { chat } from "../../ema-world-room-hd0/src/room-turn.js";
import { ActorActions } from "../src/services/actor-actions.js";
import { residence } from "../../ema-world-room-hd0/resident/managed.mjs";
import type { ActorHost } from "../src/services/actor-host.js";
import type { OpenScene } from "../src/world-client.js";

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
  const actions = new ActorActions();
  actions.mounted = id => id === hd0.id;
  return { residence:hd0, actions, port:()=>undefined, space:()=>undefined, status:()=>({state:"unmanaged" as const}) };
}
export const { readEpisodes } = residence;
export function withHD0(host: ActorHost) {
  host.residence = hd0;
  return host;
}
