import type { CliCommandCaller, CliCommandCode, CliCommandContext, CliCommandProgram } from "@prismshadow/penguin-core/cli";
import type { AmspRecord } from "@prismshadow/penguin-core";
import { isDeepStrictEqual } from "node:util";
import { setTimeout as delay } from "node:timers/promises";
import type { postWorldMessages } from "@prism-shadow/EverMemoryArchive";
import type { PenguinRunningTools } from "../index.js";

export type Act = (id: string, ...args: string[]) => unknown;
export type PostInput = { to: string; messages: string[]; via?: "phone" | "computer" };
export type Speak = (input: PostInput, check: () => void) => Promise<unknown>;
type Task = {
  projectId: string; agentId: string; act: Act;
  enqueue(work: () => unknown): Promise<unknown>;
  post?: { to: string; send: Speak };
  claimed: Set<string>;
};

// MCP has no Penguin session id. A destination is a reference, not proof:
// only consume an actual root call still executing in the owning session.
function matchCall(records: unknown[], ids: Set<string>, input: PostInput) {
  let compacting = false;
  for (const record of records) {
    const { type, origin, payload: p } = record as AmspRecord;
    if (origin?.length || !("type" in p)) continue;
    if (type === "event_msg" && p.type === "compaction_begin") compacting = true;
    if (type === "event_msg" && p.type === "compaction_end") compacting = false;
    if (type !== "model_msg" || p.type !== "tool_call" || !ids.delete(p.tool_call_id) ||
        compacting || p.name !== "mcp__ema__post") continue;
    try {
      if (isDeepStrictEqual(JSON.parse(p.arguments), input)) return p.tool_call_id;
    } catch { /* an incomplete or invalid call cannot authorize a post */ }
  }
  return undefined;
}

interface Command {
  argument(name: string, help: string): Command;
  action(fn: (id?: string, args?: string[]) => Promise<void>): void;
}

// One instance per plugin. Penguin supplies the caller; neither argv nor the
// assistant's reply can select an actor, conversation, recipient or transport.
export class ActorActions implements CliCommandCode {
  private readonly tasks = new Map<string, Task>();
  mcpUrl?: () => string | undefined;
  requestWorld?: Parameters<typeof postWorldMessages>[0];

  private closed = false;

  dispose() { this.closed = true; this.tasks.clear(); }

  open(session: string, projectId: string, agentId: string, act: Act, post?: Task["post"]) {
    if (this.closed) throw Error("Actor host closed");
    if (!session || this.tasks.has(session)) throw Error("Actor session busy");
    let pending = Promise.resolve();
    const enqueue = (work: () => unknown) => {
      const result = pending.then(() => {
        if (this.tasks.get(session) !== task) throw Error("Expired actor task");
        return work();
      });
      pending = result.then(() => {}, () => {});
      return result;
    };
    const task: Task = { projectId, agentId, act, post, enqueue, claimed: new Set() };
    this.tasks.set(session, task);
    return () => {
      if (this.tasks.get(session) === task) this.tasks.delete(session);
      return pending;
    };
  }

  async invoke(caller: CliCommandCaller | undefined, id: string, ...args: string[]) {
    const task = caller?.sessionId && this.tasks.get(caller.sessionId);
    if (!task || task.projectId !== caller.projectId || task.agentId !== caller.agentId)
      throw Error("No active EMA task for this session");
    return await task.enqueue(() => task.act(id, ...args)) ?? { stage: "rejected", reason: "unavailable" };
  }

  async post(input: PostInput, host: PenguinRunningTools) {
    for (const [session, task] of this.tasks) {
      const post = task.post;
      if (!post || post.to !== input.to) continue;
      const active = () => host.listToolCalls(session).filter(t => t.name === "mcp__ema__post");
      const ids = new Set(active().map(t => t.toolCallId).filter(id => !task.claimed.has(id)));
      // Publication of the complete tool_call can lag execution. Only wait
      // for ids that were already running when this request arrived.
      for (const ms of [0, 10, 40, 150, 300]) {
        if (!ids.size) break;
        if (ms) await delay(ms);
        if (this.tasks.get(session) !== task) break;
        const call = matchCall(host.liveRun(session)?.records ?? [], ids, input);
        if (!call || task.claimed.has(call)) continue;
        task.claimed.add(call);
        const check = () => {
          if (this.tasks.get(session) !== task || !active().some(t => t.toolCallId === call))
            throw Error("Expired EMA post");
        };
        return task.enqueue(() => { check(); return post.send(input, check); });
      }
      break;
    }
    throw Error("No matching EMA call");
  }

  register(command: CliCommandProgram, ctx: CliCommandContext) {
    (command as unknown as Command)
      .argument("[id]", "Operation in the current scene; omit to inspect")
      .argument("[args...]", "Arguments of this operation")
      .action(async (id = "", args = []) => {
        const result = await this.invoke(ctx.caller, id, ...args);
        ctx.stdout.write(JSON.stringify(result) + "\n");
      });
  }
}
