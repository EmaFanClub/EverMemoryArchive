import { McpServer, WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/server";
import { Hono } from "hono";
import { z } from "zod";
import { isDeepStrictEqual } from "node:util";
import { setTimeout as delay } from "node:timers/promises";
import type { ActionInputs, TurnActions } from "@prism-shadow/ema-action";

export type ActorTool = keyof ActionInputs;
type Input = ActionInputs[ActorTool];

/** Only running calls. Missing arguments mean no root record yet; an invalid record is final. */
export type ReadCalls = (session: string) => readonly {
  toolCallId: string; name: string; arguments?: string;
}[];

type Grant = {
  turn: Pick<TurnActions, "here" | "resolve">;
  validate(): void;
};
type Task = Grant & {
  enqueue(work: () => unknown): Promise<unknown>;
  claimed: Set<string>;
};

function matches(raw: string, input: Input) {
  try { return isDeepStrictEqual(JSON.parse(raw), input); }
  catch { return false; }
}

const text = z.string().refine(s => !!s.trim());

/** The HTTP transport carries no session ID. A reference selects a turn, never permission. */
export class ActorMcp {
  private readonly tasks = new Map<string, Task>();
  private closed = false;

  dispose() { this.closed = true; this.tasks.clear(); }

  open(session: string, grants: Grant) {
    if (this.closed) throw Error("Actor host closed");
    if (!session || this.tasks.has(session)) throw Error("Actor session busy");
    const here = grants.turn.here;
    if (here && [...this.tasks.values()].some(task => task.turn.here === here))
      throw Error("Invalid EMA environment");
    let pending = Promise.resolve();
    const task: Task = {
      ...grants, claimed: new Set(),
      enqueue(work) {
        const result = pending.then(work);
        pending = result.then(() => {}, () => {});
        return result;
      },
    };
    this.tasks.set(session, task);
    return () => {
      if (this.tasks.get(session) === task) this.tasks.delete(session);
      return pending;
    };
  }

  async call(tool: ActorTool, input: Input, readCalls: ReadCalls) {
    const name = "mcp__ema__" + tool;
    for (const [session, task] of this.tasks) {
      const run = task.turn.resolve(tool, input);
      if (!run) continue;
      const active = () => readCalls(session).filter(call => call.name === name);
      // The host may publish arguments after execution starts. Never borrow a later ID.
      let calls = active();
      const ids = new Set(calls.map(c => c.toolCallId).filter(id => !task.claimed.has(id)));
      for (const ms of [0, 10, 40, 150, 300]) {
        if (!ids.size) break;
        if (ms) await delay(ms);
        if (this.tasks.get(session) !== task) break;
        if (ms) calls = active();
        const call = calls.find(c => c.arguments !== undefined && ids.delete(c.toolCallId)
          && !task.claimed.has(c.toolCallId) && matches(c.arguments, input));
        if (!call) continue;
        const id = call.toolCallId;
        task.claimed.add(id);
        const check = () => {
          if (this.tasks.get(session) !== task || !active().some(c => c.toolCallId === id))
            throw Error("Expired EMA call");
          task.validate();
        };
        return task.enqueue(() => { check(); return run(check); });
      }
      break;
    }
    throw Error("No matching EMA call");
  }

  routes(readCalls: ReadCalls) {
    const app = new Hono();
    app.post("/", async c => {
      const host = c.req.header("host") ?? new URL(c.req.url).host;
      if (c.req.header("origin") || !/^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/.test(host))
        return c.body(null, 403);
      const server = new McpServer({ name: "ema", version: "1.0.0" });
      const call = <T extends ActorTool>(name: T) => async (input: ActionInputs[T]) => {
        try {
          const result = await this.call(name, input, readCalls);
          return { content: [{ type: "text" as const, text: typeof result === "string" ? result : JSON.stringify(result) }] };
        } catch {
          return { isError: true, content: [{ type: "text" as const, text: name === "post"
            ? "本轮发言不可用或无法确认，请勿重发。" : "这次引用已不可用或未能确认结果。" }] };
        }
      };
      server.registerTool("post", {
        description: "向本轮 to 指向的对象说话。messages 是正文段落，queued 只表示已排队。",
        inputSchema: z.strictObject({ to: text, messages: z.array(text).min(1) }),
      }, call("post"));
      server.registerTool("act", {
        description: "只填本轮 here 列出世界；加 world 看用法。可按需查物件，已知动作可直接填 here、world、action 和所需的 args。以世界回执为准，排队或开始都不是完成。",
        inputSchema: z.strictObject({
          here: text, world: text.optional(), action: text.optional(),
          args: z.record(z.string(), z.unknown()).optional(),
        }).refine(({ world, action, args }) => (!action || !!world) && (!args || !!action),
          "action 需要 world，args 需要 action。"),
      }, call("act"));
      server.registerTool("recall", {
        description: "回想自己的经历。from 取本轮的回忆引用，query 填关键词或记得的一小段原话。概括不是逐字引语。",
        inputSchema: z.strictObject({ from: text, query: text }),
      }, call("recall"));
      const transport = new WebStandardStreamableHTTPServerTransport({
        sessionIdGenerator: undefined, enableJsonResponse: true,
      });
      await server.connect(transport);
      try { return await transport.handleRequest(c.req.raw); }
      finally { await server.close(); }
    });
    return app;
  }
}
