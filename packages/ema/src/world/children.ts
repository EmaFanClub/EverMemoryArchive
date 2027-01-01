import { fork } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import type { RoomPort } from "@prism-shadow/ema-world/scene";
import type { WorldProcess } from "./world-client.js";
import type { RoomLaunch } from "./contract.js";
import { DEFAULT_PENGUIN_PROJECT_ID } from "@prism-shadow/ema-penguin/paths.js";

/** One owner per child. The IPC connection is also the child's parent-liveness signal. */
export function ownChild(entry: string | URL, { args = [], env, cwd, stderr }: {
  args?: string[]; env: NodeJS.ProcessEnv; cwd?: string; stderr: "inherit" | "ignore";
}) {
  const child = fork(entry, args, {
    cwd,
    env,
    execArgv: [],
    detached: false,
    windowsHide: true,
    stdio: ["ignore", "ignore", stderr, "ipc"],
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
      // A stuck adapter cannot hold its owner open after shutdown.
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
  receipt?: (body:unknown, onMotion?:(m:object)=>void)=>Promise<{version:number; turnId:string}>): BoundRoom | undefined {
  const actor=actors.port(id);
  if (!canVisit(actor)) return;
  const current = () => {
    if (actors.port(id)!==actor) throw Error("Room actor offline");
    return actor;
  };
  return {
    open:peer=>current().open(peer),
    watch:deliver=>current().watch(deliver),
    chat:receipt ? async (words, scene, turnId, lookup, onMotion) => {
      current();
      const body={id, projectId:DEFAULT_PENGUIN_PROJECT_ID, turnId, op:lookup?"status":"send",
        ...(!lookup && {message:words, room:scene})};
      const result=await receipt(body, onMotion && (m=>{
        if (actors.port(id)===actor) onMotion(m);
      }));
      current();
      if (result?.version!==1 || result.turnId!==turnId) throw Error("Room chat receipt");
      return result;
    } : undefined,
  };
}

/** A device has one paired Room. Share readiness, never an authenticated frame ticket. */
export class RoomProcess {
  private active?: { port: number; binding: string; ready: Promise<ReturnType<typeof ownChild>> };
  private lease?: ReturnType<typeof ownChild>;
  private closed = false;

  constructor(private readonly world: Pick<WorldProcess, "bindRoom" | "residence"> & { stopped?: AbortSignal },
              private readonly resident?:(id:string)=>BoundRoom | undefined) {
    // A failed World cannot leave a viewer connected to an obsolete residence.
    if (world.stopped?.aborted) this.closed = true;
    else world.stopped?.addEventListener("abort", this.dispose, { once: true });
  }

  readonly matches = (id: string) => !this.closed && !!id && id === this.world.residence;
  readonly start: RoomLaunch = (plan, port) => this.open(plan, port, this.matches(plan.residence));
  // Other viewers may still visit a remote home, but never select a local actor or weather grant.
  readonly remote: RoomLaunch = (plan, port) => this.open(plan, port, false);

  private async open(plan: Parameters<RoomLaunch>[0], port: number, matches: boolean) {
    if (this.closed) throw Error("room start");
    // A second ticket may share readiness, never change the fork's actor or grants.
    const { EMA_ROOM_ACTOR, EMA_ROOM_LOCAL, EMA_ROOM_VISIT_FILE } = plan.env;
    const binding = JSON.stringify([plan.args, EMA_ROOM_ACTOR, EMA_ROOM_LOCAL, EMA_ROOM_VISIT_FILE, plan.residence, plan.reality, matches]);
    if (!this.active) {
      const ready = this.launch(plan, port, matches);
      this.active = { port, binding, ready };
      const clear = () => { this.active = this.lease = undefined; };
      void ready.then(lease => lease.closed.then(clear), clear);
    }
    if (this.active.port !== port || this.active.binding !== binding) throw Error("room start");
    const lease = await this.active.ready;
    if (this.closed || !lease.child.connected) throw Error("room start");
  }

  private async launch({ args: [entry, ...args], cwd, env, reality }: Parameters<RoomLaunch>[0], port: number, matches: boolean) {
    // A remote pair stays remote. Only an owner-provisioned @actor selects
    // this plugin's archive; neither the web viewer nor a reply supplies an id.
    const local=args[0]==="--host" && args[1]==="@actor";
    const actor=local && matches && env.EMA_ROOM_LOCAL==="1" && env.EMA_ROOM_ACTOR ? this.resident?.(env.EMA_ROOM_ACTOR) : undefined;
    if (local && !actor) throw Error("Room actor offline");
    // Don't launch against or send a pairing challenge to an externally held port.
    {
      await using check = createServer(socket => socket.destroy());
      await once(check.listen(port, "127.0.0.1"), "listening");
    }
    if (this.closed) throw Error("room start");
    const lease = this.lease = ownChild(entry, {args, env, cwd, stderr: "ignore"});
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

  readonly dispose = () => {
    this.closed = true;
    this.world.stopped?.removeEventListener("abort", this.dispose);
    return this.lease?.dispose() ?? this.active?.ready.then(() => {}, () => {});
  };
}
