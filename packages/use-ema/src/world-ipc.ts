import type { ChildProcess } from "node:child_process";
import type { Socket } from "node:net";
import type { IncomingHttpHeaders } from "node:http";
import type {
  ContextNotice, EmaInput, EmaWorld, SharedWorldHub, SimpleEmaRouter, WorldAccess,
} from "@prism-shadow/EverMemoryArchive";
import type {
  EmaWorldCompanionDispatchRequest, EmaWorldCompanionDispatchResult,
  EmaWorldMediaEnrichRequest, RegisteredWorldPluginEntry,
} from "./world-contract.js";

export type StudioTurn = {
  personaId: string; personaName: string; userText: string; companionText: string; timestamp: number;
};
export type SetupFacts = ReturnType<NonNullable<EmaWorld["setupStatus"]>>;
export type RouteList = ReturnType<SharedWorldHub["listFormattedRoutes"]>;
export type WorldBoot = {
  dataRoot: string;
  configPath: string;
  entries: RegisteredWorldPluginEntry[];
  hostRoutes: ReturnType<SimpleEmaRouter["listRoutes"]>;
};
export type WireRequest = {
  id: number; method: string; url: string; headers: [string,string][]; body?: Uint8Array;
  /** Bound by an installed admin route, never taken from the URL. */
  owner?: string;
};
export type WireResponse = {
  status: number; statusText: string; headers: [string,string][]; stream: boolean;
};
export type Upgrade = { url: string; headers: IncomingHttpHeaders; head: Buffer };

export interface WorldCalls {
  boot(options: WorldBoot): {
    routes: RouteList;
    adapters: { id: string; setup: boolean; binding: boolean; enrich: boolean; upgrade: boolean }[];
  };
  request(input: WireRequest): WireResponse;
  pull(id: number): Uint8Array | undefined;
  cancel(id: number): void;
  inspect(id: string): SetupFacts | undefined;
  bind(id: string, personaId: string | null): void;
  studio(turn: StudioTurn): void;
  enrich(id: string, batch: readonly EmaInput[]): { batch: EmaInput[]; links: [object, number][] };
  listAccess: WorldAccess["list"];
  decide: WorldAccess["decide"];
}

export interface HostCalls {
  dispatch(input: EmaWorldCompanionDispatchRequest): EmaWorldCompanionDispatchResult | null;
  media(input: EmaWorldMediaEnrichRequest): { updatedInPlace: boolean } | null;
  observe(id: string, ref: number, notice: ContextNotice): void;
  drop(ref: number, superseded: boolean): void;
  available(id: string, channel: string): boolean;
  prepare(id: string, channel: string, passive: boolean, via?: "phone" | "computer"): number;
  valid(ref: number): boolean;
  finish(ref: number, posted: boolean): void;
}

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
): Call<Remote> {
  let sequence = 0;
  const pending = new Map<number, { resolve: (result: any) => void; reject: (error: Error) => void }>();
  const offline = () => Error("World IPC disconnected");
  function close() {
    for (const item of pending.values()) item.reject(offline());
    pending.clear();
  }
  port.once("disconnect", close);
  if (port !== process) {
    port.once("exit", close);
    port.once("error", close);
  }
  function send(packet: Packet, fail: (error: Error) => void) {
    if (!port.connected || !port.send) return fail(offline());
    try {
      port.send(packet, undefined, undefined, error => { if (error) fail(error); });
    } catch (error) { fail(error as Error); }
  }
  port.on("message", async (packet: Packet, socket?: Socket) => {
    if ("upgrade" in packet) {
      if (socket && upgrade) upgrade(packet.upgrade, socket);
      return;
    }
    const { id } = packet;
    if ("method" in packet) {
      const fail = (error: Error) => send({ id, error: error?.message || "World IPC error" }, close);
      try {
        if (!Object.hasOwn(handlers, packet.method)) throw Error("Unknown World call");
        const result = await handlers[packet.method](...packet.args);
        send({ id, result }, fail);
      } catch (error) { fail(error as Error); }
    } else {
      const item = pending.get(id);
      pending.delete(id);
      if (packet.error) item?.reject(Error(packet.error));
      else item?.resolve(packet.result);
    }
  });
  return (method, ...args) => new Promise((resolve, reject) => {
    const id = ++sequence;
    pending.set(id, { resolve, reject });
    send({ id, method, args }, error => { pending.delete(id); reject(error); });
  });
}
