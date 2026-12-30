import type { ChildProcess } from "node:child_process";
import type { Socket } from "node:net";
import type { IncomingHttpHeaders } from "node:http";

export type Upgrade = { url: string; headers: IncomingHttpHeaders; head: Buffer };

type Methods<T> = { [K in keyof T]: (...a: any[]) => unknown };
export type Call<T extends Methods<T>> =
  <K extends keyof T & string>(method: K, ...args: Parameters<T[K]>) => Promise<ReturnType<T[K]>>;
export type Handlers<T extends Methods<T>> = {
  [K in keyof T]: (...args: Parameters<T[K]>) => ReturnType<T[K]> | Promise<ReturnType<T[K]>>;
};
type Packet =
  | { id: number; method: string; args: unknown[] }
  | { id: number; error?: string; result?: unknown }
  | { upgrade: Upgrade };

/** One bidirectional fork channel. Never replay a failed call: it may have sent a message. */
export function connect<Remote extends Methods<Remote>>(
  port: ChildProcess | NodeJS.Process,
  handlers: Record<string, (...args: any[]) => unknown>,
  upgrade?: (input: Upgrade, socket: Socket) => void,
  onClose?: () => void,
): Call<Remote> {
  let sequence = 0;
  let closed = false;
  const pending = new Map<number, { resolve: (result: any) => void; reject: (error: Error) => void }>();
  const offline = () => Error("Child IPC disconnected");
  function close() {
    if (closed) return;
    closed = true;
    port.off("message", receive);
    port.off("disconnect", close);
    // A late child error still needs a listener after exit.
    if (port !== process) port.off("exit", close);
    for (const item of pending.values()) item.reject(offline());
    pending.clear();
    onClose?.();
  }
  port.on("message", receive);
  port.once("disconnect", close);
  // Windows can report exit without disconnect. Either ends this channel once.
  if (port !== process) {
    port.once("exit", close);
    port.once("error", close);
  }
  if (!port.connected) close();
  function send(packet: Packet, fail: (error: Error) => void) {
    if (closed || !port.connected || !port.send) return fail(offline());
    try {
      port.send(packet, undefined, undefined, error => { if (error) fail(error); });
    } catch (error) { fail(error as Error); }
  }
  async function receive(packet: Packet, socket?: Socket) {
    if (closed || !packet || typeof packet!=="object") return;
    if ("upgrade" in packet) {
      if (socket && upgrade) upgrade(packet.upgrade, socket);
      return;
    }
    const { id } = packet;
    if (!Number.isSafeInteger(id)) return;
    if ("method" in packet) {
      const fail = (error: Error) => send({ id, error: error?.message || "Child IPC error" }, close);
      try {
        if (!Object.hasOwn(handlers, packet.method)) throw Error("Unknown child call");
        const result = await handlers[packet.method](...packet.args);
        send({ id, result }, fail);
      } catch (error) { fail(error as Error); }
    } else {
      const item = pending.get(id);
      pending.delete(id);
      if (packet.error) item?.reject(Error(packet.error));
      else item?.resolve(packet.result);
    }
  }
  return (method, ...args) => new Promise((resolve, reject) => {
    const id = ++sequence;
    pending.set(id, { resolve, reject });
    send({ id, method, args }, error => { pending.delete(id); reject(error); });
  });
}
