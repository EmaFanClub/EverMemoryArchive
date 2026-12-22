import { startClock } from "./life-clock.js";
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { actorBinding, actorDigest, DEFAULT_PENGUIN_PROJECT_ID as project,
  type EmaGlobalConfig } from "@prism-shadow/EverMemoryArchive";
import { connection, planner, penguinCore } from "./life-model.js";
import { SAFE_SEGMENT_RE } from "../shared.js";

export type LifeStatus = {
  state: "online" | "offline" | "paused" | "unmanaged" | "starting";
  activity?: string;
  planner?: string;
  reason?: string;
  nextAt?: number;
};
type Worker = { stop(reason?: string): void };
const offline = (reason: string): LifeStatus => ({ state: "offline", reason });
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
export class LifeHost {
  private readonly workers = new Map<string, Worker>();
  private readonly reports = new Map<string, LifeStatus>();
  private readonly base: string;
  private closed = false;

  constructor(private dataRoot: string, private cfg: EmaGlobalConfig,
              private image = fileURLToPath(new URL("./life-runtime/life/", import.meta.url)),
              private loadCore = penguinCore) {
    this.base = join(dirname(cfg.configPath), "life");
  }

  private paths(id: string) {
    if (!SAFE_SEGMENT_RE.test(id)) throw Error("invalid_binding");
    const role = join(this.cfg.personasDir, id);
    const dir = join(this.base, id);
    return { dir, role, file: join(dir, "owner.json"), home: join(dir, "state"),
      spaces: join(dir, "spaces") };
  }

  private identity(id: string) {
    const { role } = this.paths(id);
    const receipt = join(role, ".creation.json");
    if (realpathSync(role) !== role || !lstatSync(receipt).isFile()) throw Error("invalid_binding");
    const { instance, registered, syncResult } = json(receipt);
    if (!registered || syncResult?.personaId !== id || !/^[a-f0-9-]{36}$/.test(instance))
      throw Error("invalid_binding");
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

  space(id: string) {
    try {
      this.binding(id);
      return this.paths(id).spaces;
    } catch { return undefined; }
  }

  status(id: string): LifeStatus {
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
    if (!enabled) this.workers.get(id)?.stop();
    else await this.start(id);
    return this.status(id);
  }

  restore() {
    if (!existsSync(this.base) || !lstatSync(this.base).isDirectory()) return;
    for (const entry of readdirSync(this.base, { withFileTypes: true })) {
      if (entry.isDirectory() && SAFE_SEGMENT_RE.test(entry.name)) void this.start(entry.name);
    }
  }

  private async start(id: string) {
    if (this.closed) return;
    if (this.workers.has(id)) return;
    try {
      const initial = this.binding(id);
      if (!initial.enabled) return;
      if (!["turn.mjs", "engine.mjs", "life-frame.mjs", "semantic.mjs", "semantic-memory.mjs",
            "life-continuity.mjs"].every(name => existsSync(join(this.image, name))))
        return void this.reports.set(id, offline("runtime_missing"));
      this.reports.set(id, { state: "starting" });
      const core = await this.loadCore(this.image);
      const active = () => {
        try {
          const record = this.binding(id);
          return !this.closed && record.enabled && initial.instance === record.instance;
        } catch { return false; }
      };
      if (this.closed || this.workers.has(id)) return;
      if (!active()) throw Error("invalid_binding");
      connection(this.dataRoot, core);
      const { dir, role, home, spaces } = this.paths(id);
      const grant = actorBinding(role, project, "studio:chat", spaces);
      if (!grant) throw Error("invalid_binding");
      const abort = new AbortController();
      const decide = planner(this.dataRoot, this.cfg, id, dir, abort.signal, core);
      const close = startClock(home, grant, view => decide(view, this.image), active,
        status => this.reports.set(id, { ...status, state: "online" }), reason => stop(reason));
      const stop = (reason = "disconnected") => {
        if (abort.signal.aborted) return;
        abort.abort();
        close();
        this.workers.delete(id);
        this.reports.set(id, offline(modelFailure(Error(reason))));
      };
      this.workers.set(id, { stop });
    } catch (err) {
      if (!this.closed && !this.workers.has(id)) this.reports.set(id, offline(modelFailure(err)));
    }
  }

  async dispose() {
    this.closed = true;
    for (const worker of this.workers.values()) worker.stop();
  }
}
