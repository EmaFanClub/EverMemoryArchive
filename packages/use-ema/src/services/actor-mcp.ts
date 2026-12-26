import { McpServer, WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/server";
import { Hono } from "hono";
import { z } from "zod";
import type { PenguinRunningTools } from "../index.js";
import type { ActorActions } from "./actor-actions.js";

// The tool definition is stable across turns. Routing, grants and receipts
// belong to the active Actor task, never to the MCP transport session.
const inputSchema = z.strictObject({
  to: z.string().min(1),
  messages: z.array(z.string().refine(s => !!s.trim())).min(1),
  via: z.enum(["phone", "computer"]).optional(),
});

export function createActorMcp(actions: ActorActions, sessions: PenguinRunningTools) {
  const app = new Hono();
  app.post("/", async c => {
    const host = c.req.header("host") ?? new URL(c.req.url).host;
    if (c.req.header("origin") || !/^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/.test(host))
      return c.body(null, 403);
    const server = new McpServer({ name: "ema", version: "1.0.0" });
    server.registerTool("post", {
      description: "向本轮 to 指向的对象发言。messages 每项一条正文；仅在有设备选项时指定 via。queued 是待送，只有已确认的消息才算发出。",
      inputSchema,
    }, async input => {
      try {
        const result = await actions.post(input, sessions);
        return { content: [{ type: "text", text: JSON.stringify(result) }] };
      } catch {
        return { isError: true, content: [{ type: "text", text: "本轮发言不可用或无法确认，请勿重发。" }] };
      }
    });
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined, enableJsonResponse: true,
    });
    await server.connect(transport);
    try { return await transport.handleRequest(c.req.raw); }
    finally { await server.close(); }
  });
  return app;
}
