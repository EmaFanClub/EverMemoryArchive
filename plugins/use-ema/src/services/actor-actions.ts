import type { AmspRecord } from "@prismshadow/penguin-core";
import { TurnActions, type ActionInputs, type TurnOptions } from "@prism-shadow/ema-action";
import type { ActorSession } from "@prism-shadow/ema-actor";
import { randomBytes } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { setTimeout as delay } from "node:timers/promises";
import type { PenguinRunningTools } from "../index.js";

export type ActorTool = keyof ActionInputs;
type Input = ActionInputs[ActorTool];
type SessionGrants = {
  turn: TurnActions;
  privateWords?: () => readonly (readonly string[])[];
  validate(): void;
};
type Task = SessionGrants & {
  enqueue(work: () => unknown): Promise<unknown>;
  claimed: Set<string>;
};

// The HTTP transport has no Penguin session id. Require the complete root
// tool call in the same live run, not an example, child agent or summary.
function matchCall(records: unknown[], ids: Set<string>, name: string, input: Input) {
  let compacting = false;
  for (const record of records) {
    const { type, origin, payload: p } = record as AmspRecord;
    if (origin?.length || !("type" in p)) continue;
    if (type === "event_msg" && p.type === "compaction_begin") compacting = true;
    if (type === "event_msg" && p.type === "compaction_end") compacting = false;
    if (type !== "model_msg" || p.type !== "tool_call" || !ids.delete(p.tool_call_id) ||
        compacting || p.name !== name) continue;
    try {
      if (isDeepStrictEqual(JSON.parse(p.arguments), input)) return p.tool_call_id;
    } catch { /* incomplete arguments cannot authorize a call */ }
  }
  return undefined;
}

export class ActorActions {
  private readonly tasks = new Map<string, Task>();
  mcpUrl?: () => string | undefined;
  requestWorld?: (path: string, init: RequestInit, owner?: "actor") => Promise<unknown>;
  mounted?(id: string): boolean;

  private closed = false;

  dispose() { this.closed = true; this.tasks.clear(); }

  grant({ validate, privateTurn, priorWords, ...tools }: TurnOptions & {
    validate(): void;
    privateTurn?: boolean;
    priorWords(active: ActorSession): readonly string[];
  }) {
    const turn = new TurnActions(tools, () => randomBytes(12).toString("base64url"));
    return {
      references: turn.references,
      open: (id: string, active: ActorSession | undefined, sent: readonly string[], cold: () => readonly string[]) => {
        // Only a reused handle heard earlier turns directly. Never put those words in its prompt.
        let words: readonly (readonly string[])[] | undefined;
        return this.open(id, {
          turn, validate,
          privateWords: privateTurn ? undefined : () => words ??= active ? [sent, cold(), priorWords(active)] : [sent],
        });
      },
    };
  }

  open(session: string, grants: SessionGrants) {
    if (this.closed) throw Error("Actor host closed");
    if (!session || this.tasks.has(session)) throw Error("Actor session busy");
    const here = grants.turn.here;
    if (here && [...this.tasks.values()].some(task => task.turn.here === here))
      throw Error("Invalid EMA environment");
    let pending = Promise.resolve();
    const enqueue = (work: () => unknown) => {
      const result = pending.then(work);
      pending = result.then(() => {}, () => {});
      return result;
    };
    const task: Task = { ...grants, enqueue, claimed: new Set() };
    this.tasks.set(session, task);
    return () => {
      if (this.tasks.get(session) === task) this.tasks.delete(session);
      return pending;
    };
  }

  async call(tool: ActorTool, input: Input, host: PenguinRunningTools) {
    const name = "mcp__ema__" + tool;
    for (const [session, task] of this.tasks) {
      const run = task.turn.resolve(tool, input, task.privateWords);
      if (!run) continue;
      const active = () => host.listToolCalls(session).filter(t => t.name === name);
      const ids = new Set(active().map(t => t.toolCallId).filter(id => !task.claimed.has(id)));
      // Complete arguments can trail execution. Never borrow a later call.
      for (const ms of [0, 10, 40, 150, 300]) {
        if (!ids.size) break;
        if (ms) await delay(ms);
        if (this.tasks.get(session) !== task) break;
        const call = matchCall(host.liveRun(session)?.records ?? [], ids, name, input);
        if (!call || task.claimed.has(call)) continue;
        task.claimed.add(call);
        const check = () => {
          if (this.tasks.get(session) !== task || !active().some(t => t.toolCallId === call))
            throw Error("Expired EMA call");
          task.validate();
        };
        return task.enqueue(() => { check(); return run(check); });
      }
      break;
    }
    throw Error("No matching EMA call");
  }
}
