import { McpServer, WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/server";
import { Hono } from "hono";
import { z } from "zod";
import type { PenguinRunningTools } from "../index.js";
import type { ActionInputs } from "@prism-shadow/ema-action";
import type { ActorActions, ActorTool } from "./actor-actions.js";

const text = z.string().refine(s => !!s.trim());

// Worlds describe their own capabilities. The tool definitions stay fixed.
export function createActorMcp(actions: ActorActions, sessions: PenguinRunningTools) {
  const app = new Hono();
  app.post("/", async c => {
    const host = c.req.header("host") ?? new URL(c.req.url).host;
    if (c.req.header("origin") || !/^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/.test(host))
      return c.body(null, 403);
    const server = new McpServer({ name: "ema", version: "1.0.0" });
    const call = <T extends ActorTool>(name: T) => async (input: ActionInputs[T]) => {
      try {
        const result = await actions.call(name, input, sessions);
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
