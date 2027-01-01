import { hash, randomUUID } from "node:crypto";
import type { PostTarget, Worlds } from "@prism-shadow/ema-action";
import type { OpenTurn, Slice, TurnMemory } from "@prism-shadow/ema-memory";
import type { EmaInput } from "@prism-shadow/ema-world/interfaces.js";
import type { ActorSession, ActorStoreChat, ActorStoreMessage } from "@prism-shadow/ema-transcript/reader.js";
import type { ActorStore } from "@prism-shadow/ema-transcript/store.js";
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

/** All three entrances already hold this actor's turn. The model can act while
 * it runs; its final prose is never a line in the conversation. */
export async function runActorSession<Result extends TaskResult>(actor: ActorTurn<Result>, input: SessionInput) {
  const { start, perception, actions, store, checkGrant, signal: external } = actor;
  external?.throwIfAborted();
  const log = openLog(actor, input);
  const choices = actions && actionsFor(actions, start, store, input);
  const cancel = new AbortController();
  const signal = external ? AbortSignal.any([external, cancel.signal]) : cancel.signal;

  // Let Penguin find the session while memory reads the original experience.
  const reading = readMemory(actor, log.bound, signal);
  let heard: { id: string; memory: TurnMemory; recall: Slice; resumed?: ActorSession; sent: boolean } | undefined;
  let close: (() => Promise<void>) | undefined;
  let task: Promise<Result> | undefined;
  let res, record;
  try {
    task = actor.run(prompt, { sessionId: log.bound?.handle, signal, beforeSubmit, onSubmitted })
      .finally(() => close?.());
    [res] = await Promise.all([task, reading]);
    if (!heard?.sent || res.sessionId !== heard.id) throw Error("Invalid actor session");
    actor.finish?.(res);
    signal.throwIfAborted();
    record = log.commit(heard.id, heard.recall, heard.resumed);
  } catch (error) {
    cancel.abort();
    const [reader] = await Promise.allSettled([reading, task]);
    if (reader.status === "fulfilled") reader.value.failed?.();
    throw error;
  }

  const { saved, positions } = record;
  heard.memory.commit?.(saved, positions, checkGrant);
  return { res, saved, included: heard.recall.included ?? [], shared: heard.recall.shared };

  async function prompt(id: string) {
    const memory = await reading;
    signal.throwIfAborted();
    if (heard?.sent) throw Error("Actor turn already submitted");
    // A replacement session did not hear the old one, even in the same chat.
    const resumed = id === log.bound?.handle ? log.bound : undefined;
    const recall = memory.forSession(resumed);
    heard = { id, memory, recall, resumed, sent: false };
    return [input.header, recall.context, perception.current, input.prompt,
      ...(perception.hints ?? []), ...(choices?.references ?? [])].filter(Boolean).join("\n");
  }

  function beforeSubmit(id: string) {
    signal.throwIfAborted();
    if (!id || heard?.id !== id || heard.sent) throw Error("Invalid actor input");
    actor.validate();
    const { memory, recall, resumed } = heard;
    close = choices?.open(id, resumed, recall.privateWords ?? [], () => memory.forSession().privateWords ?? []);
    actor.reserve?.();
    if (resumed) log.withdraw(resumed);
    heard.sent = true;
  }

  function onSubmitted() {
    if (!heard?.sent) throw Error("Missing actor input");
    input.onSubmitted?.();
    heard.memory.submitted?.(checkGrant);
  }
}

async function readMemory(
  { memory, transient, validate, perception: { batch, now, cue } }: ActorTurn<TaskResult>,
  bound: ActorSession | undefined, signal: AbortSignal,
) {
  if (!batch || transient || !memory.prepare) return memory;
  validate();
  return await memory.prepare({ batch, now, cue, bound, signal, validate }) ?? memory;
}

// One logical chat survives a change of transport, identity or grant. Only
// the matching binding can continue a model session and its reading position.
function openLog(actor: ActorTurn<TaskResult>, input: SessionInput) {
  const { start, transport, project, identity, grant, store, transient } = actor;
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
  return { bound: transient ? undefined : cursor, withdraw, commit };

  // A lost response does not mean the model forgot the request.
  function withdraw(resumed: ActorSession) {
    store.update(start, latest => {
      const held = latest.actorSession;
      if (!held || latest.agentId !== start.agentId || JSON.stringify(held) !== JSON.stringify(resumed)) return "conflict";
      delete held.handle;
      return "write";
    });
  }

  function commit(handle: string, recall: Slice, resumed?: ActorSession) {
    const local = input.reply?.remaining() ?? [];
    actor.checkGrant();
    const positions = input.reply?.positions?.slice() ?? [];
    const { presented = [], episodeKey, recalled } = recall;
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
      if (!transient) {
        next.handle = handle;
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

export interface ActorTurn<Result extends TaskResult> {
  readonly start: ActorStoreChat;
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
    current?: string;
    hints?: readonly string[];
  };
  validate(): void;
  transient?: boolean;
  signal?: AbortSignal;
  reserve?(): void;
  finish?(result: Result): void;
  actions?: ActionAccess;
  memory: OpenTurn;
  /** Transport resolves a deferred prompt against the actual handle and calls beforeSubmit immediately
   * before sending, onSubmitted only after acceptance, and returns the session that ran it. */
  run(prompt: (id: string) => Promise<string>, options: {
    sessionId?: string;
    signal: AbortSignal;
    beforeSubmit(id: string): void;
    onSubmitted(): void;
  }): Promise<Result>;
}
