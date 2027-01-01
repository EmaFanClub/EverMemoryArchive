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

interface ActorLog {
  personaId: string;
  agentId: string;
  resetId?: string;
  actorSession?: ActorSession;
  messages: readonly unknown[];
}

interface Connection {
  transport: ActorSession["transport"];
  project: string;
  identity: string;
  /** Installation that owns this actor's experiences, independent of the current task. */
  grant?: string;
  /** One-use material must never enter a transport that another task can resume. */
  transient?: boolean;
  privateTurn?: boolean;
  /** Acquire the current turn's resources only for the resolved handle. */
  open?(id: string): () => Promise<void>;
}

type Submitted = Pick<ActorSession, "episodes" | "recalled"> & {
  /** Exact log positions retained in the submitted projection. */
  presented?: readonly number[];
};
export interface SessionTurn {
  readonly bound?: ActorSession;
  readonly active?: ActorSession;
  current(id?: string): ActorSession | undefined;
  bind(id: string): ActorSession | undefined;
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

/** Execute once against one snapshot. The caller owns serialization and
 * durable storage. Only after the caller has validated the result can it
 * advance the cursor. World ACKs may already have committed their batch. */
export async function runActorSession<T extends { sessionId: string }>(
  start: ActorLog,
  target: Connection,
  submit: (turn: SessionTurn) => Promise<T>,
) {
  const { transport, project, identity, grant, transient } = target;
  const binding = hash("sha256", JSON.stringify([
    start.personaId, start.agentId, start.resetId, project, transport, identity, grant,
  ]));
  const before = start.messages.length;
  const previous = start.actorSession;
  // A one-use submission cannot borrow a handle. Its actual inputs still count.
  const cursor = previous?.binding === binding && previous.seen <= before ? previous : undefined;
  const bound = transient ? undefined : cursor;
  const active = bound?.handle ? bound : undefined;
  const current = (id?: string) => active?.handle === id ? active : undefined;

  let close: (() => Promise<void>) | undefined;
  let result: T;
  try {
    result = await submit({
      active, bound, current,
      bind(id) {
        close = target.open?.(id);
        return current(id);
      },
    });
  } finally { await close?.(); }
  // The caller supplies the rows its own writes actually committed. Other
  // receipts may have interleaved, even in the same World and channel.
  function commit(latest: ActorLog, positions: readonly number[] = [], sent?: Submitted) {
    const end = latest.messages.length;
    const stored = latest.actorSession;
    if (latest.personaId !== start.personaId || latest.agentId !== start.agentId ||
        latest.resetId !== start.resetId || end < before ||
        positions.some(i => !Number.isSafeInteger(i) || i<before || i>=end))
      throw Error("Actor archive changed");
    const resumed = current(result.sessionId);
    // No snapshot preserves the same handle's markers. An explicit empty
    // snapshot replaces them, but does not acknowledge any history.
    const {episodes, recalled} = sent ?? resumed ?? {};
    const presented = sent?.presented ?? [];
    if (presented.some(i => !Number.isSafeInteger(i) || i<0 || i>=before)) throw Error("Invalid projection");
    const privateFrom = resumed?.privateFrom ?? (target.privateTurn ? positions[0] : undefined);
    const next: ActorSession = {
      id: previous?.id ?? "actor-" + randomUUID(), start: previous?.start ?? before,
      ...(!transient ? { handle: result.sessionId } : {}),
      transport, binding, ...advance(cursor, before, presented, positions),
      ...(!transient && privateFrom !== undefined ? {privateFrom} : {}),
      ...(!transient && episodes ? {episodes} : {}),
      ...(!transient && recalled?.length ? { recalled } : {}),
    };
    latest.actorSession = next;
    // Even a silent turn must restore the handle withdrawn before submission.
    return positions.length > 0 || JSON.stringify(stored) !== JSON.stringify(next);
  }
  return { result, commit };
}
