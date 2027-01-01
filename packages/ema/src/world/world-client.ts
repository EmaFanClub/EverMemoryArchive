import type { ChildProcess } from "node:child_process";
import type { IncomingMessage } from "node:http";
import type { Socket } from "node:net";
import { SimpleEmaRouter } from "@prism-shadow/ema-world/router.js";
import type { ContextHandle, EmaInput, ResponseAction } from "@prism-shadow/ema-world/interfaces.js";
import type { RoomSession } from "@prism-shadow/ema-world/scene";
import type { Inbox } from "../inbox/inbox.js";
import { ownChild, type BoundRoom } from "./children.js";
import { worldFetch } from "./world-http.js";
import { connect, type Call, type Handlers } from "@prism-shadow/ema-world/fork-ipc.js";
import type { HostCalls, InstalledWorld, WorldBoot, WorldCalls, WorldOwner } from "./world-ipc.js";
import type { LocalWorld } from "./contract.js";

export type OpenScene = (
  home: string, saved: object | undefined, onFrame: (frame: object) => void, offline: () => void,
) => Promise<{
  frame: object;
  send(input: object): Promise<{ value?: unknown; frame?: object }>;
  close(): Promise<void>;
}>;

export type WorldClient = Pick<WorldProcess, "router" | "mounted" | "inspect" | "bind" | "enrich" | "access" | "local" | "action" | "checkProactiveOutboundBrake">;

/** One EMA application owns one World child and the live Actor callbacks. */
export class WorldProcess {
  readonly router = new SimpleEmaRouter();
  private readonly lifetime = new AbortController();
  readonly stopped = this.lifetime.signal;
  /** Parent-only bindings stay available for configuration even when the child is offline. */
  local?: (id: string) => LocalWorld | undefined;
  checkProactiveOutboundBrake?: Inbox["checkProactiveOutboundBrake"];
  private worlds = new Map<string, InstalledWorld>();
  get mounted(): ReadonlyMap<string, InstalledWorld> { return this.worlds; }
  private residenceId?: string;
  get residence() { return this.residenceId; }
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

  async start({ entry, ...options }: Omit<WorldBoot, "hostRoutes"> & { entry: URL },
    inbox: Pick<Inbox, "dispatchToCompanion" | "enrichPendingMessage" | "perceptionFor" | "checkProactiveOutboundBrake">) {
    if (this.process || this.stopped.aborted) throw Error("World already started");
    this.checkProactiveOutboundBrake = inbox.checkProactiveOutboundBrake;
    const lease = this.process = ownChild(entry, {
      stderr: "inherit",
      env: {
        ...process.env, ELECTRON_RUN_AS_NODE: "1",
        EMA_PENGUIN_DATA_ROOT: options.dataRoot,
      },
    });
    const { child } = lease;
    const { receipts } = this;
    const actions = new Map<number, ResponseAction>();
    let sequence = 0;
    const host = {
      physical: (world, id, frame) => {
        if (!this.residenceId || world !== this.residenceId) return;
        const home = this.scenes.get(id);
        if (!frame) {
          this.scenes.delete(id);
          return home?.offline();
        }
        home?.onFrame(frame);
      },
      dispatch: inbox.dispatchToCompanion,
      media: inbox.enrichPendingMessage,
      observe(id, ref, notice) {
        const handle = inbox.perceptionFor(id).observe(notice);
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
      available: (id, channel) => inbox.perceptionFor(id).available(channel),
      async prepare(id, channel, passive, via) {
        const action: ResponseAction = await inbox.perceptionFor(id).prepare(channel, passive, via);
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
    const call = this.call = connect<WorldCalls>(child, host, undefined, () => {
      this.lifetime.abort();
      this.worlds.clear();
      if (this.residenceId) for (const id of this.scenes.keys()) host.physical(this.residenceId, id, null);
      this.residenceId = undefined;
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
      const { residence } = options;
      const mounted = await call("boot", { ...options, hostRoutes });
      if (!child.connected) throw Error("World offline");
      this.worlds = mounted;
      if (residence && mounted.has(residence) && options.entries.some(entry => entry.worldId === residence))
        this.residenceId = residence;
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

  action(id: string, actor: string) {
    if (!this.worlds.get(id)?.actions) return;
    return (action?: string) => this.call("act", id, actor, action);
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
    if (!this.residenceId) throw Error("residence_missing");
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
    // The resident replaces its previous page synchronously inside open().
    let page: { client: string; session: RoomSession } | undefined;
    function leave(client: string, reason?: string) {
      if (page?.client !== client) return false;
      const { session } = page;
      page = undefined;
      session.close(reason);
      return true;
    }
    function disconnect(client: string, reason?: string) {
      if (leave(client, reason)) void send("deliver", client, null, reason).catch(() => {});
    }

    // One public source per fork, acquired only while it has viewers.
    type Feed = { id: number; cancel?: () => void };
    let feed: Feed | undefined;
    function unwatch(current: Feed) {
      if (feed!==current) return;
      feed=undefined;
      current.cancel?.();
    }
    const chat = actor?.chat;
    // A remote viewer can be paired without a matching local residence.
    // Acknowledge its weather calls without borrowing another home's grant.
    const reality = (fields?: string[]) => installation
      ? this.call("reality", installation, fields)
      : { connected: false, permissions: {}, data: {} };
    const send=connect<{
      project(id:number,frame:object):void;
      deliver(client:string, frame:object|null, reason?:string):void;
      motion(turnId:string,m:object,nonce:string):boolean;
    }>(child, {
      read: () => reality(),
      request: reality,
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
        open(client: string) {
          if (!child.connected || page?.client === client) throw Error("Room unavailable");
          const session = actor.open({
            client,
            send(frame) {
              if (page?.client !== client || !child.connected) return false;
              void send("deliver", client, frame).catch(() => disconnect(client));
              return true;
            },
            close: reason => disconnect(client, reason),
          });
          page = { client, session };
        },
        event(client: string, frame: object) {
          if (page?.client !== client) return false;
          void page.session.onEvent(frame);
          return page?.client === client;
        },
        leave,
      }),
      ...(chat && {
        // A receipt id can be retried. This nonce belongs to one open call on this fork.
        chat:(words,scene,id,lookup,nonce):Promise<unknown> => chat(words,scene,id,lookup,
          !lookup && typeof nonce==="string" && nonce.length===36 ? motion=>{
            void send("motion",id,motion,nonce).catch(()=>{});
          } : undefined),
      }),
    }, undefined, () => {
      if (page) leave(page.client);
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

  dispose() {
    this.lifetime.abort();
    return this.process?.dispose();
  }
}
