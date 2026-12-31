import { createHash, randomUUID } from "node:crypto";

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
  seen: number;
  /** First private exchange submitted on this handle, not on an older one. */
  privateFrom?: number;
  /** Independent receipts during inference, as successive [start,end) gaps. */
  late?: readonly number[];
  episodes?: string;
  /** Positions already brought back for this handle, not copies of the text. */
  recalled?: readonly number[];
}

export interface ActorAudience {
  world: string;
  channel: string;
  scope?: string;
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
  episodes?: string;
}

export const actorDigest = (value: string) => createHash("sha256").update(value).digest("hex");

export function unseen(session: ActorSession, position: number) {
  if (position >= session.seen) return true;
  const {late} = session;
  if (late) for (let i=0; i<late.length && position>=late[i]; i+=2) {
    if (position<late[i+1]) return true;
  }
  return false;
}

/** Execute once against one snapshot. The caller owns serialization and
 * durable storage. Only after the caller has validated the result can it
 * advance the cursor. World ACKs may already have committed their batch. */
export async function runActorSession<T extends { sessionId: string }>(
  start: ActorLog,
  target: Connection,
  submit: (active: ActorSession | undefined, bound: ActorSession | undefined) => Promise<T>,
) {
  const { transport, project, identity, grant, transient } = target;
  const binding = actorDigest(JSON.stringify([
    start.personaId, start.agentId, start.resetId, project, transport, identity, grant,
  ]));
  const before = start.messages.length;
  const previous = start.actorSession;
  // A borrowed or lost handle needs a cold prompt, not a different log.
  const bound = !transient && previous?.binding === binding && previous.seen <= before ? previous : undefined;
  const active = bound?.handle ? bound : undefined;
  const result = await submit(active, bound);
  const positions:number[] = [];

  // A fallback after 404 can fit a different slice than the warm prompt.
  function commit(latest: ActorLog, append: () => void, episodes = target.episodes, recalled?:readonly number[]) {
    const end = latest.messages.length;
    const stored = latest.actorSession;
    if (latest.personaId !== start.personaId || latest.agentId !== start.agentId ||
        latest.resetId !== start.resetId || end < before) throw Error("Actor archive changed");
    append();
    // Only this serialized foreground writes actorTurn. Device receipts can
    // interleave its batches; only those gaps belong in the next warm prompt.
    positions.length = 0;
    const late:number[] = [];
    let gap = before;
    for (let i=before; i<latest.messages.length; i++) {
      if (i<end && !(latest.messages[i] as {actorTurn?:number})?.actorTurn) continue;
      if (gap<i) late.push(gap,i);
      positions.push(i);
      gap = i+1;
    }
    if (gap<end) late.push(gap,end);
    const resumed = active?.handle === result.sessionId ? active : undefined;
    const remembered = episodes ?? resumed?.episodes;
    const privateFrom = resumed?.privateFrom ?? (target.privateTurn && end < latest.messages.length ? end : undefined);
    const next: ActorSession = {
      id: previous?.id ?? "actor-" + randomUUID(), start: previous?.start ?? before,
      ...(!transient ? { handle: result.sessionId } : {}),
      transport, binding, seen: latest.messages.length,
      ...(!transient && privateFrom !== undefined ? {privateFrom} : {}),
      ...(late.length ? {late} : {}),
      ...(!transient && remembered ? { episodes: remembered } : {}),
      ...(!transient && recalled?.length ? { recalled } : {}),
    };
    latest.actorSession = next;
    // Even a silent turn must restore the handle withdrawn before submission.
    return end !== next.seen || JSON.stringify(stored) !== JSON.stringify(next);
  }
  return { result, commit, positions };
}
