/**
 * Opt-in local VRChat world. The actor may ask to go home, never sign in or
 * spawn a process. Only a foreground desktop host can consume that request.
 * No account names, instance secrets, OS commands or guest lists in state.
 */
import type { Disposable, WorldCaller, EmaCtx, EmaWorld, EmaWorldPart } from "@prism-shadow/ema-world/interfaces.js";

export const VRC_WORLD_ID = "vrc";
export type VrcPhase =
  | "idle"
  | "requested"
  | "starting"
  | "client_running"
  | "login_required"
  | "home_confirmed"
  | "unavailable";

const key = /^wrld_[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

/** A share is a destination reference, never an instruction to join an instance. */
export function vrcWorldId(share: string): string | undefined {
  if (typeof share !== "string" || share.length > 4096 || /[\s\\]/.test(share)) return;
  if (key.test(share)) return share.toLowerCase();
  try {
    const url = new URL(share);
    if (url.origin !== "https://vrchat.com" || url.username || url.password) return;
    // Only the launch route accepts a query ID; a world page takes its ID from the path.
    const route = /^\/home\/(?:launch|world\/([^/]+)\/?)$/.exec(url.pathname);
    if (!route) return;
    const id = route[1] ?? url.searchParams.get("worldId");
    if (id && key.test(id)) return id.toLowerCase();
  } catch {
    // A malformed or private URL must not be echoed back into a trace.
  }
  return undefined;
}

export interface VrcHomeRequest extends Disposable {
  readonly sequence: number;
}

export class VrcWorld implements EmaWorld {
  readonly worldId = VRC_WORLD_ID;
  readonly #agent: string;
  #phase: VrcPhase = "idle";
  #request?: VrcHomeRequest;
  #sequence = 0;
  #mount?: Disposable;
  #shared = new Set<string>();
  #shelf = new Set<string>();
  constructor(agentId: string) {
    if (!agentId?.trim()) throw new Error("A single local companion is required");
    this.#agent = agentId;
  }

  status() {
    return {
      world: VRC_WORLD_ID,
      phase: this.#phase,
      homeConfirmed: this.#phase === "home_confirmed",
      localFavorites: this.#shelf.size,
    };
  }

  start(ctx: EmaCtx): Disposable {
    if (this.#mount) throw new Error("vrc already mounted");
    // There is no process-launch, login, invitation or confirmation HTTP route.
    const route = ctx.router.serve(
      "/world/vrc/status",
      (req) => {
        if ((req.method ?? "GET").toUpperCase() !== "GET") throw new Error("Read-only VRC status");
        return this.status();
      },
      "VRChat desktop presence (no account or location details)",
    );
    const handle = {
      dispose: () => {
        if (this.#mount !== handle) return;
        this.#mount = undefined;
        this.#request?.dispose();
        this.#shared.clear();
        this.#shelf.clear();
        route.dispose();
      },
    };
    this.#mount = handle;
    return handle;
  }

  /** Called by the local operator when they share a world. Never store the instance. */
  share(raw: string): string | undefined {
    const world = vrcWorldId(raw);
    if (world && (this.#shared.has(world) || this.#shared.size < 128)) {
      this.#shared.add(world);
      return world;
    }
    return undefined;
  }

  listParts(): EmaWorldPart[] {
    return [...this.#shared].map((id) => ({
      id,
      type: "room",
      name: id,
      topic: this.#shelf.has(id) ? "local_favorite" : "shared",
    }));
  }

  interact(_ctx: EmaCtx, caller: WorldCaller, id: string, ...args: unknown[]): Disposable {
    if (caller.agentId !== this.#agent) throw new Error("Not this companion");
    if (id === "home" && !args.length) return this.requestHome();
    if (this.#shared.has(id) && args.length === 1 && args[0] === "save-local") {
      this.#shelf.add(id);
      return { dispose() {} };
    }
    throw new Error("Unsupported VRC action");
  }

  requestHome(): VrcHomeRequest {
    if (this.#request) throw new Error("An entry is already active");
    const request = {
      sequence: ++this.#sequence,
      dispose: () => {
        if (this.#request !== request) return;
        this.#request = undefined;
        this.#phase = "idle";
      },
    };
    this.#request = request;
    this.#phase = "requested";
    return request;
  }

  /** A desktop capability, not accessible to interact() or to a network caller. */
  async openHome(
    request: VrcHomeRequest,
    confirmAndOpen: () => Promise<boolean>,
  ): Promise<boolean> {
    if (this.#request !== request || this.#phase !== "requested") return false;
    this.#phase = "starting";
    let running = false;
    try {
      running = (await confirmAndOpen()) === true;
    } catch {
      /* Don't forward local logs to the World. */
    }
    if (this.#request !== request) return false;
    this.#phase = running ? "client_running" : "unavailable";
    return running;
  }

  /** Explicit human observation; the existence of Profile 1 is not a login receipt. */
  observed(request: VrcHomeRequest, screen: "login" | "home" | "closed"): boolean {
    if (!this.#request || request !== this.#request) return false;
    if (screen === "closed") {
      request.dispose();
      return true;
    }
    if (
      !(["client_running", "login_required", "home_confirmed"] as VrcPhase[]).includes(this.#phase)
    )
      return false;
    if (screen !== "login" && screen !== "home") return false;
    this.#phase = screen === "home" ? "home_confirmed" : "login_required";
    return true;
  }
}
