import { createHash, randomBytes, randomUUID } from "node:crypto";
import { TurnActions, type PostTarget, type Worlds } from "@prism-shadow/ema-action";

/**
 * RFC 0010: one actor, observations rather than personality modes.
 * The caller supplies authority. Events never grant access or select an identity.
 * Rebuild from committed sources; this is not another transcript or a task queue.
 */
export const ACTOR_EVENTS = Object.freeze(["message", "arrival", "call", "clock", "presence"] as const);
export type ActorEvent = typeof ACTOR_EVENTS[number];
export interface ActorBinding {
  directory: string;
  persona: string;
  space: string;
  key: string;
  source: string;
  project: string;
  privateDir: string;
}

/** The actor's own message boundaries. One message uses the existing text
 * field; a joined batch needs the separate originals for verbatim recall. */
interface SpeechSource {
  world: string;
  received: { at:string; speaker:string; text?:string }[];
  sent: { at:string; text?:string }[];
}

/**
 * A live conversation turn extracted from an Actor's Route Session trace or transcript (RFC-0006 / RFC-0007).
 */
export interface LiveConversationTurn {
  /** End cursor: message count in the Actor log, turn count in a replay. */
  turnIndex: number;
  /** Stable turn identifier, e.g. "session-619e98db#turn-004" */
  turnId: string;
  /** ISO-8601 timestamp when the user message arrived */
  timestamp: string;
  /** Parsed sender display name or user ID */
  sender: string;
  /** Present when built from the committed Actor log, not a formatted trace. */
  speech?: SpeechSource;
  /** Normalized World from a trusted input or a committed receipt. */
  world?: string;
  /** Parsed channel or world context (e.g. "qq:group:2000000001", "direct") */
  channel: string;
  /** A wake, a batch or an unknown speaker cannot attest a personal follow-up. */
  ambiguousSource?: true;
  /** Resolved locally while reading the Actor log; never export the sender ID. */
  sameSourceAsPrevious?: boolean;
  /** User input text */
  inputText: string;
  /** Online: the note saved with the first confirmed post, if any. Trace replay reads the recorded private expression. */
  latentOS: string;
  /** Online: confirmed posts in this batch. Trace replay uses routed receipts or the recorded local speech. */
  actionText: string;
}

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
  tools?: SessionTools;
}

export interface SessionGrants {
  turn?: TurnActions;
  memory?: { from: string; recall(query: string): unknown };
  validate(): void;
}

export interface SessionTools {
  host: { open(session: string, grants: SessionGrants): () => Promise<void> };
  worlds: Worlds;
  targets?: readonly PostTarget[];
  recall?(query: string): string;
  validate(): void;
}

type Seen = Pick<ActorSession, "episodes" | "recalled">;
export interface SessionTurn {
  readonly bound?: ActorSession;
  readonly active?: ActorSession;
  render<T extends Seen>(id: string | undefined, project: (active: ActorSession | undefined, refs: readonly string[]) => T): T;
  bind(id: string): ActorSession | undefined;
}

const ref = () => randomBytes(12).toString("base64url");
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
  submit: (turn: SessionTurn) => Promise<T>,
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
  const current = (id?: string) => active?.handle === id ? active : undefined;
  const { tools } = target;
  const memory = tools?.recall && { from: ref(), recall: tools.recall };
  const turn = tools && new TurnActions(tools, ref);
  const refs: string[] = [];
  if (memory) refs.push("from: " + memory.from);
  if (turn?.here) refs.push(`here: ${turn.here} (${turn.names.join(", ")})`);
  for (const { label, to } of turn?.targets ?? []) refs.push(label, "to: " + to);

  let sent: Seen | undefined, close: (() => Promise<void>) | undefined;
  let result: T;
  try {
    result = await submit({
      active, bound,
      render(id, project) {
        const slice = project(current(id), refs);
        sent = slice;
        return slice;
      },
      bind(id) {
        if (tools) close = tools.host.open(id, { turn, memory, validate: tools.validate });
        return current(id);
      },
    });
  } finally { await close?.(); }
  const positions:number[] = [];

  // A fallback after 404 can fit a different slice than the warm prompt.
  function commit<L extends ActorLog>(latest: L, append?: (log: L) => void) {
    const end = latest.messages.length;
    const stored = latest.actorSession;
    if (latest.personaId !== start.personaId || latest.agentId !== start.agentId ||
        latest.resetId !== start.resetId || end < before) throw Error("Actor archive changed");
    append?.(latest);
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
    const resumed = current(result.sessionId);
    const {episodes, recalled} = sent ?? {};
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
