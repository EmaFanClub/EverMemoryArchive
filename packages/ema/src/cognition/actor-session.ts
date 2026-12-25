import { createHash, randomUUID } from "node:crypto";

/**
 * One foreground session is the actor's committed log plus a disposable
 * transport cursor. A transport remembers its entire prompt, so a handle
 * cannot cross a change of audience, grant, author identity, model or host.
 * An event, a new memory and a delivery receipt are NOT identity changes.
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
  /** Receipts that arrived during inference, before this turn was appended. */
  late?: [number, number];
  episodes?: string;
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

interface Connection extends ActorAudience {
  transport: ActorSession["transport"];
  project: string;
  identity: string;
  grant?: string;
  episodes?: string;
}

/** Legacy transport IDs are still useful to read old traces, never to
 * populate a foreground request for an unknown audience. */
export function actorTraceId(log: {actorSession?: ActorSession; worldRouteSessionId?: string}) {
  if (!log.actorSession) return log.worldRouteSessionId?.trim();
  return log.actorSession.transport === "penguin" ? log.actorSession.handle : undefined;
}

export const actorDigest = (value: string) => createHash("sha256").update(value).digest("hex");

export function unseen(session: ActorSession, position: number) {
  return position >= session.seen ||
    !!(session.late && session.late[0] <= position && position < session.late[1]);
}

/** Execute once against one snapshot. The caller owns serialization and
 * durable storage. Only after the caller has validated the result can it
 * append the real inputs/receipts and advance the cursor in the same write. */
export async function runActorSession<T extends { sessionId: string }>(
  start: ActorLog,
  target: Connection,
  submit: (active: ActorSession | undefined) => Promise<T>,
) {
  const { transport, project, identity, grant, world, channel, scope, episodes } = target;
  const binding = actorDigest(JSON.stringify([
    start.personaId, start.agentId, start.resetId, project, transport, identity, grant, world, channel, scope,
  ]));
  const before = start.messages.length;
  const previous = start.actorSession;
  const active = previous?.handle && previous.binding === binding && previous.seen <= before ? previous : undefined;
  const result = await submit(active);

  function commit(latest: ActorLog, append: () => void, keep = true) {
    const end = latest.messages.length;
    if (latest.personaId !== start.personaId || latest.agentId !== start.agentId ||
        latest.resetId !== start.resetId || end < before) throw Error("Actor archive changed");
    append();
    const next: ActorSession = {
      id: previous?.id ?? "actor-" + randomUUID(), start: previous?.start ?? before,
      ...(keep ? { handle: result.sessionId } : {}),
      transport, binding, seen: latest.messages.length,
      ...(end > before ? { late: [before, end] as [number, number] } : {}),
      ...(episodes ? { episodes } : {}),
    };
    latest.actorSession = next;
    return end !== next.seen || JSON.stringify(previous) !== JSON.stringify(next);
  }
  return { result, commit };
}
