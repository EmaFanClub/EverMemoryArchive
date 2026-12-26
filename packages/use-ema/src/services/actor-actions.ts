import type { CliCommandCaller, CliCommandCode, CliCommandContext, CliCommandProgram } from "@prismshadow/penguin-core/cli";

export type Act = (id: string, ...args: string[]) => unknown;
interface Command {
  argument(name: string, help: string): Command;
  action(fn: (id?: string, args?: string[]) => Promise<void>): void;
}

// One instance per plugin. Penguin supplies the caller; neither argv nor the
// assistant's reply can select an actor, conversation, recipient or transport.
export class ActorActions implements CliCommandCode {
  private readonly tasks = new Map<string, { projectId: string; agentId: string; run: Act }>();

  private closed = false;

  dispose() { this.closed = true; this.tasks.clear(); }

  open(session: string, projectId: string, agentId: string, act: Act) {
    if (this.closed) throw Error("Actor host closed");
    if (!session || this.tasks.has(session)) throw Error("Actor session busy");
    let pending = Promise.resolve();
    const run: Act = (...args) => {
      const result = pending.then(() => {
        if (this.tasks.get(session)?.run !== run) throw Error("Expired actor task");
        return act(...args);
      });
      pending = result.then(() => {}, () => {});
      return result;
    };
    this.tasks.set(session, { projectId, agentId, run });
    return () => {
      if (this.tasks.get(session)?.run === run) this.tasks.delete(session);
      return pending;
    };
  }

  async invoke(caller: CliCommandCaller | undefined, id: string, ...args: string[]) {
    const task = caller?.sessionId && this.tasks.get(caller.sessionId);
    if (!task || task.projectId !== caller.projectId || task.agentId !== caller.agentId)
      throw Error("No active EMA task for this session");
    return await task.run(id, ...args) ?? { stage: "rejected", reason: "unavailable" };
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
