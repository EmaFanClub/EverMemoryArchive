import { resolve } from "node:path";
import { actorDigest, DEFAULT_PENGUIN_PROJECT_ID, readWorldState, type ActionReceipt, type WorldState } from "@prism-shadow/EverMemoryArchive";
import type { ActorPort } from "./actor-host.js";

export interface TextTurn {
  frame: WorldState;
  receipt?: ActionReceipt & { label: string };
  choose(id: string): Promise<ActionReceipt>;
}

type Owner = () => ActorPort | undefined;

/** Use only the bound actor's live port. A lost ACK never triggers a second send. */
export async function openTextWorld(directory: string, project: string, turn: string,
                                    owner: Owner): Promise<TextTurn | undefined> {
  try {
    if (project !== DEFAULT_PENGUIN_PROJECT_ID) return;
    const peer = owner();
    if (!peer || peer.directory !== resolve(directory)) return;
    const packet = await peer.world({ op: "world.view" });
    if (packet?.ok !== true || owner() !== peer) return;
    const frame = readWorldState(packet.frame, Date.now());
    if (!frame) return;
    const { world, revision, at } = frame;
    const offered = new Map(frame.offers.map(o => [o.id, o.label]));
    const action: TextTurn = { frame, async choose(id) {
      const label = offered.get(id);
      if (label === undefined) return { world, stage:"rejected", reason:"unknown" };
      offered.clear();
      const receipt = await select(id);
      action.receipt = { ...receipt, label };
      return receipt;
    }};
    const select = async (id: string): Promise<ActionReceipt> => {
      try {
        if (owner() !== peer) return { world, id, stage:"rejected", reason:"permission" };
        const selection = { id, world, revision, at, turn:actorDigest(JSON.stringify([peer.key,peer.source,turn])) };
        const ack = await peer.world({ op:"world.choose", selection });
        if (ack?.ok === true && ack.id === id &&
            (ack.stage === "completed" || ack.stage === "cancelled" || ack.stage === "started"))
          return { world, id, stage:ack.stage };
        if (ack?.ok === false) {
          const reason = ack.reason === "expired" ? "expired" : ack.reason === "unbound" ? "permission"
            : ack.reason === "failed" ? "failed" : "changed";
          return { world, id, stage:"rejected", reason };
        }
      } catch { /* a missing ACK is not a negative receipt */ }
      return { world, id, stage:"failed", reason:"unconfirmed" };
    };
    return action;
  } catch { return; }
}

/** Existing writer, with a second route grant enforced on every transition.
 * No message, QQ id, address or credentials may cross this boundary. */
export async function useMedium(directory:string,source:string,session:{
  via:"phone"|"computer";phase:"opening"|"active"|"posted";token:string;route:string;since:number;
}, owner: Owner) {
  const peer=owner();
  if (!peer || peer.directory!==resolve(directory) || source!==peer.source) throw Error("Device owner changed");
  const ack=await peer.world({op:"world.device",session});
  const view=ack?.device as {via:string;phase:string;begin:number;until:number;world:string}|undefined;
  if(owner()!==peer||ack?.ok!==true||!view||view.world!=="qqbot"||view.via!==session.via||view.phase!==session.phase||
     !Number.isSafeInteger(view.begin)||!Number.isSafeInteger(view.until)||view.until<=Date.now()||
     typeof ack.delay!=="number"||!Number.isSafeInteger(ack.delay)||ack.delay<0||ack.delay>3000)
    throw Error("Device unavailable");
  // Only the same live owner and token can release an unfinished attempt.
  // A lost connection leaves the bounded World lease to expire; never retry.
  const cancel=async()=>{
    try {
      if(owner()===peer) await peer.world({op:"world.device",session:{...session,phase:"cancelled"}});
    } catch { /* The original transport result is authoritative. */ }
  };
  return {begin:view.begin,delay:ack.delay,cancel};
}
