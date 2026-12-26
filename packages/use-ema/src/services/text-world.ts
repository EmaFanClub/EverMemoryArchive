import { createConnection } from "node:net";
import { homedir } from "node:os";
import type { ActorPort } from "./actor-host.js";
import { join, resolve } from "node:path";
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import {
  actorBinding, actorDigest, readWorldState, type ActionReceipt, type WorldState,
} from "@prism-shadow/EverMemoryArchive";

export type Packet = { device?: unknown; delay?: unknown; ok?: unknown; frame?: unknown; stage?: unknown; id?: unknown; reason?: unknown };
export interface TextTurn {
  frame: WorldState;
  choose(id: string): Promise<ActionReceipt>;
}

// A private peer is derived solely from the installed Studio grant, never
// from a room flag, message, model decision, account identifier or URL.
type Owner = string | (() => ActorPort | undefined);
function endpoint(directory: string, project: string, home: Owner) {
  if (typeof home==="function") {
    const port=home();
    return project==="default_project" && port?.directory===resolve(directory) ? port : undefined;
  }
  if (process.platform === "win32" || project !== "default_project") return;
  const data = join(home, ".local", "share");
  const binding = actorBinding(directory, project, "studio:chat", join(data, "ema", "actor-spaces"));
  if (!binding) return;
  const { privateDir, source, key, persona } = binding;
  const path = join(privateDir, "experience.json");
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.size > 32768 || stat.nlink !== 1 || stat.uid !== process.getuid?.() ||
      (stat.mode & 0o077)) return;
  const snap = JSON.parse(readFileSync(path, "utf8"));
  if (snap?.v !== 1 || snap.actor !== persona || snap.source !== source || snap.space !== binding.space ||
      typeof snap.writer !== "string" || !/^ema-[a-z0-9-]{1,54}-life$/.test(snap.writer)) return;
  const root = join(data, snap.writer, "state");
  const pipe = join(root, "books.sock");
  if (actorDigest(root) !== source || realpathSync(root) !== root) return;
  const socket = lstatSync(pipe);
  if (!socket.isSocket() || socket.uid !== process.getuid?.() || (socket.mode & 0o077)) return;
  return { pipe, key, source };
}

type Peer = NonNullable<ReturnType<typeof endpoint>>;
function exchange(peer: Peer, body: object, timeout: number) {
  if (!("pipe" in peer)) return peer.world(body);
  return new Promise<Packet | undefined>((resolve) => {
    const socket = createConnection(peer.pipe);
    let input = "", sent = false;
    const timer = setTimeout(() => end(), timeout);
    function end(result?: Packet) {
      clearTimeout(timer);
      socket.destroy();
      resolve(result);
    }
    socket.on("error", () => end()).on("close", () => end());
    socket.setEncoding("utf8").on("data", (chunk) => {
      input += chunk;
      if (input.length > 32768) return end();
      if (!input.endsWith("\n")) return;
      if (!sent) {
        if (input !== "book-v1\n") return end();
        sent = true;
        input = "";
        socket.write(JSON.stringify({ ...body, key: peer.key, source: peer.source }) + "\n");
        return;
      }
      try { end(JSON.parse(input)); } catch { end(); }
    });
  });
}

/** On an old, unavailable or unbound host, ordinary chat stays ordinary.
 * A lost acknowledgement must never trigger an automatic second send. */
export async function openTextWorld(directory: string, project: string, turn: string,
                                    home: Owner = homedir()): Promise<TextTurn | undefined> {
  try {
    const peer = endpoint(directory, project, home);
    if (!peer) return;
    const packet = await exchange(peer, { op: "world.view" }, 450);
    if (packet?.ok !== true) return;
    const frame = readWorldState(packet.frame, Date.now());
    if (!frame) return;
    const { world, revision, at } = frame;
    const offered = new Set(frame.offers.map(o => o.id));
    let consumed = false;
    return { frame, async choose(id) {
      if (consumed || !offered.has(id)) return { world, stage:"rejected", reason:"unknown" };
      consumed = true;
      try {
        const current = endpoint(directory, project, home);
        if (!current || current.source !== peer.source || current.key !== peer.key ||
            ("pipe" in peer ? !("pipe" in current) || peer.pipe !== current.pipe : current!==peer))
          return { world, id, stage:"rejected", reason:"permission" };
        const selection = { id, world, revision, at, turn:actorDigest(JSON.stringify([peer.key,peer.source,turn])) };
        const ack = await exchange(current, { op:"world.choose", selection }, 1500);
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
    }};
  } catch { return; }
}

/** Existing writer, with a second route grant enforced on every transition.
 * No message, QQ id, address or credentials may cross this boundary. */
export async function useMedium(directory:string,source:string,session:{
  via:"phone"|"computer";phase:"opening"|"active"|"posted";token:string;route:string;since:number;
}, owner: Owner=homedir()) {
  const peer=endpoint(directory,"default_project",owner);
  if (!peer || source!==peer.source) throw Error("Device owner changed");
  const ack=await exchange(peer,{op:"world.device",session},2100);
  const view=ack?.device as {via:string;phase:string;begin:number;until:number;world:string}|undefined;
  if(ack?.ok!==true||!view||view.world!=="qqbot"||view.via!==session.via||view.phase!==session.phase||
     !Number.isSafeInteger(view.begin)||!Number.isSafeInteger(view.until)||view.until<=Date.now()||
     typeof ack.delay!=="number"||!Number.isSafeInteger(ack.delay)||ack.delay<0||ack.delay>3000)
    throw Error("Device unavailable");
  return {begin:view.begin,delay:ack.delay};
}
