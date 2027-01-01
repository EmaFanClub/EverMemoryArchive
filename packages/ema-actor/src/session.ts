import { hash, randomUUID } from "node:crypto";

/**
 * One committed log, one replaceable model handle. A change of listener
 * changes the task's permissions, not the actor who experienced the turn.
 */
export interface ActorSession {
  /** Stable for the lifetime of this log. Only an explicit reset starts another. */
  id: string;
  /** Existing history is still readable, but must not be archived a second time. */
  start: number;
  handle?: string;
  transport: "penguin" | "host";
  binding: string;
  /** End of the warm delta we have accounted for, excluding the gaps below. */
  seen: number;
  /** First private exchange submitted on this handle, not on an older one. */
  privateFrom?: number;
  /** Unpresented positions below seen, as successive [start,end) gaps. */
  late?: readonly number[];
  episodes?: string;
  /** Positions already brought back for this handle, not copies of the text. */
  recalled?: readonly number[];
}

export type ActorWrite = "write" | "commit" | "unchanged" | "conflict";

interface ActorLog {
  personaId: string;
  agentId: string;
  resetId?: string;
  actorSession?: ActorSession;
  messages: { actorTurn?: number }[];
}

interface Projection<Shared> {
  context: string;
  included?: string[];
  episodeKey?: string;
  recalled?: readonly number[];
  presented?: readonly number[];
  privateWords?: readonly string[];
  shared?: Shared;
}

interface Reading<Log, Shared> {
  project(active?: ActorSession): Projection<Shared> | undefined;
  submitted?(check: () => void): void;
  commit?(saved: Log, positions: readonly number[], check: () => void): void;
  failed?(): void;
}

/** The installation supplies the transport, original evidence and actual
 * action grants. It holds the foreground lease, never a long write transaction. */
export interface ActorConnection<Log extends ActorLog, Result extends { sessionId: string }, Shared = unknown> {
  transport: ActorSession["transport"];
  project: string;
  identity: string;
  grant?: string;
  store: { update(seed: Log, change: (latest: Log) => ActorWrite, receiptKey?: string): Log };
  checkGrant(): void;
  input: {
    origin?: string; header?: string; current?: string; prompt: string; facts?: readonly string[];
    transient?: boolean; privateTurn?: boolean; signal?: AbortSignal;
    /** World writes each confirmed post immediately with this anchor and returns its actual [start,end). */
    receipts?: { confirmed: { start: number; end: number }[]; anchor?: ActorSession };
    receiptKey?: string;
    /** Settle the turn and return only local rows still to be saved, never the model's final text. */
    finish?(result: Result): readonly Log["messages"][number][] | void;
  };
  actions?: {
    references: readonly string[];
    open(id: string, active: ActorSession | undefined, privateWords: readonly string[], coldWords: () => readonly string[]): () => Promise<void>;
  };
  prepare(active?: ActorSession, bound?: ActorSession, signal?: AbortSignal): Reading<Log, Shared> | Promise<Reading<Log, Shared>>;
  /** Transport awaits prompt (after resolving a warm handle), calls beforeSubmit immediately
   * before sending, onSubmitted only after acceptance, and returns the session that ran it. */
  run(prompt: (id?: string) => Promise<string>, options: {
    sessionId?: string;
    signal: AbortSignal;
    beforeSubmit(id: string, reserve?: (id: string) => void): void;
    onSubmitted(): void;
  }): Promise<Result>;
}

/** A new binding starts at the snapshot. Replacing its handle does not
 * acknowledge missing inputs: only a submitted slice or real writes can. */
function advance(previous: ActorSession | undefined, before: number, presented: readonly number[], written: readonly number[]) {
  const from = previous?.seen ?? before;
  const delivered = [...presented, ...written].sort((a,b) => a-b);
  const seen = Math.max(from, (delivered.at(-1) ?? -1) + 1);
  const gaps = [...(previous?.late ?? []), from, seen];
  const late: number[] = [];
  let next = 0;
  for (let j=0; j<gaps.length; j+=2) {
    let start = gaps[j];
    const end = gaps[j+1];
    while (next < delivered.length && delivered[next] < end) {
      const i = delivered[next++];
      if (i < start) continue;
      if (start < i) late.push(start, i);
      start = i+1;
    }
    if (start < end) late.push(start, end);
  }
  return late.length ? { seen, late } : { seen };
}

/** The host serializes user and World messages or selected observations.
 * The model speaks only through an authorized post, not its final text.
 * Silence can succeed. Private chat saves a local pair; World posts are
 * saved on each ACK even if the model fails. Only success can keep a handle. */
export async function runActorSession<Log extends ActorLog, Result extends { sessionId: string }, Shared>(
  start: Log, connection: ActorConnection<Log, Result, Shared>,
) {
  const { transport, project, identity, grant, store, input, actions, checkGrant } = connection;
  const { transient, receipts } = input;
  const binding = hash("sha256", JSON.stringify([
    start.personaId, start.agentId, start.resetId, project, transport, identity, grant,
  ]));
  const before = start.messages.length;
  const previous = start.actorSession;
  const cursor = previous?.binding === binding && previous.seen <= before ? previous : undefined;
  const bound = transient ? undefined : cursor;
  const active = bound?.handle ? bound : undefined;
  const current = (id?: string) => active?.handle === id ? active : undefined;

  // Anchor the first confirmed batch at this snapshot, not at a later success.
  const anchor = previous ?? { id: "actor-" + randomUUID(), start: before, transport, binding, seen: before };
  if (receipts && !previous) receipts.anchor = anchor;

  const cancel = new AbortController();
  const signal = input.signal ? AbortSignal.any([cancel.signal, input.signal]) : cancel.signal;
  const reading = connection.prepare(active, bound, signal);
  let prepared: { memory: Reading<Log, Shared>; slice: Projection<Shared> } | undefined;
  let close: (() => Promise<void>) | undefined;

  // Select the input only after transport has resolved the handle (including a 404 replacement).
  async function prompt(id?: string) {
    const memory = await reading;
    signal.throwIfAborted();
    const slice = memory.project(current(id));
    if (!slice) throw Error("invalid_binding");
    prepared = { memory, slice };
    const { origin = "", header, current: perception, prompt: message, facts = [] } = input;
    return origin + [header, perception, slice.context, message, ...facts, ...(actions?.references ?? [])].filter(Boolean).join("\n");
  }

  function beforeSubmit(id: string, reserve?: (id: string) => void) {
    if (!prepared) throw Error("Missing actor input");
    const { memory, slice } = prepared;
    const borrowed = current(id);
    close = actions?.open(id, borrowed, slice.privateWords ?? [], () => memory.project()?.privateWords ?? []);
    reserve?.(id);
    // Even a lost response may leave the model remembering this request.
    if (borrowed) store.update(start, latest => {
      const held = latest.actorSession;
      if (!held || latest.agentId !== start.agentId || latest.messages.length < before ||
          JSON.stringify(held) !== JSON.stringify(borrowed)) return "conflict";
      delete held.handle;
      return "write";
    });
  }

  let model: Promise<Result> | undefined;
  let res: Result, saved: Log;
  const positions: number[] = [];
  try {
    model = connection.run(prompt, {
      sessionId: active?.handle, signal, beforeSubmit,
      onSubmitted() { prepared?.memory.submitted?.(checkGrant); },
    }).finally(() => close?.());
    [res] = await Promise.all([model, reading]);
    if (!prepared) throw Error("Missing actor input");

    const localRows = input.finish?.(res);
    checkGrant();
    const resumed = current(res.sessionId);
    const { presented = [], episodeKey, recalled } = prepared.slice;
    if (presented.some(i => !Number.isSafeInteger(i) || i < 0 || i >= before)) throw Error("Invalid projection");

    saved = store.update(start, latest => {
      const end = latest.messages.length;
      if (latest.personaId !== start.personaId || latest.agentId !== start.agentId ||
          latest.resetId !== start.resetId || end < before ||
          (latest.actorSession && latest.actorSession.id !== anchor.id)) return "conflict";

      // Never attribute a device receipt between two confirmed posts to this turn.
      for (const range of receipts?.confirmed ?? []) {
        if (!Number.isSafeInteger(range.start) || !Number.isSafeInteger(range.end) ||
            range.start < before || range.end > end || range.start >= range.end) return "conflict";
        for (let i = range.start; i < range.end; ++i) positions.push(i);
      }
      for (const line of localRows ?? []) {
        positions.push(latest.messages.length);
        latest.messages.push({ ...line, actorTurn: end + 1 });
      }
      const next: ActorSession = {
        id: anchor.id, start: anchor.start, transport, binding,
        ...advance(cursor, before, presented, positions),
      };
      if (!transient) {
        next.handle = res.sessionId;
        const first = resumed?.privateFrom ?? (input.privateTurn ? positions[0] : undefined);
        if (first !== undefined) next.privateFrom = first;
        if (episodeKey) next.episodes = episodeKey;
        if (recalled?.length) next.recalled = recalled;
      }
      if (!positions.length && JSON.stringify(latest.actorSession) === JSON.stringify(next)) return "unchanged";
      latest.actorSession = next;
      return "commit";
    }, input.receiptKey);
  } catch (error) {
    cancel.abort();
    const [reader] = await Promise.allSettled([reading, model]);
    if (reader.status === "fulfilled") reader.value.failed?.();
    throw error;
  }
  prepared.memory.commit?.(saved, positions, checkGrant);
  return { res, saved, included: prepared.slice.included ?? [], shared: prepared.slice.shared };
}
