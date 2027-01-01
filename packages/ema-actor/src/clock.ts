import { Observer, type ActorAnswer, type ActorChannel, type AttentionSample, type ContactOwner, type Notebook,
  type ObservationTurn as Turn, type WorldObservation } from "./observation.js";
import { resumeAttention, idleDeadline, restorableClock } from "@prism-shadow/ema-cognition/attention.js";
import type { ConversationLens, ConversationVisualPorts, RoomPort } from "@prism-shadow/ema-world/scene";
import { acquireRuntimeLease } from "@prism-shadow/ema-penguin/runtime-lease.js";

/** The caller binds the actor. An observation never grants access or selects an identity. */
export interface ActorBinding {
  directory: string;
  persona: string;
  space: string;
  key: string;
  source: string;
  project: string;
  privateDir: string;
}

export type ScenePort = Partial<RoomPort> & {
  world?: import("@prism-shadow/ema-world/world-state.js").WorldRequest;
  body?():unknown;
  shows?(world:string, via:string, begin:number):boolean;
  reply?(world:string, grant:Readonly<{route:string;since:number}>|undefined, owns:()=>boolean):{
    scope:string; interrupt:boolean; hint:string; canReply:boolean;
    prepare(passive:boolean, via:"phone"|"computer"|undefined, valid:()=>boolean,
      onPickup:()=>void):Promise<import("@prism-shadow/ema-world/interfaces.js").ResponseAction>;
  }|undefined;
  openResidentRoom?():Promise<()=>Promise<void>>;
};
// Only the host lifecycle crosses plugin declaration boundaries.
type LiveSource = Pick<ObservationClock, "scene" | "attach" | "channel" | "clock" | "persist" |
  "emit" | "live" | "input" | "hear" | "start" | "close">;

export type Residence = {
  /** Only the paired viewer speaks this home's local protocol. */
  viewer?: { id: string; from: string };
  readEpisodes?(home: string, binding: ActorBinding, nowMs: number): import("@prism-shadow/ema-memory").ActorFrame["recorded"];
  chat?(scene:unknown, handoff?:(motion:object)=>void): {
    hint:string;
    world:NonNullable<WorldObservation["room"]>;
    lens?(grant:{channel:unknown; actorId:string; directory:string; turn:string; project:string;
      vision(id:string):Promise<ConversationVisualPorts["run"]|undefined>}):
      Promise<ConversationLens|undefined>;
    finish():object|undefined;
  } | undefined;
  Runtime: {
    new(home: string, now: number, options: ObservationOptions, lease: Lease): LiveSource;
    readonly residence?: string;
  };
  restore?(loop: LiveSource, saved: unknown, now: number): void;
  port?(loop: LiveSource): ScenePort;
};

/** prior() returns undefined when no World provides a notebook. */
export type AutonomousMemory = (owner:{id:string; prior():Notebook|undefined})=>Notebook|undefined;

type Clock = () => number;
export type ActorReport = {
  activity?: string;
  activityLabel?: string;
  nextAt: number;
  attention: ReturnType<Observer["health"]>["mode"];
  reason?: string;
};
export interface ObservationOptions {
  binding?: ActorBinding & { resident?: boolean };
  residence?: string | null;
  active?(): boolean;
  report?(status: ActorReport): void;
  observe(view: WorldObservation): Promise<ActorAnswer | void>;
  idleUntil?(now: number): number;
  clock?: Clock;
  channel?: ActorChannel | null;
  offline?(): void;
  scope?: string;
  openScene?: unknown;
  restore?: Residence["restore"];
  memory?: AutonomousMemory | null;
}

type Lease = ReturnType<typeof acquireRuntimeLease>;
type Fail = (reason: string) => void;
const clock = () => Date.now() / 1000;

/** A local observation source with one alarm, one admitted turn and one writer.
 * A clock by itself has no physical state, visitor, journal or notebook. */
export class ObservationClock implements ContactOwner {
  static residence?: string;
  static async open(home: string, now = clock(), options: ObservationOptions, Source: Residence["Runtime"] = this) {
    const lease = acquireRuntimeLease(home, options.binding?.source, options.residence ?? Source.residence ?? null);
    let source: LiveSource | undefined;
    try {
      const saved = lease.read();
      if (options.binding?.resident && !saved?.source) throw Error("invalid_binding");
      source = new Source(home, now, options, lease);
      await source.attach(saved, now, options);
      source.channel = options.channel ?? null;
      return source;
    } catch (error) {
      try { await source?.scene?.close(); } catch { /* keep the startup failure */ }
      lease.close();
      throw error;
    }
  }

  readonly home: string;
  readonly binding: ObservationOptions["binding"];
  readonly active: ObservationOptions["active"];
  readonly report: ObservationOptions["report"];
  readonly lease: Lease;
  readonly clock: Clock;
  readonly idleUntil: (now: number) => number;
  observe: ObservationOptions["observe"];
  memory: Notebook | null = null;
  channel: ActorChannel | null = null;
  delivery: ContactOwner["delivery"] = null;
  turn: Turn | null = null;
  lineAttempt = 0;
  next: number;
  errors = 0;
  fault: string | null = null;
  notice = "";
  closed = false;
  alarm?: number;

  // A mounted World can contribute a physical deadline or an outstanding write.
  declare readonly scene?: { close(): Promise<void> };
  declare readonly actionEnd?: number;
  declare readonly busyUntil?: number;
  declare readonly unsettled?: boolean;
  attention?(now: number): AttentionSample;
  sense?(now: number): Promise<void>;
  observation?(turn: Turn, clock: Clock): WorldObservation;
  finishTurn?(turn: Turn, answer: ActorAnswer, clock: Clock): string | Promise<string>;
  settle?(): void;
  closeView?(): void;

  constructor(home: string, now: number, opts: ObservationOptions, lease: Lease) {
    if (!lease) throw Error("lease required");
    this.home = home;
    this.binding = opts.binding;
    this.active = opts.active;
    this.report = opts.report;
    this.lease = lease;
    this.clock = opts.clock ?? clock;
    this.observe = opts.observe;
    this.idleUntil = opts.idleUntil ?? idleDeadline;
    this.next = resumeAttention(now);
  }

  attach(saved: Record<string, unknown> | undefined, now: number, opts: ObservationOptions): void | Promise<void> {
    if (saved) this.restore(saved, now);
    this.memory = this.bindMemory(opts.memory);
  }

  bindMemory(make?: AutonomousMemory | null, prior: () => Notebook | undefined = () => undefined) {
    if (make === undefined) return prior() ?? null;
    return make?.({id: this.binding?.persona ?? "offline", prior}) ?? null;
  }

  restore(saved: Record<string, unknown>, now: number) {
    const {fault, lineAttempt} = saved;
    if (!restorableClock(saved)) throw Error("bad checkpoint");
    this.errors = saved.errors ?? 0;
    this.fault = typeof fault === "string" ? fault : null;
    if (lineAttempt !== undefined && typeof lineAttempt !== "number") throw Error("bad checkpoint");
    this.lineAttempt = lineAttempt ?? 0;
    this.next = resumeAttention(now, {next: Math.ceil(saved.next), pending: saved.pending ?? false});
    if (saved.pending) this.notice = "上次操作中断，保留已预扣的额度";
  }

  checkpoint() {
    const {next, errors, fault, lineAttempt} = this;
    return {next, pending: this.observer.timerPending, errors, fault, lineAttempt};
  }

  persist() { this.lease.commit(undefined, this.checkpoint()); }

  emit(_now: number, activity?: string, activityLabel?: string) {
    const {mode: attention, fault} = this.observer.health();
    this.report?.({...(activity && {activity}), ...(activityLabel && {activityLabel}),
      nextAt: this.next, attention, reason: fault ?? undefined});
  }

  readonly observer = new Observer(this);
  readonly hear = this.observer.hear;

  live(turn?: Turn) {
    return !this.closed && (!turn || this.turn === turn && !turn.interrupted) && (!this.active || this.active());
  }

  record(event: Parameters<Notebook["record"]>[0]) {
    try { this.memory?.record(event); }
    catch { /* A recall failure cannot invalidate an acknowledged World effect. */ }
  }

  #active = 0;
  #drained?: () => void;
  #closing?: Promise<void>;
  #timer?: NodeJS.Timeout;
  #fail?: Fail;
  get working() { return this.#active > 0; }
  async using<T>(fn: () => Promise<T>) {
    if (this.closed) return {ok: false, reason: "busy"};
    this.#active++;
    try { return await fn(); }
    finally {
      if (--this.#active === 0) { this.#drained?.(); this.arm(); }
    }
  }
  start(fail: Fail) {
    this.#fail = fail;
    this.arm();
  }

  arm() {
    const fail = this.#fail;
    if (!fail || this.closed) return;
    const now = this.clock();
    const wake = this.working ? Infinity : Math.min(this.observer.next(now).at,
      this.delivery?.at ?? Infinity, this.busyUntil ?? Infinity);
    const next = this.unsettled ? Math.min(wake, now + 1) : wake;
    if (next === this.alarm) return;
    clearTimeout(this.#timer);
    if (!Number.isFinite(next)) { this.alarm = undefined; return; }
    this.alarm = next;
    this.#timer = setTimeout(() => {
      this.alarm = undefined;
      if (this.closed) return;
      const at = this.clock();
      if (!this.working && at >= wake) return void this.step(at).catch(error => fail(error.message));
      // Reconcile outstanding writes without advancing the World.
      if (!this.live()) return fail("invalid_binding");
      try { this.settle?.(); this.arm(); }
      catch { fail("storage"); }
    }, Math.max(1, Math.ceil((next - now) * 1000)));
    this.#timer.unref?.();
  }

  // Foreground input already owns its admitted turn; never schedule a duplicate.
  input(ref: string, stage: string) {
    if (this.observer.input(ref, stage)) this.arm();
  }

  async step(now: number, clock = this.clock) {
    if (this.working || this.closed) return;
    if (this.active && !this.active()) throw Error("invalid_binding");
    await this.using(async () => {
      if (this.sense) await this.sense(now);
      if (!this.closed && this.delivery) await this.delivery.advance();
      if (this.closed) return;
      await this.observer.observe(now, clock);
    });
  }

  close() { return this.#closing ??= this.#shutdown(); }
  async #shutdown() {
    this.closed = true;
    clearTimeout(this.#timer);
    // Draining a pending submission does not make it safe to replay.
    const deciding = this.observer.timerPending;
    try {
      try { this.closeView?.(); }
      finally { if (this.working) await new Promise<void>(resolve => { this.#drained = resolve; }); }
      if (!this.active || !deciding && this.active()) this.persist();
    }
    finally { try { await this.scene?.close(); } finally { this.lease.close(); } }
  }
}
