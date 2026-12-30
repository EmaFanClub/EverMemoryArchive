import type { AmspRecord } from "@prismshadow/penguin-core";
import { isDeepStrictEqual } from "node:util";
import { setTimeout as delay } from "node:timers/promises";
import type { PenguinRunningTools } from "../index.js";

export type PostInput = { to: string; messages: string[] };
export type ActInput = { here: string; world?: string; action?: string; args?: Record<string, unknown> };
export type RecallInput = { from: string; query: string };
type Input = PostInput | ActInput | RecallInput;
export type ActorTool = "post" | "act" | "recall";
export type World = (action: string | undefined, args: Record<string, unknown>, check: () => void) => unknown;
export type Worlds = Record<string, World | undefined>;
export type Environment = { here: string; worlds: Worlds };
export function worldNames(worlds: Worlds) {
  return Object.keys(worlds).filter(name => typeof worlds[name] === "function");
}
export type Speak = (messages: string[], check: () => void) => Promise<unknown>;
type Grants = {
  posts?: ReadonlyMap<string, Speak>;
  environment?: Environment;
  memory?: { from: string; recall(query: string): unknown };
  validate(): void;
};
type Task = Grants & {
  enqueue(work: () => unknown): Promise<unknown>;
  claimed: Set<string>;
};

// The turn grants access to Worlds, not a snapshot of their possible actions.
function resolve(task: Grants, tool: ActorTool, input: Input) {
  if (tool === "post" && "to" in input) {
    const send = task.posts?.get(input.to);
    if (send) return (check: () => void) => send(input.messages, check);
  }
  const { memory, environment } = task;
  if (tool === "recall" && memory && "from" in input && memory.from === input.from)
    return () => memory.recall(input.query);
  if (tool === "act" && environment && "here" in input && environment.here === input.here) {
    const { worlds } = environment;
    const { world, action, args } = input;
    if (world === undefined) return () => ({ worlds: worldNames(worlds) });
    const current = () => Object.hasOwn(worlds, world) ? worlds[world] : undefined;
    const run = current();
    if (typeof run === "function")
      return async (check: () => void) => {
        if (current() !== run) throw Error("Expired EMA world");
        return (await run(action, args ?? {}, check)) ?? { stage: "rejected", reason: "unavailable" };
      };
  }
  return undefined;
}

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

  open(session: string, grants: Grants) {
    if (this.closed) throw Error("Actor host closed");
    if (!session || this.tasks.has(session)) throw Error("Actor session busy");
    const { environment } = grants;
    if (environment && (!environment.here.trim() ||
        [...this.tasks.values()].some(task => task.environment?.here === environment.here)))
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
      const run = resolve(task, tool, input);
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
