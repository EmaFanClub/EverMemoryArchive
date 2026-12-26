import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parse } from "smol-toml";
import { actorBinding, actorDigest, sharedWorldTurn, DEFAULT_PENGUIN_PROJECT_ID as project,
  type EmaGlobalConfig } from "@prism-shadow/EverMemoryArchive";
import { connection, planner, penguinCore } from "./actor-planner.js";
import { prepareLifeDelivery } from "./chat-session.js";
import { publishedInstance } from "./persona-store.js";
import type { OpenScene } from "../world-client.js";
import { SAFE_SEGMENT_RE } from "../shared.js";

export type ActorStatus = {
  state: "online" | "offline" | "paused" | "unmanaged" | "starting";
  activity?: string;
  planner?: string;
  reason?: string;
  nextAt?: number;
};
/** A capability tied to this incarnation, never a path or persona from a World. */
export type ActorPort = {
  readonly directory:string;
  readonly source:string;
  readonly key:string;
  input(ref:string, stage:string): void;
  notice(world:string, valid:()=>boolean): ()=>void;
  world(request:object): Promise<import("./text-world.js").Packet>;
  refresh(): void;
  room(packet:object): Promise<unknown>;
  watch(listener:(frame:object|null)=>void): ()=>void;
};
export type Actors = Pick<ActorHost,"status"|"space"|"port"|"ownsClock">;
type Worker = { port:ActorPort; active():boolean; stop(reason?: string): Promise<void> };
const offline = (reason: string): ActorStatus => ({ state: "offline", reason });
const json = (path: string) => JSON.parse(readFileSync(path, "utf8"));
const directory = (path: string) => {
  mkdirSync(path, { recursive: true, mode: 0o700 });
  if (realpathSync(path) !== resolve(path)) throw Error("invalid_binding");
};
const modelFailure = (err: unknown) => err instanceof Error &&
  ["runtime_missing", "pricing_missing", "invalid_binding", "budget_limit", "disconnected", "busy", "storage"].includes(err.message)
  ? err.message : "model_missing";

// The teacher enrols a published creation, not a name from a directory scan.
// Keep the switch and the lifetime outside the exportable character package.
export class ActorHost {
  private readonly workers = new Map<string, Worker>();
  private readonly reports = new Map<string, ActorStatus>();
  private readonly base: string;
  private closed = false;
  private readonly transitions = new Map<string, Promise<void>>();

  constructor(private dataRoot: string, private cfg: EmaGlobalConfig, private openScene: OpenScene,
              private image = fileURLToPath(new URL("./life-runtime/life/", import.meta.url)),
              private loadCore = penguinCore,
              private world?: (method: string, path: string, body?: object) => Promise<unknown>) {
    this.base = join(dirname(cfg.configPath), "life");
  }

  onClaim?: (id:string) => void;

  port(id:string): ActorPort | undefined {
    const worker=this.workers.get(id);
    return worker?.active()?worker.port:undefined;
  }

  private paths(id: string) {
    if (!SAFE_SEGMENT_RE.test(id)) throw Error("invalid_binding");
    const role = join(this.cfg.personasDir, id);
    const dir = join(this.base, id);
    return { dir, role, file: join(dir, "owner.json"), home: join(dir, "state"),
      spaces: join(dir, "spaces") };
  }

  private identity(id: string) {
    const instance = publishedInstance(this.cfg.personasDir, id);
    if (!instance) throw Error("invalid_binding");
    return instance;
  }

  private binding(id: string) {
    const { file, dir, home, role, spaces } = this.paths(id);
    if (realpathSync(dir) !== dir || realpathSync(home) !== home || !lstatSync(file).isFile())
      throw Error("invalid_binding");
    const record = json(file);
    if (record.instance !== this.identity(id) || typeof record.enabled !== "boolean" ||
        actorBinding(role, project, "studio:chat", spaces)?.source !== actorDigest(home))
      throw Error("invalid_binding");
    return record as { instance: string; enabled: boolean };
  }

  // Pausing a resident must not implicitly start an older second clock.
  ownsClock(id: string): boolean {
    const { file, role } = this.paths(id);
    return existsSync(file) || !!actorBinding(role, project, "studio:chat");
  }

  space(id: string) {
    try {
      this.binding(id);
      return this.paths(id).spaces;
    } catch { return undefined; }
  }

  status(id: string): ActorStatus {
    try {
      if (!existsSync(this.paths(id).file)) return { state: "unmanaged" };
      if (!this.binding(id).enabled) return { state: "paused" };
      if (this.closed) return offline("disconnected");
      return this.reports.get(id) ?? offline("disconnected");
    } catch { return offline("invalid_binding"); }
  }

  async create(id: string, enabled: boolean) {
    const { dir, file, role, home, spaces } = this.paths(id);
    try {
      const instance = this.identity(id);
      directory(this.base);
      mkdirSync(dir, { mode: 0o700 });
      directory(home);
      const key = actorDigest(role);
      directory(join(spaces, key));
      const grant = { v: 1, actor: id, key, project, space: "studio:chat", source: actorDigest(home) };
      writeFileSync(join(spaces, key, "grant.json"), JSON.stringify(grant), { flag: "wx", mode: 0o600 });
      writeFileSync(file, JSON.stringify({ instance, enabled }), { flag: "wx", mode: 0o600 });
    } catch { return offline("invalid_binding"); }
    this.onClaim?.(id);
    if (enabled) await this.start(id);
    return this.status(id);
  }

  async setEnabled(id: string, enabled: boolean) {
    if (this.closed) return offline("disconnected");
    const { file } = this.paths(id);
    const record = this.binding(id);
    if (record.enabled !== enabled) {
      const temp = file + "-" + crypto.randomUUID();
      writeFileSync(temp, JSON.stringify({ ...record, enabled }), { flag: "wx", mode: 0o600 });
      renameSync(temp, file);
    }
    await this.start(id);
    return this.status(id);
  }

  restore() {
    if (!existsSync(this.base) || !lstatSync(this.base).isDirectory()) return;
    for (const entry of readdirSync(this.base, { withFileTypes: true })) {
      if (entry.isDirectory() && SAFE_SEGMENT_RE.test(entry.name)) void this.start(entry.name);
    }
  }

  private start(id: string) {
    const next = (this.transitions.get(id) ?? Promise.resolve()).then(() => this.sync(id));
    this.transitions.set(id, next);
    return next.finally(() => { if (this.transitions.get(id) === next) this.transitions.delete(id); });
  }

  private async sync(id: string) {
    if (this.closed) return;
    try {
      const initial = this.binding(id);
      if (!initial.enabled) return await this.workers.get(id)?.stop();
      if (this.workers.has(id)) return;
      if (!["managed.mjs", "turn.mjs", "engine.mjs", "private-route.mjs", "life-frame.mjs", "semantic.mjs", "semantic-memory.mjs",
            "life-continuity.mjs"].every(name => existsSync(join(this.image, name))))
        return void this.reports.set(id, offline("runtime_missing"));
      this.reports.set(id, { state: "starting" });
      const core = await this.loadCore(this.image);
      const entry = (name: string) => import(pathToFileURL(join(this.image, name + ".mjs")).href);
      const { startActor } = await entry("managed");
      const active = () => {
        try {
          const record = this.binding(id);
          return !this.closed && record.enabled && initial.instance === record.instance;
        } catch { return false; }
      };
      if (this.closed || this.workers.has(id)) return;
      if (!active()) throw Error("invalid_binding");
      connection(this.dataRoot, core, this.cfg, id);
      const { dir, role, home, spaces } = this.paths(id);
      const grant = actorBinding(role, project, "studio:chat", spaces);
      if (!grant) throw Error("invalid_binding");
      // The grant lives beside the owner, not in an imported persona or in a prompt.
      const file = join(dir, "outside-grant.json");
      let channel = null;
      if (this.world && existsSync(file)) {
        const { privateChannel, captureOffer } = await entry("private-route");
        channel = privateChannel(id, () => {
          if (!active()) return;
          const s = lstatSync(file);
          if (!s.isFile() || s.nlink !== 1 || s.size > 1024 ||
              (process.getuid && (s.uid !== process.getuid() || (s.mode & 0o077)))) return;
          const pin = json(file);
          if (pin.instance === initial.instance) return pin;
        }, () => parse(readFileSync(this.cfg.configPath, "utf8")), this.world,
        (config: object, target: {channel:string}, offer?: object) =>
          prepareLifeDelivery(role, target.channel,
            captureOffer(sharedWorldTurn, grant, id, config, target, Date.now(), offer)));
      }
      const abort = new AbortController();
      const decide = planner(this.dataRoot, this.cfg, id, dir, abort.signal, core, channel?.audience);
      const port: ActorPort & {close():Promise<void>} = await startActor(home, grant, (view: object) => decide(view, this.image), active,
        (status: ActorStatus) => this.reports.set(id, { ...status, state: "online" }),
        (reason: string) => void this.workers.get(id)?.stop(reason), this.openScene, channel);
      let stopping: Promise<void> | undefined;
      const stop = (reason = "disconnected") => stopping ??= (async () => {
        abort.abort();
        try { await port.close(); }
        finally {
          this.workers.delete(id);
          this.reports.set(id, offline(modelFailure(Error(reason))));
        }
      })();
      if (!active()) return await stop();
      this.workers.set(id, { port, active, stop });
    } catch (err) {
      if (!this.closed && !this.workers.has(id)) this.reports.set(id, offline(modelFailure(err)));
    }
  }

  async dispose() {
    this.closed = true;
    await Promise.all(this.transitions.values());
    await Promise.all([...this.workers.values()].map(w => w.stop()));
  }
}
