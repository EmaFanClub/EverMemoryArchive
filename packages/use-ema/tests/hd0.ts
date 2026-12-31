import { HD0World } from "../../ema-world-room-hd0/runtime/world.mjs";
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
