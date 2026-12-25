import { fork } from "node:child_process";
import type { RoomLaunch } from "./world-contract.js";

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
    child.once("error", () => { if (!child.pid) resolve(); });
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
  child.on("error", dispose);
  return { child, closed, dispose };
}

/** A device has one paired Room. Share readiness, never an authenticated frame ticket. */
export class RoomProcess {
  private active?: { port: number; ready: Promise<void>; dispose: () => Promise<void> };
  private closed = false;

  readonly start: RoomLaunch = async ({ args: [entry, ...args], cwd, env }, port) => {
    if (this.closed) throw Error("room start");
    if (this.active) {
      if (this.active.port !== port) throw Error("room start");
      return this.active.ready;
    }
    const { child, closed, dispose } = ownChild(entry, args, env, cwd);
    const ready = new Promise<void>((resolve, reject) => {
      const fail = () => reject(Error("room start"));
      const timer = setTimeout(fail, 35000);
      child.once("message", (ack: { type?: string; port?: number }) => {
        clearTimeout(timer);
        if (ack?.type === "ema-room-ready" && ack.port === port && child.connected) resolve();
        else fail();
      });
      void closed.then(() => { clearTimeout(timer); fail(); });
    }).catch(async error => {
      await dispose();
      throw error;
    });
    this.active = { port, ready, dispose };
    void closed.then(() => { this.active = undefined; });
    return ready;
  };

  dispose() {
    this.closed = true;
    return this.active?.dispose();
  }
}
