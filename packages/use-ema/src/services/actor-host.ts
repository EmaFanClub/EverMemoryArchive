import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { parse } from "smol-toml";
import { actorBinding, actorDigest, computeNextOrganicWakeDelayMs, loadEmaGlobalConfig, DEFAULT_PENGUIN_PROJECT_ID as project,
  type EmaGlobalConfig } from "@prism-shadow/EverMemoryArchive";
import { startActor, type ActorPort, type WorldObservation } from "../../../ema/runtime/actor/managed.mjs";
import { leisureMeter, pricedModel } from "./budget-ledger.js";
import { activitySettings } from "./companion-lifecycle.js";
import { ActorActions } from "./actor-actions.js";
import { runObservation } from "./actor-runner.js";
import { privateChannel } from "./qq-delivery.mjs";
import { prepareQQDelivery } from "./chat-session.js";
import { publishedInstance } from "./persona-store.js";
import type { OpenScene } from "../world-client.js";
import { SAFE_SEGMENT_RE } from "../shared.js";

export type ActorStatus = {
  state: "online" | "offline" | "paused" | "unmanaged" | "starting";
  activity?: string;
  attention?: string;
  reason?: string;
  nextAt?: number;
};
export type { ActorPort };
export type Actors = Pick<ActorHost,"status"|"space"|"port"|"ownsClock"> & Partial<Pick<ActorHost,"actions">>;
type Worker = { port:ActorPort; active():boolean; stop(reason?: string): Promise<void> };
const offline = (reason: string): ActorStatus => ({ state: "offline", reason });
const json = (path: string) => JSON.parse(readFileSync(path, "utf8"));
const directory = (path: string) => {
  mkdirSync(path, { recursive: true, mode: 0o700 });
  if (realpathSync(path) !== resolve(path)) throw Error("invalid_binding");
};
const modelFailure = (err: unknown) => err instanceof Error &&
  ["pricing_missing", "invalid_binding", "budget_limit", "disconnected", "busy", "storage"].includes(err.message)
  ? err.message : "model_missing";

// The teacher enrols a published creation, not a name from a directory scan.
// Keep the switch and the lifetime outside the exportable character package.
export class ActorHost {
  readonly actions = new ActorActions();
  private readonly workers = new Map<string, Worker>();
  private readonly reports = new Map<string, ActorStatus>();
  private readonly base: string;
  private readonly previous: string;
  private closed = false;
  private readonly transitions = new Map<string, Promise<void>>();

  constructor(private dataRoot: string, private cfg: EmaGlobalConfig, private openScene: OpenScene,
              private world?: (method: string, path: string, body?: object) => Promise<unknown>) {
    this.base = join(dirname(cfg.configPath),"actors");
    this.previous = join(dirname(cfg.configPath),"life");
  }

  onClaim?: (id:string) => void;

  port(id:string): ActorPort | undefined {
    const worker=this.workers.get(id);
    return worker?.active()?worker.port:undefined;
  }

  private paths(id: string) {
    if (!SAFE_SEGMENT_RE.test(id)) throw Error("invalid_binding");
    const role = join(this.cfg.personasDir, id);
    // Only an existing owner can pin the old absolute path. Never enrol there.
    const current = join(this.base,id), previous = join(this.previous,id);
    const dir = !existsSync(current) && existsSync(join(previous,"owner.json")) ? previous : current;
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
    for (const root of [this.base,this.previous]) {
      if (!lstatSync(root,{throwIfNoEntry:false})?.isDirectory()) continue;
      for (const entry of readdirSync(root,{withFileTypes:true})) {
        const id=entry.name;
        if (entry.isDirectory() && SAFE_SEGMENT_RE.test(id) && this.paths(id).dir===join(root,id)) void this.start(id);
      }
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
      this.reports.set(id, { state: "starting" });
      const active = () => {
        try {
          const record = this.binding(id);
          return !this.closed && record.enabled && initial.instance === record.instance;
        } catch { return false; }
      };
      if (this.closed || this.workers.has(id)) return;
      if (!active()) throw Error("invalid_binding");
      await pricedModel(this.dataRoot, this.cfg, id);
      const { dir, role, home, spaces } = this.paths(id);
      const grant = actorBinding(role, project, "studio:chat", spaces);
      if (!grant) throw Error("invalid_binding");
      // The grant lives beside the owner, not in an imported persona or in a prompt.
      const file = join(dir, "outside-grant.json");
      let channel: ReturnType<typeof privateChannel> = null;
      if (this.world && existsSync(file)) {
        channel = privateChannel(id, () => {
          if (!active()) return;
          const s = lstatSync(file);
          if (!s.isFile() || s.nlink !== 1 || s.size > 1024 ||
              (process.getuid && (s.uid !== process.getuid() || (s.mode & 0o077)))) return;
          const pin = json(file);
          if (pin.instance === initial.instance) return pin;
        }, () => parse(readFileSync(this.cfg.configPath, "utf8")), this.world,
        target => prepareQQDelivery(role, target.channel));
      }
      const abort = new AbortController();
      const observe = async (view: WorldObservation) => {
        if (!active()) throw Error("invalid_binding");
        const cfg = loadEmaGlobalConfig(this.cfg.configPath);
        if (cfg.personasDir !== this.cfg.personasDir) throw Error("invalid_binding");
        const meter = await leisureMeter(this.dataRoot,cfg,id);
        try {
          return await runObservation({role,root:spaces,dataRoot:this.dataRoot,configPath:cfg.configPath,
            actors:this,signal:abort.signal,audience:channel?.audience,...meter}, view);
        } catch (err) {
          if (err instanceof Error && err.message === "budget_limit") return {error:"budget_limit",renew:meter.renew};
          throw err;
        }
      };
      const idleUntil = (now:number) => {
        const pin = loadEmaGlobalConfig(this.cfg.configPath).activities?.personas?.[id];
        return computeNextOrganicWakeDelayMs({nowMs:now*1000,...activitySettings(pin)}).wakeAtMs / 1000;
      };
      const port = await startActor(home,grant,observe,active,
        status => this.reports.set(id,{...status,state:"online"}),
        reason => void this.workers.get(id)?.stop(reason),this.openScene,channel,idleUntil);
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
    this.actions.dispose();
    await Promise.all(this.transitions.values());
    await Promise.all([...this.workers.values()].map(w => w.stop()));
  }
}
