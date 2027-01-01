import { hash, randomUUID } from "node:crypto";

/** The host serializes user and World messages or selected observations.
 * The model speaks only through an authorized post, not its final text.
 * Silence can succeed. Private chat saves a local pair; World posts are
 * saved on each ACK even if the model fails. Only success can keep a handle. */
export async function runActorSession<Log extends ActorLog, Result extends { sessionId: string }, Shared>(
  start: Log, connection: ActorConnection<Log, Result, Shared>,
) {
  const { perception, turn, actions, store, checkGrant } = connection;
  const session = bindLog(start, connection);
  const cancel = new AbortController();
  const signal = turn.signal ? AbortSignal.any([cancel.signal, turn.signal]) : cancel.signal;
  const reading = connection.memory(session.bound, signal);
  let selected: SelectedMemory<Log, Shared> | undefined;
  let close: (() => Promise<void>) | undefined;

  // Only the actual handle can reuse earlier memory or private speech.
  const model = connection.run(async id => {
    const memory = await reading;
    signal.throwIfAborted();
    const resumed = id && id === session.bound?.handle ? session.bound : undefined;
    const recall = memory.forSession(resumed);
    selected = { memory, recall, resumed };
    const { origin = "", header, current, prompt, hints = [] } = perception;
    return origin + [header, recall.context, current, prompt, ...hints, ...(actions?.references ?? [])].filter(Boolean).join("\n");
  }, {
    sessionId: session.bound?.handle, signal,
    beforeSubmit(id, reserve) {
      if (!selected) throw Error("Missing actor input");
      const { memory, recall, resumed } = selected;
      close = actions?.open(id, resumed, recall.privateWords ?? [], () => memory.forSession().privateWords ?? []);
      reserve?.(id);
      if (resumed) store.update(start, latest => withdrawHandle(latest, start.agentId, resumed));
    },
    onSubmitted() { selected?.memory.submitted?.(checkGrant); },
  }).finally(() => close?.());

  let saved: Log | undefined;
  try {
    const [res] = await Promise.all([model, reading]);
    const context = selected;
    if (!context) throw Error("Missing actor input");
    const local = turn.finish?.(res) ?? [];
    checkGrant();
    const positions = turn.receipts?.confirmed.slice() ?? [];
    saved = store.update(start, latest => commitTurn(latest, session, context, res.sessionId, local, positions), turn.receiptKey);
    context.memory.commit?.(saved, positions, checkGrant);
    return { res, saved, included: context.recall.included ?? [], shared: context.recall.shared };
  } catch (error) {
    if (!saved) {
      cancel.abort();
      const [reader] = await Promise.allSettled([reading, model]);
      if (reader.status === "fulfilled") reader.value.failed?.();
    }
    throw error;
  }
}

function bindLog<Log extends ActorLog, Result extends { sessionId: string }, Shared>(
  start: Log, { transport, project, identity, grant, turn }: ActorConnection<Log, Result, Shared>,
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
  if (turn.receipts && !previous) turn.receipts.anchor = anchor;
  const cursor = previous?.binding === binding && previous.seen <= before ? previous : undefined;
  return { anchor, cursor, bound: turn.transient ? undefined : cursor,
    agentId: start.agentId, transient: turn.transient, privateTurn: turn.privateTurn };
}

// A lost response does not mean that a reused model forgot the request.
function withdrawHandle(latest: ActorLog, agentId: string, resumed: ActorSession): ActorWrite {
  const held = latest.actorSession;
  if (!held || latest.agentId !== agentId || JSON.stringify(held) !== JSON.stringify(resumed)) return "conflict";
  delete held.handle;
  return "write";
}

function commitTurn(latest: ActorLog, session: ReturnType<typeof bindLog>,
  selected: SelectedMemory, handle: string, local: readonly ActorLog["messages"][number][], positions: number[],
): ActorWrite {
  const { anchor, cursor, agentId, transient, privateTurn } = session;
  const { presented = [], episodeKey, recalled } = selected.recall;
  const before = anchor.seen, end = latest.messages.length;
  if (latest.agentId !== agentId || (latest.actorSession && latest.actorSession.id !== anchor.id)) return "conflict";
  if (presented.some(i => !Number.isSafeInteger(i) || i < 0 || i >= before)) throw Error("Invalid history position in model input");
  if (positions.some(i => !Number.isSafeInteger(i) || i < before || i >= end)) return "conflict";
  for (const line of local) {
    positions.push(latest.messages.length);
    latest.messages.push({ ...line, actorTurn: end + 1 });
  }
  const next: ActorSession = { ...anchor, ...advance(cursor, before, presented, positions) };
  if (!transient) {
    next.handle = handle;
    const first = selected.resumed?.privateFrom ?? (privateTurn ? positions[0] : undefined);
    if (first !== undefined) next.privateFrom = first;
    if (episodeKey) next.episodes = episodeKey;
    if (recalled?.length) next.recalled = recalled;
  }
  if (!positions.length && JSON.stringify(latest.actorSession) === JSON.stringify(next)) return "unchanged";
  latest.actorSession = next;
  return "commit";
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

interface SelectedMemory<Log = ActorLog, Shared = unknown> {
  memory: SessionMemory<Log, Shared>;
  recall: ReturnType<SessionMemory<Log, Shared>["forSession"]>;
  resumed?: ActorSession;
}

export interface SessionMemory<Log, Shared = unknown> {
  forSession(resumed?: ActorSession): {
    context: string;
    privateWords?: readonly string[];
    presented?: readonly number[];
    episodeKey?: string;
    recalled?: readonly number[];
    included?: string[];
    shared?: Shared;
  };
  submitted?(check: () => void): void;
  commit?(saved: Log, positions: readonly number[], check: () => void): void;
  failed?(): void;
}

export interface ActorConnection<Log extends ActorLog, Result extends { sessionId: string }, Shared = unknown> {
  transport: ActorSession["transport"];
  project: string;
  identity: string;
  grant?: string;
  /** The store fences the log generation and immutable prefix before applying either write. */
  store: { update(seed: Log, change: (latest: Log) => ActorWrite, receiptKey?: string): Log };
  checkGrant(): void;
  perception: {
    origin?: string;
    header?: string;
    current?: string;
    prompt: string;
    hints?: readonly string[];
  };
  turn: {
    transient?: boolean; privateTurn?: boolean; signal?: AbortSignal;
    /** World writes each confirmed post immediately with this anchor and records the positions it inserted. */
    receipts?: { confirmed: number[]; anchor?: ActorSession };
    receiptKey?: string;
    /** Settle the turn and return only local rows still to be saved, never the model's final text. */
    finish?(result: Result): readonly Log["messages"][number][] | void;
  };
  actions?: {
    references: readonly string[];
    open(id: string, active: ActorSession | undefined, privateWords: readonly string[], coldWords: () => readonly string[]): () => Promise<void>;
  };
  memory(bound: ActorSession | undefined, signal: AbortSignal): SessionMemory<Log, Shared> | Promise<SessionMemory<Log, Shared>>;
  /** Transport awaits prompt (after resolving a warm handle), calls beforeSubmit immediately
   * before sending, onSubmitted only after acceptance, and returns the session that ran it. */
  run(prompt: (id?: string) => Promise<string>, options: {
    sessionId?: string;
    signal: AbortSignal;
    beforeSubmit(id: string, reserve?: (id: string) => void): void;
    onSubmitted(): void;
  }): Promise<Result>;
}
