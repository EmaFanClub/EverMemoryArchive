/// <reference lib="esnext.disposable" />
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { homedir } from "node:os";
import { isDeepStrictEqual } from "node:util";
import { parse } from "smol-toml";
import { hash } from "node:crypto";
import { idleDeadline } from "@prism-shadow/ema-cognition/attention.js";
import { ObservationClock, type ActorBinding, type ActorReport, type ObservationOptions, type ScenePort, type Residence } from "./clock.js";
import { readRuntimeCheckpoint } from "@prism-shadow/ema-penguin/runtime-lease.js";
import { loadEmaGlobalConfig, type EmaGlobalConfig } from "@prism-shadow/ema-penguin/project.js";
import { DEFAULT_PENGUIN_PROJECT_ID as project, publishedInstance } from "@prism-shadow/ema-penguin/paths.js";
import type { World } from "@prism-shadow/ema-action";
import { leisureMeter } from "@prism-shadow/ema-penguin/meter.js";
import { defaultMemory, installMemory, type InstalledMemory, type Memory } from "./memory.js";
import { ActorMcp } from "./mcp.js";
import { actorBinding } from "./binding.js";
import { observeWorld, type WorldObservation, type ActorChannel, type ContactTarget } from "./observation.js";
import { audienceScope } from "@prism-shadow/ema-world/settings.js";
import type { PersistentSessionResponse } from "@prism-shadow/ema-penguin/sse-stream.js";
import { resolveActorContext } from "./connection.js";
import { enqueueCompanionTurn, prepareWorldDelivery } from "./chat.js";
import type { EmaRouter } from "@prism-shadow/ema-world/interfaces.js";
import { canVisit as hasRoomPort, type OpenScene } from "@prism-shadow/ema-world/scene";
import { SAFE_SEGMENT_RE, warnNonFatal } from "@prism-shadow/ema-core/config.js";
import type { EmaMicroDreamCoordinator } from "@prism-shadow/ema-persona/dreaming/micro-dream.js";

export type LocalWorld = Readonly<{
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
type Address = { dir: string; role: string; home: string };
type Installation = Address & { file: string; record: Owner; grant: ActorBinding };
// One companion outlives any number of clock leases. Studio can use its
// memory even before enrolment, and keeps that same installation on pause.
type Companion = {
  memory?: InstalledMemory;
  dream?: EmaMicroDreamCoordinator;
  instance?: string;
  activity?: Activity;
  failure?: string;
};
type Activity = {
  owner: Installation;
  signal: AbortSignal;
  ready: Promise<void>;
  stop(reason?: unknown): Promise<void>;
  report?: ActorReport;
  port?: ActorPort;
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
    const actor=await resolveActorContext(id,dir,{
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
    return observeWorld(actor.turn({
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
  private readonly companions = new Map<string, Companion>();
  // A memory provider may return the same adapter to several companions.
  private readonly adapters = new Set<Memory>();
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

  private companion(id: string) {
    let actor = this.companions.get(id);
    if (!actor) this.companions.set(id, actor = {});
    return actor;
  }

  memory(id: string): InstalledMemory {
    if (this.closing || !SAFE_SEGMENT_RE.test(id)) throw Error("invalid_binding");
    const actor = this.companion(id);
    if (!actor.memory) {
      const adapter = this.createMemory(id);
      if (!adapter?.id || typeof adapter.open !== "function") throw Error("invalid_binding");
      this.adapters.add(adapter);
      actor.memory = installMemory(adapter);
    }
    return actor.memory;
  }

  /** Inbox requests use the current installation and archive generation. */
  dream(id: string, config: EmaGlobalConfig) {
    if (this.closing || config.personasDir !== this.cfg.personasDir) return null;
    try {
      const create = this.memory(id).archive?.createCoordinator;
      if (!create) return null;
      const actor = this.companion(id);
      if (actor.dream?.isCurrent()) return actor.dream;
      void actor.dream?.dispose();
      actor.dream = create({
        personaId:id, personasDir:config.personasDir, globalCfg:config, runtime:{dataRoot:this.dataRoot},
      });
      return actor.dream;
    } catch (error) {
      warnNonFatal("dream", error);
      return null;
    }
  }

  readonly dreamStatus = (id: string) => this.companions.get(id)?.dream?.getStatus();

  dreamStatuses() {
    return Object.fromEntries([...this.companions].flatMap(([id, actor]) =>
      actor.dream ? [[id, actor.dream.getStatus()]] : []));
  }

  port(id:string): ActorPort | undefined {
    return this.access(id).activity?.port;
  }

  private get scene() {
    const { residence, openScene } = this;
    return residence && openScene && this.mounted?.(residence.id) !== false
      ? { ...residence, openScene } : undefined;
  }

  // A fresh read selects exactly one archive. Only a published owner can
  // pin the old absolute path; an existing directory never grants enrolment.
  private access(id: string): {
    owner?: Installation; activity?: Activity; writing?: boolean; enrol?: Address; error?: string;
  } {
    try {
      if (!SAFE_SEGMENT_RE.test(id)) throw Error("invalid_binding");
      const actor = this.companions.get(id), writer = actor?.activity;
      const role = join(this.cfg.personasDir, id);
      const current = join(this.base, id), previous = join(this.previous, id);
      const dir = !existsSync(current) && existsSync(join(previous, "owner.json")) ? previous : current;
      const file = join(dir, "owner.json"), entry = lstatSync(file, { throwIfNoEntry: false });
      let home = join(dir, "state"), spaces = join(dir, "spaces");
      if (!entry) {
        // Losing an admitted owner (even while paused) is revocation, not a
        // chance to enrol the same directory again or use a standalone grant.
        if (actor?.instance) return { error: "invalid_binding" };
        const prior = join(homedir(), ".local/share/ema/actor-spaces", hash("sha256", role));
        if (this.closing || [dir, previous, prior].some(path => lstatSync(path, { throwIfNoEntry: false }))) return {};
        return { enrol: { dir, role, home } };
      }
      if (!entry.isFile() || realpathSync(dir) !== dir) throw Error("invalid_binding");
      const record: Owner = json(file);
      if (!record.instance || (actor?.instance && actor.instance !== record.instance) ||
          record.instance !== publishedInstance(this.cfg.personasDir, id) ||
          typeof record.enabled !== "boolean") throw Error("invalid_binding");

      // Explicitly migrated residents retain their original state and grant.
      if (record.resident !== undefined) {
        if (dir !== current || typeof record.resident !== "string" ||
            !/^ema-[a-z0-9]+(?:-[a-z0-9]+)*-life$/.test(record.resident)) throw Error("invalid_binding");
        residentFile(file);
        const local = join(homedir(), ".local", "share");
        home = join(local, record.resident, "state");
        spaces = join(local, "ema", "actor-spaces");
        const state = lstatSync(home);
        if (!state.isDirectory() || (process.getuid && (state.uid !== process.getuid() || (state.mode & 0o077))))
          throw Error("invalid_binding");
      }
      if (realpathSync(home) !== home) throw Error("invalid_binding");
      const grant = actorBinding(role, project, "studio:chat", spaces);
      if (!grant || grant.source !== hash("sha256", home)) throw Error("invalid_binding");
      const owner = { dir, role, file, home, grant, record };
      if (!writer || this.closing || writer.signal.aborted)
        return { owner, writing: !!writer, error: actor?.failure ?? "disconnected" };
      return isDeepStrictEqual(writer.owner, owner)
        ? { owner, writing: true, activity: writer }
        : { owner, writing: true, error: "invalid_binding" };
    } catch { return { error: "invalid_binding" }; }
  }

  // A revoked grant must not fall through to an independent installation.
  managed(directory: string, projectId: string): {binding?: ActorBinding; offline: boolean} | undefined {
    const { owner, activity, error } = this.access(basename(directory));
    if (!owner && !error) return;
    const grant = owner?.grant;
    if (!grant || grant.directory !== resolve(directory) || grant.project !== projectId) return {offline: true};
    return {binding: grant, offline: !activity?.port};
  }

  // Pausing closes the writer, not access to the actor's own committed history.
  readonly snapshot = (binding: ActorBinding, now: number) => {
    try {
      const { owner, activity, writing } = this.access(binding.persona);
      if (!owner || !isDeepStrictEqual(owner.grant, binding)) return;
      const { home, grant, record } = owner;
      const residence = this.scene;
      if (!activity?.port) {
        if (writing) return;
        if (record.resident) residentFile(join(home, "writer.sqlite"));
        if (!readRuntimeCheckpoint(home, grant.source, residence?.id ?? null)?.source) return;
      }
      // A live body does not require reading any historical records.
      return { get recorded() { return residence?.code.readEpisodes?.(home, grant, now); }, body: activity?.port?.body?.() };
    } catch { return undefined; }
  };

  status(id: string): ActorStatus {
    const { owner, activity, error } = this.access(id);
    if (!owner) return error ? offline(error) : { state: "unmanaged" };
    const { enabled, version } = owner.record;
    const status: ActorStatus = !enabled ? { state: "paused" }
      : !activity ? offline(error)
      : !activity.port ? { state: "starting" }
      : { ...activity.report, state: "online",
          canVisit: !!this.residence && !!this.canVisit?.(this.residence.id) && hasRoomPort(activity.port) };
    return version ? { ...status, version } : status;
  }

  canEnrol(id: string) { return !!this.access(id).enrol; }

  async create(id: string, enabled: boolean) {
    if (this.closing) return offline("disconnected");
    const { enrol } = this.access(id);
    if (!enrol) return offline("invalid_binding");
    const { dir, role, home } = enrol;
    let draft: string | undefined;
    try {
      const instance = publishedInstance(this.cfg.personasDir, id);
      if (!instance) return offline("invalid_binding");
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
    return this.apply(id);
  }

  setEnabled(id: string, enabled: boolean) { return this.apply(id, enabled); }

  private async apply(id: string, requested?: boolean) {
    if (this.closing) return offline("disconnected");
    const { owner, activity } = this.access(id);
    if (!owner) return offline("invalid_binding");
    const { file, record } = owner;
    const publish = (enabled: boolean) => {
      // A second pause must invalidate a start offered during the first one.
      const version = crypto.randomUUID(), temp = file + "-" + version;
      const next = { ...record, enabled, version };
      writeFileSync(temp, JSON.stringify(next), { flag: "wx", mode: 0o600 });
      renameSync(temp, file);
      return next;
    };
    const changed = requested !== undefined && record.enabled !== requested && publish(requested);
    if (changed) owner.record = changed;
    try {
      if (!changed && activity) await activity.ready;
      else {
        const actor = this.companion(id);
        actor.instance = owner.record.instance;
        const drained = actor.activity?.stop();
        if (owner.record.enabled) await this.open(actor, owner, drained);
        else await drained;
      }
    } catch (error) { warnNonFatal("actor-stop", error); }
    const status = this.status(id);
    // A failed resume must not turn into a start on reload. Never undo another owner's change.
    if (changed && requested && status.state === "offline" && status.version === changed.version &&
        isDeepStrictEqual(json(file), changed)) publish(false);
    return status;
  }

  restore() {
    const ids = new Set<string>();
    for (const root of [this.base, this.previous]) {
      if (!lstatSync(root, { throwIfNoEntry: false })?.isDirectory()) continue;
      for (const entry of readdirSync(root, { withFileTypes: true }))
        if (entry.isDirectory() && SAFE_SEGMENT_RE.test(entry.name)) ids.add(entry.name);
    }
    for (const id of ids) void this.apply(id);
  }

  // A replacement revokes its predecessor immediately but waits for its writer.
  private open(actor: Companion, owner: Installation, drained?: Promise<void>) {
    const { record: initial, home, role, grant, dir } = owner;
    const id = grant.persona;
    const abort = new AbortController();
    const resources = new AsyncDisposableStack();
    const active = (): boolean => this.access(id).activity === activity;
    resources.defer(() => { if (actor.activity === activity) delete actor.activity; });
    const opening = (drained ?? Promise.resolve()).then(async () => {
      if (!active()) throw Error("invalid_binding");
      const residence = this.scene;
      const memory = this.memory(id);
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
        report(status) { activity.report = status; },
        fail(reason) { void stop(reason).catch(error => warnNonFatal("actor-stop", error)); },
      });
      resources.defer(() => port.close());
      resources.defer(() => this.releaseActor?.(id, initial.instance));
      if (!active()) throw Error("invalid_binding");
      if (initial.resident && port.openResidentRoom) {
        try { resources.defer(await port.openResidentRoom()); }
        catch (err) { throw err instanceof Error && err.message === "invalid_binding" ? err : Error("disconnected"); }
        if (!active()) throw Error("invalid_binding");
      }
      activity.port = port;
    });

    let stopping: Promise<void> | undefined;
    const release = () => resources.disposeAsync();
    const stop = (reason: unknown = "disconnected") => {
      if (!stopping) {
        stopping = opening.then(release, release);
        actor.failure = offline(reason).reason;
        abort.abort();
      }
      return stopping;
    };
    const activity: Activity = { owner, signal: abort.signal, stop, ready: opening.catch(stop) };
    actor.failure = undefined;
    actor.activity = activity;
    return activity.ready;
  }

  dispose() { return this.closing ??= Promise.resolve().then(() => this.shutdown()); }

  private async shutdown() {
    this.mcp.dispose();
    const actors = [...this.companions.values()];
    // Pending starts and the room writer settle before releasing their readers.
    const stopped = await Promise.allSettled(actors.map(actor => actor.activity?.stop()));
    const released = await Promise.allSettled([
      ...actors.map(actor => actor.dream?.dispose()),
      ...Array.from(this.adapters, async adapter => adapter.dispose?.()),
    ]);
    this.companions.clear();
    this.adapters.clear();
    const failed = [...stopped, ...released].find(r => r.status === "rejected");
    if (failed) throw failed.reason;
  }
}
