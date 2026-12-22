import { spawn } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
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
type Worker = { ready: Promise<void>; signal: AbortSignal; stop(): Promise<void> };
const offline = (reason: string): LifeStatus => ({ state: "offline", reason });
const json = (path: string) => JSON.parse(readFileSync(path, "utf8"));
const directory = (path: string) => {
  mkdirSync(path, { recursive: true, mode: 0o700 });
  if (realpathSync(path) !== resolve(path)) throw Error("invalid_binding");
};
const modelFailure = (err: unknown) => err instanceof Error &&
  ["runtime_missing", "pricing_missing", "invalid_binding", "budget_limit", "disconnected"].includes(err.message)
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
    if (!enabled) await this.workers.get(id)?.stop();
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
    const current = this.workers.get(id);
    if (current?.signal.aborted) await current.stop();
    else if (current) return current.ready;
    try {
      if (this.closed || !this.binding(id).enabled) return;
      if (!["managed.py", "turn.mjs", "engine.mjs"].every(name => existsSync(join(this.image, name))))
        return void this.reports.set(id, offline("runtime_missing"));
      this.reports.set(id, { state: "starting" });
      const core = await this.loadCore(this.image);
      if (this.closed || !this.binding(id).enabled) return;
      const existing = this.workers.get(id);
      if (existing) return existing.ready;
      connection(this.dataRoot, core);
      const worker = this.launch(id, core);
      this.workers.set(id, worker);
      return worker.ready;
    } catch (err) {
      this.reports.set(id, offline(modelFailure(err)));
    }
  }

  private launch(id: string, core: Awaited<ReturnType<typeof penguinCore>>): Worker {
    const { dir, role, home } = this.paths(id);
    const child = spawn(process.platform === "win32" ? "python" : "python3",
      ["-I", "-B", "-u", "-X", "utf8", join(this.image, "managed.py")], {
        cwd: this.image, windowsHide: true, stdio: ["pipe", "pipe", "ignore"],
        env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot,
          HOME: dir, USERPROFILE: dir, TEMP: dir, TMP: dir,
          LIFE_HOME: home, EMA_LIFE_PERSONA: role, EMA_LIFE_ACTOR: id },
      });
    const abort = new AbortController();
    const respond = planner(this.dataRoot, this.cfg, id, dir, abort.signal, core);
    const lines = createInterface({ input: child.stdout });
    let fault = "disconnected";
    this.reports.set(id, { state: "starting" });
    let ready!: () => void;
    const started = new Promise<void>(resolve => { ready = resolve; });
    const startup = setTimeout(() => ready(), 3500);
    const stale = setTimeout(() => { void stop(); }, 65000);
    let kill: NodeJS.Timeout | undefined;
    const stopped = new Promise<void>(resolve => {
      child.on("error", () => { fault = "python_missing"; });
      child.stdin.on("error", () => { void stop(); });
      child.once("close", code => {
        clearTimeout(startup);
        clearTimeout(stale);
        clearTimeout(kill);
        abort.abort();
        lines.close();
        this.workers.delete(id);
        this.reports.set(id, offline(code === 73 ? "busy" : code === 65 ? "invalid_binding" :
          code === 64 ? "python_missing" : fault));
        ready();
        resolve();
      });
    });
    const stop = () => {
      if (!abort.signal.aborted) {
        abort.abort();
        this.reports.set(id, offline(fault));
        child.stdin.end(); // EOF also releases the writer on abrupt parent exit.
        kill = setTimeout(() => child.kill("SIGKILL"), 2500);
      }
      return stopped;
    };
    lines.on("line", async line => {
      if (abort.signal.aborted || !line.startsWith("LIFE ")) return;
      try {
        const { op, actor, activity, nextAt, planner: mode, reason, state } = JSON.parse(line.slice(5));
        if (!this.binding(id).enabled) return void stop();
        stale.refresh();
        if (op === "status" && actor === id && Number.isSafeInteger(nextAt)) {
          this.reports.set(id, { state: "online", activity, nextAt, planner: mode, reason: reason || undefined });
          clearTimeout(startup);
          ready();
          return;
        }
        if (op === "decide") {
          const previous = this.reports.get(id);
          this.reports.set(id, { ...previous, state: "online", planner: "deciding" });
        }
        const answer = await respond(op, state, this.image);
        if (!abort.signal.aborted) child.stdin.write(JSON.stringify(answer) + "\n");
      } catch (err) {
        fault = modelFailure(err);
        void stop();
      }
    });
    return { ready: started, signal: abort.signal, stop };
  }

  async dispose() {
    this.closed = true;
    await Promise.all([...this.workers.values()].map(worker => worker.stop()));
  }
}
