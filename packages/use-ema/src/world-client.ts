import type { ChildProcess } from "node:child_process";
import type { IncomingMessage } from "node:http";
import type { Socket } from "node:net";
import { SimpleEmaRouter, type ContextHandle, type EmaInput, type ResponseAction } from "@prism-shadow/EverMemoryArchive";
import type { CompanionRuntime } from "./services/companion-runtime.js";
import { ownChild } from "./children.js";
import { worldFetch } from "./world-http.js";
import { connect, type Call, type Handlers } from "./fork-ipc.js";
import type { HostCalls, RouteList, SetupFacts, StudioTurn, WorldBoot, WorldCalls } from "./world-ipc.js";

export type AdapterPort = {
  setupStatus?: () => SetupFacts | undefined | Promise<SetupFacts | undefined>;
  setDefaultPersona?: (id: string | null) => void | Promise<void>;
  ensureBatchFacesEnriched?: (batch: readonly EmaInput[]) => Promise<EmaInput[]>;
};
export type WorldClient = Pick<WorldProcess, "router" | "adapters" | "access" | "routes" | "recordStudioTurn">;

/** UseEma owns the child and the live Actor callbacks, never a second Hub or adapter. */
export class WorldProcess {
  readonly router = new SimpleEmaRouter();
  readonly adapters = new Map<string, AdapterPort>();
  readonly access = {
    list: () => this.call("listAccess"),
    decide: (...args: Parameters<WorldCalls["decide"]>) => this.call("decide", ...args),
  };
  routes?: RouteList;
  private process?: ReturnType<typeof ownChild>;
  private call!: Call<WorldCalls>;
  private fetch!: ReturnType<typeof worldFetch>;
  private upgrade = false;

  async start(options: Omit<WorldBoot, "hostRoutes">, companion: CompanionRuntime) {
    const lease = ownChild(new URL("../dist/world-main.js", import.meta.url));
    this.process = lease;
    const { child } = lease;
    const receipts = new Map<number, ContextHandle>();
    const actions = new Map<number, ResponseAction>();
    let sequence = 0;
    const call = this.call = connect<WorldCalls>(child, {
      dispatch: companion.dispatchToCompanion,
      media: companion.enrichPendingMessage,
      observe(id, ref, notice) {
        const handle = companion.perceptionFor(id).observe(notice);
        if (handle) receipts.set(ref, handle);
      },
      drop(ref, superseded) {
        if (superseded) receipts.get(ref)?.supersede();
        receipts.delete(ref);
      },
      available: (id, channel) => companion.perceptionFor(id).available(channel),
      async prepare(id, channel, passive, via) {
        const action = await companion.perceptionFor(id).prepare(channel, passive, via);
        const ref = ++sequence;
        if (child.connected) actions.set(ref, action);
        return ref;
      },
      valid: ref => actions.get(ref)?.valid() ?? false,
      finish(ref, posted) {
        const action = actions.get(ref);
        actions.delete(ref);
        if (posted) return action?.posted();
        action?.cancel?.();
      },
    } satisfies Handlers<HostCalls>);
    child.once("disconnect", () => {
      this.routes = undefined;
      this.adapters.clear();
      receipts.clear();
      actions.clear();
    });
    this.fetch = worldFetch(call);
    // Registered cognitive/memory routes run here. Hono dispatches only unmatched paths to World.
    this.router.app.notFound(c => child.connected
      ? this.fetch(c.req.raw)
      : c.json({ error: "World offline" }, 503));
    const timeout = setTimeout(() => void lease.dispose(), 35000);
    try {
      const result = await call("boot", { ...options, hostRoutes: this.router.listRoutes() });
      this.routes = result.routes;
      for (const { id, setup, binding, enrich, upgrade } of result.adapters) {
        if (id === "qqbot") this.upgrade = upgrade;
        this.adapters.set(id, {
          setupStatus: setup ? () => call("inspect", id) : undefined,
          setDefaultPersona: binding ? actor => call("bind", id, actor) : undefined,
          ensureBatchFacesEnriched: enrich ? async input => {
            const { batch, links } = await call("enrich", id, input);
            for (const [line, ref] of links) receipts.get(ref)?.bind(line);
            return batch;
          } : undefined,
        });
      }
    } catch (error) {
      await lease.dispose();
      throw error;
    } finally { clearTimeout(timeout); }
  }

  /** Only an opted-in, paired Room can ask for or read HD0's granted fields. */
  bindRoom(child: ChildProcess, installation: string) {
    connect(child, {
      read: () => this.call("reality", installation),
      request: (fields: string[]) => this.call("reality", installation, fields),
    });
    child.once("disconnect", () => { void this.call("leaveRoom").catch(() => {}); });
  }

  ownerRequest(id: string, req: Request) {
    return this.routes ? this.fetch(req, id) : Promise.resolve(new Response(null, { status: 503 }));
  }

  async recordStudioTurn(turn: StudioTurn) {
    if (this.adapters.has("web")) await this.call("studio", turn);
  }

  handleUpgrade(req: IncomingMessage, socket: Socket, head: Buffer) {
    const child = this.process?.child;
    if (!this.upgrade || !child?.connected || req.url?.split("?")[0] !== "/world/qqbot/observer/ws") return false;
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
