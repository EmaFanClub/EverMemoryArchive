import type { PostTarget, World } from "@prism-shadow/ema-action";
import { copies } from "@prism-shadow/ema-action/private-quote.js";
import type { ActorEvent } from "@prism-shadow/ema-cognition/context-perception.js";
import {
  attentionDue, resumeAttention, retryAttention, attentionDeadline, completedDeadline, idleDeadline, restorableClock, type AttentionState,
} from "@prism-shadow/ema-cognition/attention.js";
import type { ConversationLens, ConversationVisualPorts, RoomPort } from "@prism-shadow/ema-world/scene";
import type { SharedRecall } from "@prism-shadow/ema-world/contact.js";
import { actorFaults } from "@prism-shadow/ema-world/trajectory.js";
import { acquireRuntimeLease } from "./runtime-lease.js";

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

export type ContactTarget = {world:string; channel:string; outgoing:boolean};
export type WorldObservation = {
  valid?():boolean; submitted?():void;
  /** Selected changes for private recall. */
  association?:string;
  recipient?:{
    current():ContactTarget | undefined;
    targets:readonly PostTarget[];
  };
  room?:World;
  speech?:PostTarget;
  event:ActorEvent; addressed?:boolean; facts?:unknown;
};
export type ScenePort = Partial<RoomPort> & {
  world?(request:object):Promise<{ok?:unknown;reason?:unknown;device?:unknown;delay?:unknown;frame?:unknown;stage?:unknown;id?:unknown;label?:unknown}>;
  body?():unknown;
  glance?(token:string,phase:"begin"|"posted"|"end"):boolean;
  remoteActivityHint?(activity:unknown,at:number,now:number):string;
  openResidentRoom?():Promise<()=>Promise<void>>;
};
// Only the host lifecycle crosses plugin declaration boundaries.
export interface LiveSource {
  readonly scene?: { close(): Promise<void> };
  attach(saved: Record<string, unknown> | undefined, now: number, opts: ObservationOptions): void | Promise<void>;
  channel: ActorChannel | null;
  clock(): number;
  persist(): void;
  emit(now: number): void;
  live(): boolean;
  input(ref: string, stage: string): void;
  hear(world: string, valid: () => boolean): () => boolean;
  start(fail: Fail): void;
  close(): Promise<void>;
}

export type Residence = {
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

/** Synchronous, one instance per running actor. Times are Unix seconds. */
export type Notebook = {
  observe(input:{at:number; kind:string; facts:Readonly<Record<string,unknown>>}):readonly string[]|undefined;
  record(receipt:{at:number; source:string; action:string; status:string;
    turn?:number|null; ticket?:string}):void;
};
/** prior() returns undefined when no World provides a notebook. */
export type AutonomousMemory = (owner:{id:string; prior():Notebook|undefined})=>Notebook|undefined;

type Clock = () => number;
export type ActorReport = {
  activity?: string;
  activityLabel?: string;
  nextAt: number;
  attention: "ready" | "deciding" | "deferred";
  reason?: string;
};
export type ActorAnswer = { included?: readonly string[]; shared?: readonly SharedRecall[] };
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

export interface ContactOwner {
  clock(): number;
  lineAttempt: number;
  persist(): void;
  readonly closed: boolean;
  readonly channel: ActorChannel | null;
  readonly turn: { interrupted?: boolean } | null;
  delivery: { at: number; interrupted?: boolean; advance(): Promise<void> } | null;
  record(event: { source: string; action: string; status: string; at: number }): void;
}
type Start = (revision: number | undefined, now: number) => Promise<boolean | undefined>;
type Offer = {
  via: string;
  label: string;
  prepare(messages: readonly string[], privateText: (text: string) => boolean): Start | undefined;
};
export interface ActorChannel {
  audience(): ContactTarget | undefined;
  accepts(text: unknown): boolean;
  offers?(owner: ContactOwner, now: number): readonly Offer[];
}

type Notice = { world: string; valid(): boolean };
type Sample = Pick<AttentionState, "event" | "busy" | "change" | "occupied" | "blocked" | "slots"> & { scene?: unknown };
type Turn = Pick<Sample, "scene" | "change"> & {
  kind: ReturnType<typeof attentionDue>["trigger"];
  start: number;
  notices: Notice[];
  q?: { targets?: readonly Offer[]; memories?: readonly string[] };
  interrupted?: boolean;
  submitted?: boolean;
  scheduled?: boolean;
  revision?: number;
  pending?: { via: string; start: Start };
  receipt?: unknown;
  answer?(value: ActorAnswer): void;
  finish?(end: number, status: string, fault?: string): void;
};
type Lease = ReturnType<typeof acquireRuntimeLease>;
type Fail = (reason: string) => void;
const clock = () => Date.now() / 1000;
const rejected = (reason = "unavailable") => ({stage: "rejected", reason});

/** A local observation source with one alarm, one admitted turn and one writer.
 * A clock by itself has no physical state, visitor, journal or notebook. */
export class ObservationClock implements ContactOwner, LiveSource {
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
  attention?(now: number): Sample;
  sense?(now: number): Promise<void>;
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
    return {next, pending: this.pause, errors, fault, lineAttempt};
  }

  persist() { this.lease.commit(undefined, this.checkpoint()); }

  get pause() { return this.turn?.kind === "timer"; }
  get backoff() { return this.errors > 0 || this.fault === "budget_limit"; }
  health() {
    const mode: ActorReport["attention"] = this.turn ? "deciding" : this.backoff ? "deferred" : "ready";
    const fault = this.fault === "budget_limit" || this.fault && actorFaults.turn.includes(this.fault) ? this.fault : null;
    return {mode, fault};
  }
  emit(_now: number, activity?: string, activityLabel?: string) {
    const {mode: attention, fault} = this.health();
    this.report?.({...(activity && {activity}), ...(activityLabel && {activityLabel}),
      nextAt: this.next, attention, reason: fault ?? undefined});
  }

  #notices = new Set<Notice>();
  hear(world: string, valid: () => boolean) {
    const ref = {world, valid};
    this.#notices.add(ref);
    if (this.#notices.size > 16) this.#notices.delete(this.#notices.values().next().value!);
    return () => this.#notices.delete(ref);
  }

  includeNotices(turn: Turn, facts: Record<string, unknown> & {heard?: Record<string, number>}) {
    turn.notices = [];
    for (const ref of this.#notices) {
      if (!ref.valid()) { this.#notices.delete(ref); continue; }
      turn.notices.push(ref);
      const heard: Record<string, number> = facts.heard ??= Object.create(null);
      heard[ref.world] = (heard[ref.world] ?? 0) + 1;
    }
    return facts;
  }

  live(turn?: Turn) {
    return !this.closed && (!turn || this.turn === turn && !turn.interrupted) && (!this.active || this.active());
  }

  record(event: Parameters<Notebook["record"]>[0]) {
    try { this.memory?.record(event); }
    catch { /* A recall failure cannot invalidate an acknowledged World effect. */ }
  }

  observeMemory(turn: Turn, facts: Record<string, unknown>) {
    try { return this.memory?.observe({at: turn.start, kind: turn.kind, facts}); }
    catch { return undefined; }
  }

  recipient(turn: Turn, current: () => boolean, privateText: (text: string) => boolean): WorldObservation["recipient"] {
    const {q} = turn;
    const targets = q?.targets?.filter(target => typeof target.prepare === "function");
    if (!targets?.length || !this.channel) return;
    // Reservation is not delivery. The channel still rechecks the actual destination.
    return {
      current: this.channel.audience,
      targets: targets.map(target => ({
        label: target.label,
        post: (messages, check) => {
          check();
          if (!this.live(turn) || !current() || turn.pending || turn.receipt || !q?.targets?.includes(target))
            return rejected();
          const start = target.prepare(messages, privateText);
          if (!start) return rejected("message");
          turn.pending = {via: target.via, start};
          return {stage: "queued"};
        },
      })),
    };
  }

  observation(turn: Turn, _clock: Clock): WorldObservation {
    const facts = this.includeNotices(turn, {time: new Date(turn.start * 1000).toISOString()});
    if (this.notice) facts.notice = this.notice;
    const memories = this.observeMemory(turn, facts);
    turn.q = {memories};
    if (this.pause && this.channel?.offers) turn.q.targets = this.channel.offers(this, turn.start);
    return {
      event: "clock", facts: {...facts, memories},
      recipient: this.recipient(turn, () => true, text => copies(text, memories)),
    };
  }

  finishTurn(_turn: Turn, _answer: ActorAnswer, _clock: Clock): string | Promise<string> {
    this.notice = "";
    return "ok";
  }

  actionStarted(now: number, duration?: number) {
    this.next = attentionDeadline(now, this.idleUntil, this.actionEnd, duration);
    if (this.turn) this.turn.scheduled = true;
  }

  actionFinished(since: number, now: number) {
    this.next = completedDeadline(since, now, this.next);
  }

  #active = 0;
  #drained?: () => void;
  #closing?: Promise<void>;
  #foreground = new Set<string>();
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

  nextObservation(now: number) {
    const sample = this.attention?.(now);
    const due = attentionDue({
      ...sample, now, next: this.next,
      foreground: !!this.delivery || this.#foreground.size > 0,
      backoff: this.backoff, retryable: this.fault !== null && actorFaults.transport.includes(this.fault),
    });
    return {...due, scene: sample?.scene, change: sample?.change};
  }

  arm() {
    const fail = this.#fail;
    if (!fail || this.closed) return;
    const now = this.clock();
    const wake = this.working ? Infinity : Math.min(this.nextObservation(now).at,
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
    const wasBusy = this.#foreground.size > 0;
    if (stage === "queued" || stage === "batched") this.#foreground.add(ref);
    else if (["done", "failed", "unrouted", "changed"].includes(stage)) this.#foreground.delete(ref);
    if (wasBusy === (this.#foreground.size > 0)) return;
    if (this.#foreground.size) {
      const turn = this.turn;
      if (turn?.kind === "timer" && !turn.pending?.via) delete turn.q?.targets;
      else if (turn) turn.interrupted = true;
      if (this.delivery) {
        this.delivery.interrupted = true;
        this.delivery.at = this.clock();
      }
    }
    this.arm();
  }

  async step(now: number, clock = this.clock) {
    if (this.working || this.closed) return;
    if (this.active && !this.active()) throw Error("invalid_binding");
    await this.using(async () => {
      if (this.sense) await this.sense(now);
      if (!this.closed && this.delivery) await this.delivery.advance();
      if (this.closed) return;
      const due = this.nextObservation(now);
      if (due.at > now) return this.emit(now);
      await this.#decide({kind: due.trigger, start: now, scene: due.scene, change: due.change, notices: []}, clock);
    });
  }

  async #decide(turn: Turn, clock: Clock) {
    this.turn = turn;
    const {start} = turn;
    const timer = this.pause, channel = this.channel;
    let status = "interrupted", fault: string | undefined;
    try {
      const view = this.observation(turn, clock);
      const {valid, submitted} = view;
      view.valid = () => this.live(turn) && (!valid || valid()) &&
        turn.notices.every(ref => this.#notices.has(ref) && ref.valid());
      // Admission consumes only this prefix. Later facts wait for another turn.
      view.submitted = () => {
        if (turn.submitted) return;
        turn.submitted = true;
        for (const ref of turn.notices) this.#notices.delete(ref);
        submitted?.();
      };
      if (timer) this.persist();
      this.emit(start);
      const answer = await this.observe(view) ?? {};
      if (this.closed && this.active) return;
      if (this.active && !this.active()) throw Error("invalid_binding");
      turn.answer?.(answer);
      const pending = turn.pending;
      if (pending?.via && (!this.live(turn) || !channel || this.channel !== channel ||
        !await pending.start(turn.revision, clock()))) {
        status = "expired";
        return;
      }
      status = await this.finishTurn(turn, answer, clock);
    } catch (error) {
      if (this.closed && this.active) return;
      const info = error && typeof error === "object" ? error : {};
      const message = "message" in info && typeof info.message === "string" ? info.message : "";
      const renew = "renew" in info && typeof info.renew === "number" ? info.renew : undefined;
      if (this.binding && ["invalid_binding", "disconnected"].includes(message)) throw error;
      if (message === "expired") status = "expired";
      else {
        if (!renew) fault = message === "pricing_missing" || message === "model_missing" ? "setup"
          : actorFaults.turn.includes(message) ? message : "transport";
        status = renew ? "budget" : "failed";
        if (timer && (renew || !turn.scheduled)) {
          const {stage, ...retry} = retryAttention(this.errors, {now: clock(), error: fault ?? "budget_limit", renew});
          Object.assign(this, retry);
          status = stage;
          if (renew) this.notice = "今日额度预留不足，明天再想";
          else if (!this.notice || fault !== "action") this.notice = "暂时无法回应";
        }
      }
    } finally {
      this.turn = null;
      const end = clock();
      if (timer && ["ok", "expired", "failed"].includes(status)) {
        if (status !== "expired" || turn.submitted) { this.fault = null; this.errors = 0; }
        if (!turn.scheduled || this.next <= end) this.next = attentionDeadline(end, this.idleUntil, this.actionEnd);
      }
      turn.finish?.(end, status, fault);
      if (status !== "interrupted") {
        this.persist();
        this.emit(end);
      }
    }
  }

  close() { return this.#closing ??= this.#shutdown(); }
  async #shutdown() {
    this.closed = true;
    clearTimeout(this.#timer);
    // Draining a pending submission does not make it safe to replay.
    const deciding = this.pause;
    try {
      try { this.closeView?.(); }
      finally { if (this.working) await new Promise<void>(resolve => { this.#drained = resolve; }); }
      if (!this.active || !deciding && this.active()) this.persist();
    }
    finally { try { await this.scene?.close(); } finally { this.lease.close(); } }
  }
}
