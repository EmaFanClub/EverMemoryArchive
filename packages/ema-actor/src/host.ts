import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { homedir } from "node:os";
import { isDeepStrictEqual } from "node:util";
import { parse } from "smol-toml";
import { hash } from "node:crypto";
import { idleDeadline } from "@prism-shadow/ema-cognition/attention.js";
import { ObservationClock, type ActorBinding, type ActorReport, type ObservationOptions, type ScenePort, type Residence } from "./clock.js";
import { readRuntimeCheckpoint } from "@prism-shadow/ema-penguin/runtime-lease.js";
import { loadEmaGlobalConfig, type EmaGlobalConfig, type WorldSettings } from "@prism-shadow/ema-penguin/project.js";
import { DEFAULT_PENGUIN_PROJECT_ID as project, publishedInstance } from "@prism-shadow/ema-penguin/paths.js";
import type { World } from "@prism-shadow/ema-action";
import { leisureMeter } from "@prism-shadow/ema-penguin/meter.js";
import { defaultMemory, installMemory, type InstalledMemory, type Memory } from "./memory.js";
import { ActorMcp } from "./mcp.js";
import { actorBinding } from "./binding.js";
import { observeWorld, type WorldObservation, type ActorChannel, type ContactTarget } from "./observation.js";
import { audienceScope } from "@prism-shadow/ema-world/settings.js";
import type { PersistentSessionResponse } from "@prism-shadow/ema-penguin/sse-stream.js";
import { actorConnection, resolveActorContext } from "./connection.js";
import { enqueueCompanionTurn, prepareWorldDelivery } from "./chat.js";
import type { EmaRouter } from "@prism-shadow/ema-world/interfaces.js";
import { canVisit as hasRoomPort, type OpenScene } from "@prism-shadow/ema-world/scene";
import { SAFE_SEGMENT_RE, warnNonFatal } from "@prism-shadow/ema-core/config.js";
import type { EmaMicroDreamCoordinator } from "@prism-shadow/ema-persona/dreaming/micro-dream.js";

export type LocalWorld = Readonly<{
  settings?: WorldSettings;
  contact?: WorldContact;
  /** Only links approved for this mounted source, never the surrounding conversation. */
  media?: (urls: readonly string[], run: (action: string, url: string) => Promise<unknown>) => World | undefined;
}>;

/** Optional live correspondence. Only installed code resolves a paired peer or its reply window. */
export type WorldContact = {
  screen?(target: { actor: string; channel: string; account: string; people: readonly string[]; since: number },
    read: (uri: string) => Promise<unknown>): Promise<{ side: "self" | "peer"; at: number; text: string }[] | undefined>;
  delivery?(actor: string, readGrant: () => unknown, config: () => unknown,
    request: (path: string, init: RequestInit) => Promise<unknown>,
    prepare: (target: Pick<ContactTarget, "world" | "channel">) =>
      (confirmed: boolean, at: number, receipt: string, text: string) => void,
  ): ActorChannel | null;
  recipient(config: EmaGlobalConfig, channel: string): string | undefined;
  route(world: string, channel: string, persona: string, config?: EmaGlobalConfig):
    (import("@prism-shadow/ema-world/contact.js").SharedRoute & { device?: { account: string; pin: string } }) | undefined;
  passive?(router: Pick<EmaRouter, "read">, channel: string, actor: string, account?: string): Promise<"unknown" | "open" | "closed">;
};

export type ActorStatus = Partial<ActorReport> & {
  state: "online" | "offline" | "paused" | "unmanaged" | "starting";
  version?: string;
  canVisit?: boolean;
};
export type ActorPort = ScenePort & Readonly<Pick<ActorBinding, "directory" | "source" | "key">> & {
  input(ref: string, stage: string): void;
  notice(world: string, valid: () => boolean): () => void;
};
export type Actors = Pick<ActorHost,"status"|"managed"|"port"> &
  Partial<Pick<ActorHost,"mcp"|"mcpUrl"|"requestWorld"|"mounted"|"memory"|"dream"|"create"|"canEnrol"|"setEnabled"|"snapshot"|"residence"|"local">>;
type Owner = { instance:string; enabled:boolean; resident?:string; version?:string };
type Worker = { port:ActorPort; active(verified?:{ record:Owner; home:string }):boolean; stop(reason?: string): Promise<void> };
// Foreground chat may use memory without enrolling a resident clock.
type ActorSlot = {
  report?: ActorStatus;
  transition?: Promise<void>;
  worker?: Worker;
  adapter?: Memory;
  memory?: InstalledMemory;
  dream?: EmaMicroDreamCoordinator;
};
function offline(error: unknown): ActorStatus {
  const reason = error instanceof Error ? error.message : error;
  if (typeof reason === "string" && reason.endsWith(" disconnected")) return { state: "offline", reason: "disconnected" };
  return { state: "offline", reason: reason === "invalid_binding" || reason === "busy" || reason === "disconnected"
    ? reason : "storage" };
}
const json = (path: string) => JSON.parse(readFileSync(path, "utf8"));
function residentFile(path:string) {
  const stat = lstatSync(path, { throwIfNoEntry:false });
  if (!stat?.isFile() || stat.nlink !== 1 || (process.getuid && stat.uid !== process.getuid()))
    throw Error("invalid_binding");
}
const directory = (path: string) => {
  mkdirSync(path, { recursive: true, mode: 0o700 });
  if (realpathSync(path) !== resolve(path)) throw Error("invalid_binding");
};

type Launch = Pick<ObservationOptions, "observe" | "report" | "channel" | "idleUntil" | "memory"> & {
  binding: ActorBinding & { resident?: boolean };
  residence?: { id: string; code: Residence; openScene: OpenScene };
  active(): boolean;
  fail(reason: string): void;
};

// The host owns admission, the mounted scene and shutdown. A scene can extend
// the clock, but it neither selects the installation nor owns the lease.
export async function startActor(home: string, { binding, residence, fail, ...options }: Launch):
  Promise<ActorPort & { close(): Promise<void> }> {
  const { directory, key, persona, project, space, source } = binding;
  if (hash("sha256", home) !== source || !options.active()) throw Error("invalid_binding");
  let close: (() => Promise<void>) | undefined;
  try {
    const loop = await ObservationClock.open(home, undefined, {
      ...options, binding, offline: () => fail("disconnected"),
      residence: residence?.id ?? null, openScene: residence?.openScene, restore: residence?.code.restore,
      scope: hash("sha256", JSON.stringify(["personas/" + persona, project, space])),
    }, residence?.code.Runtime);
    close = () => loop.close();
    if (!options.active()) throw Error("invalid_binding");
    loop.persist();
    loop.emit(loop.clock());
    const port = Object.assign(residence?.code.port?.(loop) ?? {}, {
      directory, key, source, close,
      input(ref: string, stage: string) { if (loop.live()) loop.input(ref, stage); },
      notice(world: string, valid: () => boolean) { return loop.hear(world, () => loop.live() && valid()); },
    });
    loop.start(fail);
    return port;
  } catch (error) {
    await close?.();
    throw Error(offline(error).reason);
  }
}

export type ObservationOwner = {
  role:string; dataRoot:string; configPath:string; signal:AbortSignal;
  model:{provider:string; model_id:string};
  actors:Actors;
  reserve():void;
  settle(metrics:PersistentSessionResponse["metrics"]):void;
};

// No parallel conversation, parser or action executor. Whether someone spoke
// or a change caught her attention, the same actor owns the foreground.
export function runObservation(owner:ObservationOwner, observation:WorldObservation) {
  const {role, dataRoot, configPath, model, signal}=owner;
  const id=basename(role), dir=dirname(role);
  const check=(cfg:EmaGlobalConfig)=>{
    if (realpathSync(join(cfg.personasDir,id))!==realpathSync(role)) throw Error("invalid_binding");
    const local=cfg.model?.personas?.[id];
    const provider=local?.provider || cfg.model?.provider, name=local?.modelId || cfg.model?.modelId;
    if (provider && provider!==model.provider || name && name!==model.model_id) throw Error("model_missing");
  };
  function checkPending() {
    if (observation.valid?.() === false) throw Error("expired");
  }
  return enqueueCompanionTurn(id,async()=>{
    checkPending();
    const cfg=loadEmaGlobalConfig(configPath);
    check(cfg);
    const ctx=await resolveActorContext(id,dir,{
      runtime:{dataRoot,actors:owner.actors},globalCfg:cfg,projectId:project,
      provider:model.provider,modelId:model.model_id,
    });
    const {event,recipient}=observation;
    const peer=recipient?.current();
    if (recipient && !peer) throw Error("stale");
    // The foreground grant already owns frame validity, including at commit.
    function validateAudience() {
      const fresh=loadEmaGlobalConfig(configPath);
      check(fresh);
      if (peer) {
        const {world,channel}=peer;
        const live=recipient?.current();
        const scope=(c:EmaGlobalConfig)=>audienceScope(world,channel,c.activities?.personas?.[id]);
        if (live?.world!==world || live.channel!==channel || live.outgoing!==peer.outgoing ||
            scope(fresh)!==scope(cfg)) throw Error("stale");
      }
    }
    return observeWorld(ctx.chat, actorConnection(ctx, {
      scene:observation, signal, validate:validateAudience,
      discover:event === "clock" && cfg.activities?.personas[id]?.publicShelf,
      reserve() { checkPending(); owner.reserve(); },
      finish({metrics}) {
        owner.settle(metrics);
        validateAudience();
        signal.throwIfAborted();
      },
    }), observation, peer);
  },dir,signal);
}

// Enrol a published creation, not a name from a directory scan.
// Keep the switch and the lifetime outside the exportable character package.
export class ActorHost {
  readonly mcp = new ActorMcp();
  mcpUrl?: () => string | undefined;
  mounted?(id: string): boolean;
  local?(id: string): Pick<LocalWorld, "contact" | "media"> | undefined;
  residence?: { id: string; code: Residence };
  /** Bound only by the paired viewer, checked against the live World on each read. */
  canVisit?(worldId: string): boolean;
  private readonly slots = new Map<string, ActorSlot>();
  private readonly base: string;
  private readonly previous: string;
  private closing?: Promise<void>;

  constructor(private dataRoot: string, private cfg: EmaGlobalConfig, private openScene: OpenScene | undefined,
              public requestWorld?: (path: string, init: RequestInit, owner?: "actor") => Promise<unknown>,
              private readonly createMemory: (id: string) => Memory = defaultMemory,
              private readonly releaseActor?: (id: string, instance: string) => Promise<void>) {
    this.base = join(dirname(cfg.configPath),"actors");
    this.previous = join(dirname(cfg.configPath),"life");
  }

  private slot(id: string) {
    let slot = this.slots.get(id);
    if (!slot) this.slots.set(id, slot = {});
    return slot;
  }

  memory(id: string): InstalledMemory {
    if (this.closing || !SAFE_SEGMENT_RE.test(id)) throw Error("invalid_binding");
    const slot = this.slot(id);
    if (!slot.memory) {
      const adapter = this.createMemory(id);
      if (!adapter?.id || typeof adapter.open !== "function") throw Error("invalid_binding");
      slot.adapter = adapter;
      slot.memory = installMemory(adapter);
    }
    return slot.memory;
  }

  /** Inbox requests use the current installation and archive generation. */
  dream(id: string, config: EmaGlobalConfig) {
    if (this.closing || config.personasDir !== this.cfg.personasDir) return null;
    try {
      const create = this.memory(id).archive?.createCoordinator;
      if (!create) return null;
      const slot = this.slot(id);
      if (slot.dream?.isCurrent()) return slot.dream;
      void slot.dream?.dispose();
      slot.dream = create({
        personaId:id, personasDir:config.personasDir, globalCfg:config, runtime:{dataRoot:this.dataRoot},
      });
      return slot.dream;
    } catch (error) {
      warnNonFatal("dream", error);
      return null;
    }
  }

  readonly dreamStatus = (id: string) => this.slots.get(id)?.dream?.getStatus();

  dreamStatuses() {
    return Object.fromEntries([...this.slots].flatMap(([id, slot]) =>
      slot.dream ? [[id, slot.dream.getStatus()]] : []));
  }

  port(id:string): ActorPort | undefined {
    const worker=this.slots.get(id)?.worker;
    return worker?.active()?worker.port:undefined;
  }

  private get scene() {
    const { residence, openScene } = this;
    return residence && openScene && this.mounted?.(residence.id) !== false
      ? { ...residence, openScene } : undefined;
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

  private binding(id: string, paths = this.paths(id)) {
    const { file, dir, role } = paths;
    if (realpathSync(dir) !== dir || !lstatSync(file).isFile())
      throw Error("invalid_binding");
    const record: Owner = json(file);
    if (record.instance !== this.identity(id) || typeof record.enabled !== "boolean")
      throw Error("invalid_binding");
    // Only an explicitly migrated owner can retain the resident's existing archive.
    if (record.resident !== undefined) {
      if (dirname(dir) !== this.base || typeof record.resident !== "string" ||
          !/^ema-[a-z0-9]+(?:-[a-z0-9]+)*-life$/.test(record.resident)) throw Error("invalid_binding");
      residentFile(file);
      const local = join(homedir(), ".local", "share");
      paths.home = join(local, record.resident, "state");
      paths.spaces = join(local, "ema", "actor-spaces");
      const state = lstatSync(paths.home);
      if (!state.isDirectory() || (process.getuid && (state.uid !== process.getuid() || (state.mode & 0o077))))
        throw Error("invalid_binding");
    }
    if (realpathSync(paths.home) !== paths.home) throw Error("invalid_binding");
    const grant = actorBinding(role, project, "studio:chat", paths.spaces);
    if (!grant || grant.source !== hash("sha256", paths.home)) throw Error("invalid_binding");
    return { ...paths, grant, record };
  }

  // Only a genuinely unmanaged directory may use an independent installation.
  // A paused companion can still read its own archive; a revoked grant cannot.
  managed(directory: string, projectId: string): {binding?: ActorBinding; offline: boolean} | undefined {
    const { status, grant } = this.inspect(basename(directory));
    if (status.state === "unmanaged") return;
    if (!grant || grant.directory !== resolve(directory) || grant.project !== projectId) return {offline: true};
    return {binding: grant, offline: status.state !== "online"};
  }

  // Pausing closes the writer, not access to the actor's own committed history.
  readonly snapshot = (binding: ActorBinding, now: number) => {
    try {
      const owner = this.binding(binding.persona);
      const { home, grant, record } = owner;
      if (!isDeepStrictEqual(grant, binding)) return;
      const residence = this.scene;
      const slot = this.slots.get(binding.persona), worker = slot?.worker;
      if (worker) {
        if (!worker.active(owner)) return;
      } else {
        // Starting and draining can still hold the exclusive checkpoint.
        if (slot?.transition) return;
        if (record.resident) residentFile(join(home, "writer.sqlite"));
        if (!readRuntimeCheckpoint(home, grant.source, residence?.id ?? null)?.source) return;
      }
      // A live body does not require reading any historical records.
      return { get recorded() { return residence?.code.readEpisodes?.(home, grant, now); }, body: worker?.port.body?.() };
    } catch { return undefined; }
  };

  status(id: string): ActorStatus {
    return this.inspect(id).status;
  }

  private inspect(id: string): {status: ActorStatus; grant?: ActorBinding} {
    try {
      const paths = this.paths(id);
      const slot = this.slots.get(id);
      if (!lstatSync(paths.file, {throwIfNoEntry: false}))
        return {status: slot?.report ? offline("invalid_binding") : {state: "unmanaged"}};
      const binding = this.binding(id, paths);
      const { enabled, version } = binding.record;
      let status: ActorStatus;
      if (!enabled) status = { state: "paused" };
      else if (this.closing || !slot?.report) status = offline("disconnected");
      else if (slot.report.state !== "online") status = slot.report;
      else if (!slot.worker) status = { state: "starting" };
      else status = slot.worker.active(binding)
        ? { ...slot.report, canVisit: !!this.residence && !!this.canVisit?.(this.residence.id) && hasRoomPort(slot.worker.port) }
        : offline("invalid_binding");
      return {status: version ? { ...status, version } : status, grant: binding.grant};
    } catch { return {status: offline("invalid_binding")}; }
  }

  // Merely opening Studio never adopts an existing archive.
  canEnrol(id: string) {
    const { dir, role } = this.paths(id);
    return !this.closing && !this.slots.get(id)?.report && ![
      dir, join(this.previous, id),
      join(homedir(), ".local/share/ema/actor-spaces", hash("sha256", role)),
    ].some(path => lstatSync(path, { throwIfNoEntry: false }));
  }

  async create(id: string, enabled: boolean) {
    if (this.closing) return offline("disconnected");
    const { dir, role, home } = this.paths(id);
    let draft: string | undefined;
    try {
      if (!this.canEnrol(id)) return offline("invalid_binding");
      const instance = this.identity(id);
      directory(this.base);
      // Publish the owner and grant together so a failed first attempt is retryable.
      draft = mkdtempSync(join(this.base, ".new-"));
      directory(join(draft, "state"));
      const key = hash("sha256", role);
      const space = join(draft, "spaces", key);
      directory(space);
      const grant = { v: 1, actor: id, key, project, space: "studio:chat", source: hash("sha256", home) };
      writeFileSync(join(space, "grant.json"), JSON.stringify(grant), { flag: "wx", mode: 0o600 });
      writeFileSync(join(draft, "owner.json"), JSON.stringify({ instance, enabled }), { flag: "wx", mode: 0o600 });
      renameSync(draft, dir);
    } catch (error) {
      if (draft) rmSync(draft, { recursive: true, force: true });
      return offline(error);
    }
    if (enabled) await this.start(id);
    return this.status(id);
  }

  async setEnabled(id: string, enabled: boolean) {
    if (this.closing) return offline("disconnected");
    const { file, record } = this.binding(id);
    const publish = (enabled: boolean) => {
      // A second pause must invalidate a start offered during the first one.
      const version = crypto.randomUUID(), temp = file + "-" + version;
      const next = { ...record, enabled, version };
      writeFileSync(temp, JSON.stringify(next), { flag: "wx", mode: 0o600 });
      renameSync(temp, file);
      return next;
    };
    const changed = record.enabled !== enabled && publish(enabled);
    await this.start(id);
    const status = this.status(id);
    // A failed resume must not turn into a start on reload. Never undo another owner's change.
    if (changed && enabled && status.state === "offline" && status.version === changed.version &&
        isDeepStrictEqual(json(file), changed)) publish(false);
    return status;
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
    const slot = this.slot(id);
    slot.report ??= offline("disconnected");
    const next = (slot.transition ?? Promise.resolve()).then(() => this.sync(id, slot));
    slot.transition = next;
    return next.finally(() => { if (slot.transition === next) delete slot.transition; });
  }

  private async sync(id: string, slot: ActorSlot) {
    if (this.closing) return;
    try {
      const binding = this.binding(id);
      const { worker } = slot;
      if (worker?.active(binding)) return;
      // A disconnected scene still owns the writer until its Room drains.
      if (worker) await worker.stop();
      const { record: initial, home, role, grant, dir } = binding;
      if (!initial.enabled || this.closing) return;
      const residence = this.scene;
      slot.report = { state: "starting" };
      const abort = new AbortController();
      const memory = this.memory(id);
      const active: Worker["active"] = verified => {
        try {
          if (this.closing || abort.signal.aborted) return false;
          const current = verified ?? this.binding(id);
          return current.home === home && current.record.enabled && initial.instance === current.record.instance &&
            initial.resident === current.record.resident && initial.version === current.record.version;
        } catch { return false; }
      };
      if (!active()) throw Error("invalid_binding");
      // Validate file ownership here; the writer must recover any hot journal
      // before it can require an existing checkpoint for a resident.
      if (initial.resident) residentFile(join(home, "writer.sqlite"));
      // The grant lives beside the owner, not in an imported persona or in a prompt.
      const file = join(dir, "outside-grant.json");
      let channel = null;
      const { requestWorld } = this;
      // Existing grants are specific to QQ. A config edit cannot hand them to another World.
      const delivery = this.local?.("qqbot")?.contact?.delivery;
      if (delivery && requestWorld && existsSync(file)) {
        channel = delivery(id, () => {
          if (!active() || this.local?.("qqbot")?.contact?.delivery !== delivery) return;
          const s = lstatSync(file);
          if (!s.isFile() || s.nlink !== 1 || s.size > 1024 ||
              (process.getuid && (s.uid !== process.getuid() || (s.mode & 0o077)))) return;
          const pin = json(file);
          if (pin.instance === initial.instance) return pin;
        }, () => parse(readFileSync(this.cfg.configPath, "utf8")), (path, init) => requestWorld(path, init),
        target => prepareWorldDelivery(role, target));
      }
      const observe = async (view: WorldObservation) => {
        if (!active()) throw Error("invalid_binding");
        const cfg = loadEmaGlobalConfig(this.cfg.configPath);
        if (cfg.personasDir !== this.cfg.personasDir) throw Error("invalid_binding");
        using meter = await leisureMeter(this.dataRoot,cfg,id,residence?.id ?? null);
        return await runObservation({role,dataRoot:this.dataRoot,configPath:cfg.configPath,
          actors:this,signal:abort.signal,...meter}, view);
      };
      const idleUntil = (now:number) =>
        idleDeadline(now, loadEmaGlobalConfig(this.cfg.configPath).activities?.personas?.[id]);
      const port = await startActor(home, {
        binding: { ...grant, resident: initial.resident !== undefined },
        observe, active, residence, channel, idleUntil, memory: memory.autonomous ?? null,
        report(status) { if (!abort.signal.aborted) slot.report = { ...status, state: "online" }; },
        fail(reason) {
          if (abort.signal.aborted) return;
          abort.abort();
          void slot.worker?.stop(reason).catch(error => warnNonFatal("actor-stop", error));
        },
      });
      let closeRoom: (() => Promise<void>) | undefined;
      let stopping: Promise<void> | undefined;
      const stop = (reason = "disconnected") => stopping ??= (async () => {
        abort.abort();
        slot.report = offline(reason);
        try {
          const closing = await Promise.allSettled([
            Promise.resolve().then(() => this.releaseActor?.(id, initial.instance)),
            Promise.resolve().then(closeRoom),
          ]);
          const failed = closing.find(r => r.status === "rejected");
          await port.close();
          if (failed) throw failed.reason;
        } finally { delete slot.worker; }
      })();
      if (!active()) return await stop();
      if (initial.resident && port.openResidentRoom) {
        try { closeRoom = await port.openResidentRoom(); }
        catch (err) { return await stop(err instanceof Error && err.message === "invalid_binding" ? "invalid_binding" : "disconnected"); }
        if (!active()) return await stop();
      }
      slot.worker = { port, active, stop };
    } catch (err) {
      if (!this.closing && !slot.worker) slot.report = offline(err);
    }
  }

  dispose() { return this.closing ??= this.shutdown(); }

  private async shutdown() {
    this.mcp.dispose();
    const slots = [...this.slots.values()];
    // Pending starts and the room writer settle before releasing their readers.
    const stopped = await Promise.allSettled(slots.map(async slot => {
      await slot.transition;
      await slot.worker?.stop();
    }));
    const adapters = new Set(slots.map(slot => slot.adapter));
    const released = await Promise.allSettled([
      ...slots.map(slot => slot.dream?.dispose()),
      ...Array.from(adapters, async adapter => adapter?.dispose?.()),
    ]);
    this.slots.clear();
    const failed = [...stopped, ...released].find(r => r.status === "rejected");
    if (failed) throw failed.reason;
  }
}
