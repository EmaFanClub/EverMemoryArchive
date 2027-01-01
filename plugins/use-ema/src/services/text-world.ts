import { resolve } from "node:path";
import { hash } from "node:crypto";
import { DEFAULT_PENGUIN_PROJECT_ID } from "@prism-shadow/ema-penguin/paths.js";
import { readWorldState, type WorldState } from "@prism-shadow/ema-world/world-state.js";
import type { ActionReceipt } from "@prism-shadow/ema-world/scene";
import type { World } from "@prism-shadow/ema-action";
import type { ActorPort } from "./actor-host.js";

export interface TextTurn {
  frame: WorldState;
  receipt?: ActionReceipt & { label?: string };
  room: World;
}

type Owner = () => ActorPort | undefined;

function hasWorld(peer: ActorPort | undefined): peer is ActorPort & Required<Pick<ActorPort,"world">> {
  return typeof peer?.world === "function";
}

/** Use only the bound actor's live port. A lost ACK never triggers a second send. */
export async function openTextWorld(directory: string, project: string, turn: string,
                                    owner: Owner): Promise<TextTurn | undefined> {
  try {
    if (project !== DEFAULT_PENGUIN_PROJECT_ID) return;
    const peer = owner();
    if (!hasWorld(peer) || peer.directory !== resolve(directory)) return;
    const packet = await peer.world({ op: "world.view" });
    if (packet?.ok !== true || owner() !== peer) return;
    const frame = readWorldState(packet.frame, Date.now());
    if (!frame) return;
    const { world, revision, at } = frame;
    let sent = false;
    const text: TextTurn = { frame, async room(action, args, check) {
      check();
      if (owner() !== peer) return { world, stage:"rejected", reason:"permission" };
      const { object } = args;
      if (Object.keys(args).some(key => key !== "object") ||
          object !== undefined && (action === undefined || typeof object !== "string" || !object)) return;
      if (action === undefined || action === "inspect") {
        const view = await peer.world({ op: "world.view", action: action ?? "describe", ...args });
        check();
        if (owner() !== peer || view?.ok !== true || !view.frame || typeof view.frame !== "object") return;
        // The room is still observable after this turn's single write, not writable again.
        const progress = sent && { verbs: [], receipt: text.receipt };
        if (action === undefined || object) {
          if (!progress) return view.frame;
          return { ...(object ? view.frame : { description: "inspect 查看房间或指定物件的当前状态。" }), ...progress };
        }
        const current = readWorldState(view.frame, Date.now());
        if (current) return { self: current.self, objects: current.objects, last: current.last, ...progress };
        return;
      }
      if (sent) return { world, stage:"rejected", reason:"expired" };
      sent = true;
      const id = object ? action + "." + object : action;
      const selection = { action, ...args, world, revision, at, turn: hash("sha256", JSON.stringify([peer.key,peer.source,turn])) };
      try {
        const ack = await peer.world({ op:"world.act", selection });
        if (ack?.ok === true && ack.id === id &&
            (ack.stage === "completed" || ack.stage === "cancelled" || ack.stage === "started"))
          return text.receipt = { world, id, stage:ack.stage, label:typeof ack.label === "string" ? ack.label : undefined };
        if (ack?.ok === false) {
          const reason = ack.reason === "expired" ? "expired" : ack.reason === "unbound" ? "permission"
            : ack.reason === "failed" ? "failed" : ack.reason === "unavailable" ? "unknown" : "changed";
          return text.receipt = { world, stage:"rejected", reason };
        }
      } catch { /* a missing ACK is not a negative receipt */ }
      return text.receipt = { world, id, stage:"failed", reason:"unconfirmed" };
    }};
    return text;
  } catch { return; }
}
