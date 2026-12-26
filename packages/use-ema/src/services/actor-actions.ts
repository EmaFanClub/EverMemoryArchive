import type { AmspRecord } from "@prismshadow/penguin-core";
import { isDeepStrictEqual } from "node:util";
import { setTimeout as delay } from "node:timers/promises";
import type { EmaInput, postWorldMessages } from "@prism-shadow/EverMemoryArchive";
import type { PenguinRunningTools } from "../index.js";

export type PostInput = { to: string; messages: string[]; via?: "phone" | "computer"; delivery?: string };
export type ActInput = { choice: string; focus?: string };
export type RecallInput = { from: string; query: string };
type Input = PostInput | ActInput | RecallInput;
export type ActorTool = "post" | "act" | "recall";
export type Choice = {
  label: string;
  focus?: readonly string[];
  run(check: () => void, focus?: string): unknown;
};
export type Speak = (input: PostInput, check: () => void) => Promise<unknown>;
type Grants = {
  posts?: ReadonlyMap<string, Speak>;
  choices: ReadonlyMap<string, Choice>;
  memory: { from: string; recall(query: string): unknown };
  validate(): void;
};
type Task = Grants & {
  enqueue(work: () => unknown): Promise<unknown>;
  claimed: Set<string>;
};

// A reference selects a capability, never an identity or a command. Resolve
// against the current turn only; a quiet turn has no need for a recipient.
function resolve(task: Grants, tool: ActorTool, input: Input) {
  if (tool === "post" && "to" in input) {
    const send = task.posts?.get(input.to);
    if (send) return (check: () => void) => send(input, check);
  }
  if (tool === "recall" && "from" in input && task.memory.from === input.from)
    return () => task.memory.recall(input.query);
  if (tool === "act" && "choice" in input) {
    const choice = task.choices.get(input.choice);
    if (choice && (input.focus === undefined || choice.focus?.includes(input.focus)))
      return async (check: () => void) => {
        // An earlier call in the same task may already have changed the scene.
        if (task.choices.get(input.choice) !== choice) throw Error("Expired EMA choice");
        return (await choice.run(check, input.focus)) ?? { stage: "rejected", reason: "unavailable" };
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
  requestWorld?: Parameters<typeof postWorldMessages>[0];
  mediaChoices?: (id: string, batch: readonly EmaInput[]) => Choice[];

  private closed = false;

  dispose() { this.closed = true; this.tasks.clear(); }

  open(session: string, grants: Grants) {
    if (this.closed) throw Error("Actor host closed");
    if (!session || this.tasks.has(session)) throw Error("Actor session busy");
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
