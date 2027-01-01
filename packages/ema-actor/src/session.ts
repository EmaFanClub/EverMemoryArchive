import { hash, randomUUID } from "node:crypto";
import type { PostTarget, Worlds } from "@prism-shadow/ema-action";
import type { OpenTurn, Slice, TurnMemory } from "@prism-shadow/ema-memory";
import type { EmaInput } from "@prism-shadow/ema-world/interfaces.js";
import type { ActorSession, ActorStoreChat, ActorStoreMessage } from "@prism-shadow/ema-transcript/reader.js";
import type { ActorStore, ActorWrite } from "@prism-shadow/ema-transcript/store.js";
import { actionsFor, type ActionAccess } from "./actions.js";

const turns = new Map<string, Promise<void>>();

/** A waiting caller can leave, but never bypass its predecessor. A started turn
 * owns its place until it settles, including any late acknowledgements. */
export function inActorTurn<T>(key: string, fn: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  const prev = turns.get(key) ?? Promise.resolve();
  return new Promise<T>((resolve, reject) => {
    const cancel = () => reject(signal?.reason);
    if (signal?.aborted) return cancel();
    signal?.addEventListener("abort", cancel, { once:true });
    const tracked = prev.then(async () => {
      signal?.removeEventListener("abort", cancel);
      try {
        signal?.throwIfAborted();
        resolve(await fn());
      }
      catch (error) { reject(error); }
      finally { if (turns.get(key) === tracked) turns.delete(key); }
    });
    turns.set(key, tracked);
  });
}

// Follow the queue, never join it: new foreground work must not wait for a reader.
export async function whenActorIdle(key: string) {
  for (let tail = turns.get(key); tail; tail = turns.get(key)) await tail;
}

/** One model task per leased turn. Only its successful completion can leave a reusable handle. */
export async function runActorSession<Result extends TaskResult>(
  start: ActorStoreChat, connection: ActorConnection<Result>, input: SessionInput,
) {
  const session = bindLog(start, connection, input);
  const cancel = new AbortController();
  const external = connection.turn.signal;
  const signal = external ? AbortSignal.any([cancel.signal, external]) : cancel.signal;
  const reading = readMemory(connection, session.bound, signal);
  const model = interact(session, connection, reading, signal);
  let result, committed;
  try {
    [result] = await Promise.all([model, reading]);
    committed = commitTurn(session, connection, result);
  } catch (error) {
    cancel.abort();
    if (result) result.memory.failed?.();
    else {
      const [reader] = await Promise.allSettled([reading, model]);
      if (reader.status === "fulfilled") reader.value.failed?.();
    }
    throw error;
  }

  const { saved, positions } = committed;
  result.memory.commit?.(saved, positions, connection.checkGrant);
  return { res: result.res, saved, included: result.recall.included ?? [], shared: result.recall.shared };
}

function bindLog<Result extends TaskResult>(
  start: ActorStoreChat, { transport, project, identity, grant, turn }: ActorConnection<Result>, input: SessionInput,
) {
  const binding = hash("sha256", JSON.stringify([
    start.personaId, start.agentId, start.resetId, project, transport, identity, grant,
  ]));
  const before = start.messages.length;
  const previous = start.actorSession;
  const anchor = {
    id: previous?.id ?? "actor-" + randomUUID(),
    start: previous?.start ?? before, transport, binding, seen: before,
  };
  const cursor = previous?.binding === binding && previous.seen <= before ? previous : undefined;
  if (input.reply && !previous && !input.privateTurn) input.reply.anchor = anchor;
  return { start, input, anchor, cursor, bound: turn.transient ? undefined : cursor };
}

async function readMemory<Result extends TaskResult>(
  { memory, turn, perception: { batch, now, cue } }: ActorConnection<Result>,
  bound: ActorSession | undefined, signal: AbortSignal,
) {
  if (!batch || turn.transient || !memory.prepare) return memory;
  turn.validate();
  return await memory.prepare({ batch, now, cue, bound, signal, validate: turn.validate }) ?? memory;
}

async function interact<Result extends TaskResult>(
  { start, bound, input }: ReturnType<typeof bindLog>,
  connection: ActorConnection<Result>,
  reading: Promise<TurnMemory>, signal: AbortSignal,
) {
  const { perception, actions: access, store, checkGrant } = connection;
  const actions = access && actionsFor(access, start, store, input);
  let selected: SelectedMemory | undefined;
  let close: (() => Promise<void>) | undefined;

  // Only the actual handle can reuse earlier memory or private speech.
  const prompt = async (id?: string) => {
    const memory = await reading;
    signal.throwIfAborted();
    const resumed = id && id === bound?.handle ? bound : undefined;
    const recall = memory.forSession(resumed);
    selected = { memory, recall, resumed };
    const { origin = "", current, hints = [] } = perception;
    return origin + [input.header, recall.context, current, input.prompt, ...hints, ...(actions?.references ?? [])].filter(Boolean).join("\n");
  };
  // Resolve a warm handle (including 404) or overlap the handshake with real work.
  const pending = perception.hints || (!connection.turn.transient && connection.memory.prepare && perception.batch?.length);
  const res = await connection.run(bound?.handle || pending ? prompt : await prompt(), {
    sessionId: bound?.handle, signal,
    beforeSubmit(id) {
      connection.turn.validate();
      if (!selected) throw Error("Missing actor input");
      const { memory, recall, resumed } = selected;
      close = actions?.open(id, resumed, recall.privateWords ?? [], () => memory.forSession().privateWords ?? []);
      connection.turn.reserve?.();
      if (resumed) store.update(start, latest => withdrawHandle(latest, start.agentId, resumed));
    },
    onSubmitted() {
      input.onSubmitted?.();
      selected?.memory.submitted?.(checkGrant);
    },
  }).finally(() => close?.());
  if (!selected) throw Error("Missing actor input");
  return { res, ...selected };
}

// A lost response does not mean that a reused model forgot the request.
function withdrawHandle(latest: ActorStoreChat, agentId: string, resumed: ActorSession): ActorWrite {
  const held = latest.actorSession;
  if (!held || latest.agentId !== agentId || JSON.stringify(held) !== JSON.stringify(resumed)) return "conflict";
  delete held.handle;
  return "write";
}

function commitTurn<Result extends TaskResult>(
  { start, input, anchor, cursor }: ReturnType<typeof bindLog>,
  { turn, store, checkGrant }: ActorConnection<Result>,
  { res, recall, resumed }: SelectedMemory & { res: Result },
) {
  turn.finish?.(res);
  const local = input.reply?.remaining() ?? [];
  checkGrant();
  const positions = input.reply?.positions ?? [];
  const { presented = [], episodeKey, recalled } = recall;
  const before = anchor.seen;
  if (presented.some(i => !Number.isSafeInteger(i) || i < 0 || i >= before)) throw Error("Invalid history position in model input");
  const saved = store.update(start, latest => {
    const end = latest.messages.length;
    if (latest.agentId !== start.agentId || (latest.actorSession && latest.actorSession.id !== anchor.id)) return "conflict";
    if (positions.some(i => !Number.isSafeInteger(i) || i < before || i >= end)) return "conflict";
    for (const line of local) {
      positions.push(latest.messages.length);
      latest.messages.push({ ...line, actorTurn: end + 1 });
    }
    const next: ActorSession = { ...anchor, ...advance(cursor, before, presented, positions) };
    if (!turn.transient) {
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
  return { saved, positions };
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

type TaskResult = { sessionId: string };

export interface SessionInput {
  prompt: string;
  header?: string;
  targets?: readonly PostTarget[];
  route?: Worlds;
  scene?: Worlds;
  privateTurn?: boolean;
  receiptKey?: string;
  onSubmitted?(): void;
  reply?: {
    anchor?: ActorSession;
    positions?: number[];
    remaining(): readonly ActorStoreMessage[];
  };
}

interface SelectedMemory {
  memory: TurnMemory;
  recall: Slice;
  resumed?: ActorSession;
}

export interface ActorConnection<Result extends TaskResult> {
  transport: ActorSession["transport"];
  project: string;
  identity: string;
  grant?: string;
  /** The store fences the log generation and immutable prefix before applying either write. */
  store: Pick<ActorStore, "append" | "update" | "head">;
  checkGrant(): void;
  perception: {
    now: number;
    batch?: readonly EmaInput[];
    cue?: string;
    origin?: string;
    current?: string;
    hints?: readonly string[];
  };
  turn: {
    validate(): void;
    transient?: boolean;
    signal?: AbortSignal;
    reserve?(): void;
    finish?(result: Result): void;
  };
  actions?: ActionAccess;
  memory: OpenTurn;
  /** Transport resolves a deferred prompt against the actual handle and calls beforeSubmit immediately
   * before sending, onSubmitted only after acceptance, and returns the session that ran it. */
  run(prompt: string | ((id?: string) => Promise<string>), options: {
    sessionId?: string;
    signal: AbortSignal;
    beforeSubmit(id: string): void;
    onSubmitted(): void;
  }): Promise<Result>;
}
