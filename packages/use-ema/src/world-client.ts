import type { ChildProcess } from "node:child_process";
import type { IncomingMessage } from "node:http";
import type { Socket } from "node:net";
import { SimpleEmaRouter, type ContextHandle, type EmaInput, type ResponseAction } from "@prism-shadow/EverMemoryArchive";
import type { RoomSession } from "../../ema/runtime/actor/managed.mjs";
import { roomEvent } from "../../ema/runtime/actor/protocol.mjs";
import type { CompanionRuntime } from "./services/companion-runtime.js";
import { ownChild, type BoundRoom } from "./children.js";
import type { RoomMotion } from "./services/room-turn.js";
import { worldFetch } from "./world-http.js";
import { connect, type Call, type Handlers } from "./fork-ipc.js";
import type { HostCalls, InstalledWorld, WorldBoot, WorldCalls, WorldOwner } from "./world-ipc.js";

export type OpenScene = (
  home: string, saved: object | undefined, onFrame: (frame: object) => void, offline: () => void,
) => Promise<{
  frame: object;
  send(input: object): Promise<{ value?: unknown; frame?: object }>;
  close(): Promise<void>;
}>;

export type WorldClient = Pick<WorldProcess, "router" | "mounted" | "inspect" | "bind" | "enrich" | "access">;

// Windows may emit only exit. A late second signal must not detach a replacement Room.
function onOffline(child: ChildProcess, release: () => void) {
  const close = () => {
    child.off("disconnect", close).off("exit", close).off("error", close);
    release();
  };
  child.once("disconnect", close).once("exit", close).once("error", close);
  if (!child.connected) close();
}

/** UseEma owns the child and the live Actor callbacks, never a second Hub or adapter. */
export class WorldProcess {
  readonly router = new SimpleEmaRouter();
  private worlds = new Map<string, InstalledWorld>();
  get mounted(): ReadonlyMap<string, InstalledWorld> { return this.worlds; }
  readonly access = {
    list: () => this.call("listAccess"),
    decide: (...args: Parameters<WorldCalls["decide"]>) => this.call("decide", ...args),
  };
  private process?: ReturnType<typeof ownChild>;
  private nextScene = 0;
  private readonly scenes = new Map<number, {onFrame(frame: object): void; offline(): void}>();
  private readonly receipts = new Map<number, ContextHandle>();
  private call!: Call<WorldCalls>;
  private fetch!: ReturnType<typeof worldFetch>;

  async start(options: Omit<WorldBoot, "hostRoutes">, companion: CompanionRuntime) {
    if (this.process) throw Error("World already started");
    const lease = this.process = ownChild(new URL("../dist/world-main.js", import.meta.url));
    const { child } = lease;
    const { receipts } = this;
    const actions = new Map<number, ResponseAction>();
    let sequence = 0;
    const host = {
      physical: (id, frame) => {
        const home = this.scenes.get(id);
        if (!frame) {
          this.scenes.delete(id);
          return home?.offline();
        }
        home?.onFrame(frame);
      },
      dispatch: companion.dispatchToCompanion,
      media: companion.enrichPendingMessage,
      observe(id, ref, notice) {
        const handle = companion.perceptionFor(id).observe(notice);
        if (!handle) return false;
        receipts.set(ref, handle);
        return true;
      },
      drop(ref, superseded) {
        const handle = receipts.get(ref);
        receipts.delete(ref);
        if (superseded) handle?.supersede();
        else handle?.release?.();
      },
      available: (id, channel) => companion.perceptionFor(id).available(channel),
      async prepare(id, channel, passive, via) {
        const action: ResponseAction = await companion.perceptionFor(id).prepare(channel, passive, via);
        const ref = ++sequence;
        if (child.connected) actions.set(ref, action);
        else action.cancel?.();
        return ref;
      },
      valid: ref => actions.get(ref)?.valid() ?? false,
      finish(ref, posted) {
        const action = actions.get(ref);
        actions.delete(ref);
        if (posted) return action?.posted();
        action?.cancel?.();
      },
    } satisfies Handlers<HostCalls>;
    const call = this.call = connect<WorldCalls>(child, host);
    onOffline(child, () => {
      this.worlds.clear();
      for (const id of this.scenes.keys()) host.physical(id, null);
      for (const ref of receipts.keys()) host.drop(ref, false);
      for (const ref of actions.keys()) host.finish(ref, false);
    });
    this.fetch = worldFetch(call);
    // Registered cognitive/memory routes run here. Hono dispatches only unmatched paths to World.
    this.router.app.notFound(c => child.connected
      ? this.fetch(c.req.raw)
      : c.json({ error: "World offline", ...(c.req.method === "POST" && c.req.path.endsWith("/actions/message.post")
        && { ok: false, blocked: true }) }, 503));
    const timeout = setTimeout(() => void lease.dispose(), 35000);
    try {
      const hostRoutes = this.router.listRoutes().map(r => ({ ...r, worldName: "UseEma" }));
      const mounted = await call("boot", { ...options, hostRoutes });
      if (!child.connected) throw Error("World offline");
      this.worlds = mounted;
    } catch (error) {
      await lease.dispose();
      throw error;
    } finally { clearTimeout(timeout); }
  }

  inspect(id: string) {
    return this.worlds.get(id)?.setup ? this.call("inspect", id) : undefined;
  }

  bind(id: string, actor: string | null) {
    return this.call("bind", id, actor);
  }

  async enrich(id: string, input: readonly EmaInput[]) {
    if (!this.worlds.get(id)?.enrich) return;
    const { batch, links } = await this.call("enrich", id, input);
    for (const [line, ref] of links) this.receipts.get(ref)?.bind(line);
    return batch;
  }

  /** The binding and storage location come only from the owner's archive.
   * A reopened actor gets a new handle: late frames cannot enter a new turn. */
  readonly openScene: OpenScene = async (home, saved, onFrame, offline) => {
    const id = ++this.nextScene;
    this.scenes.set(id, { onFrame, offline });
    const close = async () => {
      if (this.scenes.delete(id)) await this.call("scene", id, { op:"close" });
    };
    try {
      const { frame } = await this.call("scene", id, { op:"open", home, saved });
      if (!frame || !this.scenes.has(id)) throw Error("disconnected");
      return { frame, close, send: async input => {
        if (!this.scenes.has(id)) throw Error("disconnected");
        return this.call("scene", id, input);
      }};
    } catch (error) {
      await close().catch(() => {});
      throw error;
    }
  };

  /** One channel for the paired viewer. The two grants are independent. */
  bindRoom(child: ChildProcess, installation?: string, actor?: BoundRoom) {
    // The paired server assigns client on open; a browser frame never supplies it.
    // The map belongs to this fork. An undefined entry is still opening.
    const sessions = new Map<string, RoomSession | undefined>();
    function leave(client: string, reason?: string) {
      const session = sessions.get(client);
      sessions.delete(client);
      session?.close(reason);
    }
    function disconnect(client: string, reason?: string) {
      if (!sessions.has(client)) return;
      leave(client, reason);
      void send("deliver", client, null, reason).catch(() => {});
    }

    // One public source per fork, acquired only while it has viewers.
    type Feed = { id: number; cancel?: () => void };
    let feed: Feed | undefined;
    function unwatch(current: Feed) {
      if (feed!==current) return;
      feed=undefined;
      current.cancel?.();
    }
    const send=connect<{
      project(id:number,frame:object):void;
      deliver(client:string, frame:object|null, reason?:string):void;
      motion(turnId:string,m:RoomMotion,nonce:string):boolean;
    }>(child, {
      ...(installation && {
        read: () => this.call("reality", installation),
        request: (fields: string[]) => this.call("reality", installation, fields),
      }),
      ...(actor && {
        watch(id:number) {
          if (!child.connected || !Number.isSafeInteger(id) || feed) throw Error("Room unavailable");
          const current:Feed=feed={id};
          // A retired actor cannot be rebound by the old fork. A normal
          // last-viewer cancellation releases only the projection.
          const retired=()=>{ if (feed===current && child.connected) child.disconnect(); };
          try {
            current.cancel=actor.watch(frame=>{
              if (feed!==current) return;
              if (frame===null) return retired();
              void send("project",id,frame).catch(retired);
            });
            if (feed!==current) current.cancel();
          } catch (error) {
            retired();
            throw error;
          }
        },
        unwatch(id:number) {
          if (feed && feed.id===id) unwatch(feed);
        },
        async open(client: string) {
          if (!child.connected || sessions.has(client)) throw Error("Room unavailable");
          sessions.set(client, undefined);
          try {
            const session = await actor.open({
              client,
              send(frame) {
                if (!sessions.has(client) || !child.connected) return false;
                void send("deliver", client, frame).catch(() => disconnect(client));
                return true;
              },
              close: reason => disconnect(client, reason),
            });
            if (sessions.has(client)) sessions.set(client, session);
            else session.close();
          } catch (error) {
            sessions.delete(client);
            throw error;
          }
        },
        event(client: string, frame: object) {
          const session = sessions.get(client);
          if (!session) return false;
          roomEvent(session, frame, () => disconnect(client));
          return sessions.has(client);
        },
        leave,
        // A receipt id can be retried. This nonce belongs to one open call on this fork.
        chat:(words,scene,id,lookup,nonce):Promise<unknown> => actor.chat(words,scene,id,lookup,
          !lookup && typeof nonce==="string" && nonce.length===36 ? motion=>{
            void send("motion",id,motion,nonce).catch(()=>{});
          } : undefined),
      }),
    });
    onOffline(child, () => {
      for (const client of sessions.keys()) leave(client);
      if (feed) unwatch(feed);
      if (installation) void this.call("leaveRoom").catch(() => {});
    });
  }

  readonly releaseActor = async (persona: string, instance: string) => {
    if (this.process?.child.connected) await this.call("releaseActor", persona, instance);
  };

  ownerRequest(owner: WorldOwner, req: Request) {
    return this.process?.child.connected && (owner === "actor" || this.worlds.has(owner.world))
      ? this.fetch(req, owner) : Promise.resolve(new Response(null, { status: 503 }));
  }

  handleUpgrade(req: IncomingMessage, socket: Socket, head: Buffer) {
    const child = this.process?.child;
    if (!this.worlds.get("qqbot")?.upgrade || !child?.connected || req.url?.split("?")[0] !== "/world/qqbot/observer/ws") return false;
    socket.pause();
    try {
      child.send({ upgrade: { url: req.url, headers: req.headers, head } }, socket, error => {
        if (error) socket.destroy();
      });
    } catch { socket.destroy(); }
    return true;
  }

  dispose() { return this.process?.dispose(); }
}
