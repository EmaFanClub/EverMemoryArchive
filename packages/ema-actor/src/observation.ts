import type { PostTarget, World } from "@prism-shadow/ema-action";
import { copies } from "@prism-shadow/ema-action/private-quote.js";
import type { ActorEvent } from "@prism-shadow/ema-cognition/context-perception.js";
import { attentionDue, attentionDeadline, completedDeadline, retryAttention, type AttentionState } from "@prism-shadow/ema-cognition/attention.js";
import { Perception, type AttentionEvidence } from "@prism-shadow/ema-cognition/world-attention.js";
import { observationPrompt } from "@prism-shadow/ema-cognition/world-turn.js";
import type { ActorStoreChat } from "@prism-shadow/ema-transcript/reader.js";
import type { SharedRecall } from "@prism-shadow/ema-world/contact.js";
import { actorFaults } from "@prism-shadow/ema-world/trajectory.js";
import { runActorSession, type ActorConnection } from "./session.js";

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
export type ActorAnswer = { included?: readonly string[]; shared?: readonly SharedRecall[] };

/** Turn one admitted view into the actor's input and actual opportunities to act.
 * The host has bound the session, validated the recipient and supplied its meter. */
export async function observeWorld<Result extends { sessionId: string }>(
  start: ActorStoreChat, connection: ActorConnection<Result>, view: WorldObservation, peer?: ContactTarget,
) {
  const {event, facts, speech, recipient, room} = view;
  const {included, shared} = await runActorSession(start, connection, {
    ...observationPrompt(event, facts, peer?.outgoing), scene: room && { room }, onSubmitted: view.submitted,
    targets: speech ? [speech, ...(recipient?.targets ?? [])] : recipient?.targets,
  });
  return {included, shared};
}

/** Synchronous, one instance per running actor. Times are Unix seconds. */
export type Notebook = {
  observe(input:{at:number; kind:string; facts:Readonly<Record<string,unknown>>}):readonly string[]|undefined;
  record(receipt:{at:number; source:string; action:string; status:string;
    turn?:number|null; ticket?:string}):void;
};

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
export type AttentionSample = Pick<AttentionState, "event" | "busy" | "occupied" | "blocked" | "slots"> & {
  world: string;
  scene?: unknown;
  evidence: Iterable<AttentionEvidence>;
  spent: Iterable<string>;
};
export type ObservationTurn = {
  scene?: unknown;
  change?: ReturnType<Perception["sample"]>;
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

// The runtime owns its timer and checkpoint. The observer reads and commits
// the same live state, not a second alarm or a snapshot of the scene.
interface Source extends ContactOwner {
  readonly binding?: { persona: string };
  readonly actionEnd?: number;
  readonly memory: Notebook | null;
  next: number;
  turn: ObservationTurn | null;
  errors: number;
  fault: string | null;
  notice: string;
  active?(): boolean;
  live(turn: ObservationTurn): boolean;
  idleUntil(now: number): number;
  emit(now: number): void;
  attention?(now: number): AttentionSample;
  observation?(turn: ObservationTurn, clock: () => number): WorldObservation;
  observe(view: WorldObservation): Promise<ActorAnswer | void>;
  finishTurn?(turn: ObservationTurn, answer: ActorAnswer, clock: () => number): string | Promise<string>;
}

export class Observer {
  readonly perception = new Perception();
  readonly #notices = new Set<Notice>();
  readonly #foreground = new Set<string>();

  readonly #source: Source;

  constructor(source: Source) { this.#source = source; }

  get timerPending() { return this.#source.turn?.kind === "timer"; }
  private get backoff() { return this.#source.errors > 0 || this.#source.fault === "budget_limit"; }

  health() {
    const {turn, fault} = this.#source;
    const mode: "deciding" | "deferred" | "ready" = turn ? "deciding" : this.backoff ? "deferred" : "ready";
    return {mode, fault: fault === "budget_limit" || fault && actorFaults.turn.includes(fault) ? fault : null};
  }

  actionStarted(now: number, duration?: number) {
    const source = this.#source;
    source.next = attentionDeadline(now, source.idleUntil, source.actionEnd, duration);
    if (source.turn) source.turn.scheduled = true;
  }

  actionFinished(since: number, now: number) {
    const source = this.#source;
    source.next = completedDeadline(since, now, source.next);
  }

  readonly hear = (world: string, valid: () => boolean) => {
    const ref = {world, valid};
    this.#notices.add(ref);
    if (this.#notices.size > 16) this.#notices.delete(this.#notices.values().next().value!);
    return () => this.#notices.delete(ref);
  };

  includeNotices(turn: ObservationTurn, facts: Record<string, unknown> & {heard?: Record<string, number>}) {
    turn.notices = [];
    for (const ref of this.#notices) {
      if (!ref.valid()) { this.#notices.delete(ref); continue; }
      turn.notices.push(ref);
      const heard: Record<string, number> = facts.heard ??= Object.create(null);
      heard[ref.world] = (heard[ref.world] ?? 0) + 1;
    }
    return facts;
  }

  // An admitted incoming turn owns the foreground until the receipt settles.
  input(ref: string, stage: string) {
    const wasBusy = this.#foreground.size > 0;
    if (stage === "queued" || stage === "batched") this.#foreground.add(ref);
    else if (["done", "failed", "unrouted", "changed"].includes(stage)) this.#foreground.delete(ref);
    if (wasBusy === (this.#foreground.size > 0)) return false;
    const {turn, delivery} = this.#source;
    if (this.#foreground.size) {
      if (turn?.kind === "timer" && !turn.pending?.via) delete turn.q?.targets;
      else if (turn) turn.interrupted = true;
      if (delivery) {
        delivery.interrupted = true;
        delivery.at = this.#source.clock();
      }
    }
    return true;
  }

  next(now: number) {
    const source = this.#source;
    const sample = source.attention?.(now);
    const change = sample && this.perception.sample(now,
      {world:sample.world, actor:source.binding?.persona ?? "offline"}, sample.evidence, sample.spent);
    const due = attentionDue({
      ...sample, change, now, next:source.next,
      foreground: !!source.delivery || this.#foreground.size > 0,
      backoff:this.backoff, retryable:source.fault !== null && actorFaults.transport.includes(source.fault),
    });
    return {...due, scene:sample?.scene, change:change?.rows.length ? change : undefined};
  }

  /** Reserve just one offer. Delivery waits until this turn and its channel
   * have been checked again, after the session returns. */
  recipient(turn: ObservationTurn, privateText: (text: string) => boolean, current?: () => boolean): WorldObservation["recipient"] {
    const source = this.#source;
    const {q} = turn;
    const targets = q?.targets?.filter(target => typeof target.prepare === "function");
    if (!targets?.length || !source.channel) return;
    return {
      current: source.channel.audience,
      targets: targets.map(target => ({
        label: target.label,
        post: (messages, check) => {
          check();
          if (!source.live(turn) || (current && !current()) || turn.pending || turn.receipt || !q?.targets?.includes(target))
            return {stage: "rejected", reason: "unavailable"};
          const start = target.prepare(messages, privateText);
          if (!start) return {stage: "rejected", reason: "message"};
          turn.pending = {via: target.via, start};
          return {stage: "queued"};
        },
      })),
    };
  }

  /** Re-sample after the World has advanced. A timer can wake for a delivery
   * or for a change that has already gone away; neither requires a new turn. */
  async observe(now: number, clock: () => number) {
    const source = this.#source;
    const due = this.next(now);
    if (due.at > now) return source.emit(now);
    const turn: ObservationTurn = {kind:due.trigger, start:now, scene:due.scene, change:due.change, notices:[]};
    source.turn = turn;
    let status = "interrupted", fault: string | undefined;
    try {
      const channel = source.channel;
      const view = this.admit(turn, clock);
      const answer = await source.observe(view) ?? {};
      if (source.closed && source.active) return;
      if (source.active && !source.active()) throw Error("invalid_binding");
      turn.answer?.(answer);
      const pending = turn.pending;
      if (pending?.via && (!source.live(turn) || !channel || source.channel !== channel ||
        !await pending.start(turn.revision, clock()))) status = "expired";
      else if (source.finishTurn) status = await source.finishTurn(turn, answer, clock);
      else {
        source.notice = "";
        status = "ok";
      }
    } catch (error) {
      if (source.closed && source.active) return;
      ({status, fault} = this.failure(turn, error, clock));
    } finally {
      this.settle(turn, clock(), status, fault);
    }
  }

  observeMemory(turn: ObservationTurn, facts: Record<string, unknown>) {
    try { return this.#source.memory?.observe({at: turn.start, kind: turn.kind, facts}); }
    catch { return undefined; }
  }

  // With no physical scene, the actor can still notice the time, hear from
  // other Worlds, recall earlier events and reach an authorised contact.
  private clockView(turn: ObservationTurn): WorldObservation {
    const source = this.#source;
    const facts = this.includeNotices(turn, {time: new Date(turn.start * 1000).toISOString()});
    if (source.notice) facts.notice = source.notice;
    const memories = this.observeMemory(turn, facts);
    turn.q = {memories};
    if (this.timerPending && source.channel?.offers) turn.q.targets = source.channel.offers(source, turn.start);
    return {
      event: "clock", facts: {...facts, memories},
      recipient: this.recipient(turn, text => copies(text, memories)),
    };
  }

  private admit(turn: ObservationTurn, clock: () => number) {
    const source = this.#source;
    const view = source.observation ? source.observation(turn, clock) : this.clockView(turn);
    const {valid, submitted} = view;
    view.valid = () => source.live(turn) && (!valid || valid()) &&
      turn.notices.every(ref => this.#notices.has(ref) && ref.valid());
    // Only an accepted task consumes the observed prefix. Later changes wait.
    view.submitted = () => {
      if (turn.submitted) return;
      turn.submitted = true;
      for (const ref of turn.notices) this.#notices.delete(ref);
      submitted?.();
    };
    if (turn.kind === "timer") source.persist();
    source.emit(turn.start);
    return view;
  }

  private failure(turn: ObservationTurn, error: unknown, clock: () => number) {
    const source = this.#source;
    const info = error && typeof error === "object" ? error : {};
    const message = "message" in info && typeof info.message === "string" ? info.message : "";
    if (source.binding && ["invalid_binding", "disconnected"].includes(message)) throw error;
    if (message === "expired") return {status:"expired"};
    const renew = "renew" in info && typeof info.renew === "number" ? info.renew : undefined;
    const fault = renew ? undefined : message === "pricing_missing" || message === "model_missing" ? "setup"
      : actorFaults.turn.includes(message) ? message : "transport";
    if (turn.kind !== "timer" || !renew && turn.scheduled) return {status:renew ? "budget" : "failed", fault};
    const {stage, ...retry} = retryAttention(source.errors, {now:clock(), error:fault ?? "budget_limit", renew});
    Object.assign(source, retry);
    if (renew) source.notice = "今日额度预留不足，明天再想";
    else if (!source.notice || fault !== "action") source.notice = "暂时无法回应";
    return {status:stage, fault};
  }

  private settle(turn: ObservationTurn, end: number, status: string, fault?: string) {
    const source = this.#source;
    source.turn = null;
    if (turn.kind === "timer" && ["ok", "expired", "failed"].includes(status)) {
      if (status !== "expired" || turn.submitted) { source.fault = null; source.errors = 0; }
      if (!turn.scheduled || source.next <= end) source.next = attentionDeadline(end, source.idleUntil, source.actionEnd);
    }
    turn.finish?.(end, status, fault);
    if (status !== "interrupted") {
      source.persist();
      source.emit(end);
    }
  }
}
