import { HD0World } from "../../ema/runtime/hd0/world.mjs";
import type { OpenScene } from "../src/world-client.js";

// Use the actual child adapter with a controllable clock, not a second simulator.
export const openScene: OpenScene = async (home, saved, onFrame) => {
  const hd0 = new HD0World(async (_, frame) => onFrame(frame));
  const { frame } = await hd0.request(1, { op:"open", home, saved:structuredClone(saved) });
  return {
    frame: structuredClone(frame!),
    send: async input => structuredClone(await hd0.request(1, structuredClone(input))),
    close: async () => hd0.dispose(),
  };
};
