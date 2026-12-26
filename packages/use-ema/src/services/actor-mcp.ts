import { McpServer, WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/server";
import { Hono } from "hono";
import { z } from "zod";
import type { PenguinRunningTools } from "../index.js";
import type { ActorActions, ActorTool } from "./actor-actions.js";
import { isDelivery } from "./delivery.js";

const text = z.string().refine(s => !!s.trim());

// The definitions stay fixed. A scene changes the offered objects, not the
// tool list or the identity of the actor using it.
export function createActorMcp(actions: ActorActions, sessions: PenguinRunningTools) {
  const app = new Hono();
  app.post("/", async c => {
    const host = c.req.header("host") ?? new URL(c.req.url).host;
    if (c.req.header("origin") || !/^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/.test(host))
      return c.body(null, 403);
    const server = new McpServer({ name: "ema", version: "1.0.0" });
    const call = (name: ActorTool) => async (input: Parameters<ActorActions["call"]>[1]) => {
      try {
        const result = await actions.call(name, input, sessions);
        return { content: [{ type: "text" as const, text: typeof result === "string" ? result : JSON.stringify(result) }] };
      } catch {
        return { isError: true, content: [{ type: "text" as const, text: name === "post"
          ? "本轮发言不可用或无法确认，请勿重发。" : "这次引用已不可用或未能确认结果。" }] };
      }
    };
    server.registerTool("post", {
      description: "向本轮 to 指向的对象表达。messages 每项一条正文；仅在提供时选用设备 via 或语气 delivery。queued 只是排队，未确认送达。",
      inputSchema: z.strictObject({
        to: text, messages: z.array(text).min(1),
        via: z.enum(["phone", "computer"]).optional(),
        delivery: z.string().refine(isDelivery).optional(),
      }),
    }, call("post"));
    server.registerTool("act", {
      description: "选择本轮现场的一项行动。choice 取该项引用，只有列出细项时才可指定 focus。以回执判断进展。",
      inputSchema: z.strictObject({ choice: text, focus: text.optional() }),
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
