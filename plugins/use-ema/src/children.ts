import { fork } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import type { RoomPort } from "@prism-shadow/EverMemoryArchive/actor";
import type { WorldProcess } from "./world-client.js";
import type { RoomLaunch } from "./world-contract.js";
import type { Hono } from "hono";

/** One owner per child. The IPC connection is also the child's parent-liveness signal. */
export function ownChild(entry: string | URL, args: string[] = [], env?: NodeJS.ProcessEnv, cwd?: string) {
  const child = fork(entry, args, {
    cwd,
    env: env ?? { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
    execArgv: [],
    detached: false,
    windowsHide: true,
    stdio: ["ignore", "ignore", env ? "ignore" : "inherit", "ipc"],
    serialization: "advanced",
  });
  let stopping = false;
  // On Windows fork() may emit only exit after the IPC pipe is disconnected.
  const closed = new Promise<void>(resolve => {
    child.once("exit", () => resolve());
    child.on("error", () => {
      if (!child.pid) resolve(); // A failed spawn has no exit event.
      dispose();
    });
  });
  function dispose() {
    if (!stopping) {
      stopping = true;
      if (child.connected) child.disconnect();
      // A stuck adapter cannot keep Penguin running after plugin unload.
      const timer = setTimeout(() => child.kill("SIGKILL"), 5000);
      void closed.then(() => clearTimeout(timer));
    }
    return closed;
  }
  child.once("disconnect", dispose);
  return { child, closed, dispose };
}

export interface BoundRoom extends RoomPort {
  chat?(words:string, scene:object | undefined, turnId:string, lookup:boolean, onMotion?:(m:object)=>void):Promise<unknown>;
}

export function canVisit(port: Partial<RoomPort> | undefined): port is RoomPort {
  return typeof port?.open === "function" && typeof port.watch === "function";
}

export function pairedRoom(id: string, actors: {port(id:string): Partial<RoomPort> | undefined},
  routes?: Pick<Hono,"request">): BoundRoom | undefined {
  const actor=actors.port(id);
  if (!canVisit(actor)) return;
  const current = () => {
    if (actors.port(id)!==actor) throw Error("Room actor offline");
    return actor;
  };
  return {
    open:peer=>current().open(peer),
    watch:deliver=>current().watch(deliver),
    chat:routes ? async (words, scene, turnId, lookup, onMotion) => {
      current();
      const body={id, projectId:"default_project", turnId, op:lookup?"status":"send",
        ...(!lookup && {message:words, room:scene})};
      const res=await routes.request("/persona/chat/receipt", {
        method:"POST", headers:{"content-type":"application/json"}, body:JSON.stringify(body),
      }, onMotion && {onMotion:(m:object)=>{
        if (actors.port(id)===actor) onMotion(m);
      }});
      const result = await res.json() as {version?:number; turnId?:string};
      current();
      if (!res.ok || result.version!==1 || result.turnId!==turnId) throw Error("Room chat receipt");
      return result;
    } : undefined,
  };
}

/** A device has one paired Room. Share readiness, never an authenticated frame ticket. */
export class RoomProcess {
  private active?: { port: number; binding: string; ready: Promise<ReturnType<typeof ownChild>> };
  private lease?: ReturnType<typeof ownChild>;
  private closed = false;

  constructor(private readonly world: Pick<WorldProcess, "bindRoom" | "residence">,
              private readonly resident?:(id:string)=>BoundRoom | undefined) {}

  readonly start: RoomLaunch = async (plan, port) => {
    if (this.closed) throw Error("room start");
    // A second ticket may share readiness, never change the fork's actor or grants.
    const { EMA_ROOM_ACTOR, EMA_ROOM_LOCAL, EMA_ROOM_VISIT_FILE } = plan.env;
    const binding = JSON.stringify([plan.args, EMA_ROOM_ACTOR, EMA_ROOM_LOCAL, EMA_ROOM_VISIT_FILE, plan.residence, plan.reality]);
    if (!this.active) {
      const ready = this.launch(plan, port);
      this.active = { port, binding, ready };
      const clear = () => { this.active = this.lease = undefined; };
      void ready.then(lease => lease.closed.then(clear), clear);
    }
    if (this.active.port !== port || this.active.binding !== binding) throw Error("room start");
    await this.active.ready;
  };

  private async launch({ args: [entry, ...args], cwd, env, residence, reality }: Parameters<RoomLaunch>[0], port: number) {
    // A remote pair stays remote. Only an owner-provisioned @actor selects
    // this plugin's archive; neither the web viewer nor a reply supplies an id.
    const local=args[0]==="--host" && args[1]==="@actor";
    const matches = !!residence && residence === this.world.residence;
    const actor=local && matches && env.EMA_ROOM_LOCAL==="1" && env.EMA_ROOM_ACTOR ? this.resident?.(env.EMA_ROOM_ACTOR) : undefined;
    if (local && !actor) throw Error("Room actor offline");
    // Don't launch against or send a pairing challenge to an externally held port.
    {
      await using check = createServer(socket => socket.destroy());
      await once(check.listen(port, "127.0.0.1"), "listening");
    }
    if (this.closed) throw Error("room start");
    const lease = this.lease = ownChild(entry, args, env, cwd);
    const { child } = lease;
    try {
      const [ack] = await Promise.race([
        once(child, "message", { signal: AbortSignal.timeout(35000) }),
        lease.closed.then(() => []),
      ]);
      if (ack?.type !== "ema-room-ready" || ack.port !== port || !child.connected || this.closed)
        throw Error("room start");
      if (actor || reality) this.world.bindRoom(child, matches ? reality : undefined, actor);
      return lease;
    } catch {
      await lease.dispose();
      throw Error("room start");
    }
  }

  dispose() {
    this.closed = true;
    return this.lease?.dispose() ?? this.active?.ready.then(() => {}, () => {});
  }
}
