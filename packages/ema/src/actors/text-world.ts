import { resolve } from "node:path";
import { hash } from "node:crypto";
import { DEFAULT_PENGUIN_PROJECT_ID } from "@prism-shadow/ema-penguin/paths.js";
import { openWorldTurn } from "@prism-shadow/ema-world/world-state.js";
import type { ActorPort } from "./actor-host.js";

/** Resolve a live, local owner, never a detached snapshot. */
export async function openTextWorld(directory: string, project: string, turn: string,
  owner: () => ActorPort | undefined): ReturnType<typeof openWorldTurn> {
  try {
    if (project !== DEFAULT_PENGUIN_PROJECT_ID) return;
    const peer = owner();
    if (typeof peer?.world !== "function" || peer.directory !== resolve(directory)) return;
    const id = hash("sha256", JSON.stringify([peer.key, peer.source, turn]));
    return await openWorldTurn(id, packet => peer.world!(packet), () => owner() === peer);
  } catch { return; }
}
