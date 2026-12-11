import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import {
  PenguinServerHttpError,
  PenguinServerLLMClient,
} from "../src/cognition/llm-client.js";

interface MockRequestRecord {
  method: string;
  url: string;
  body: any;
}

function startMockPenguinServer(
  handler: (
    req: http.IncomingMessage,
    res: http.ServerResponse,
    body: any,
    records: MockRequestRecord[],
  ) => void,
): Promise<{
  baseUrl: string;
  records: MockRequestRecord[];
  close: () => Promise<void>;
}> {
  const records: MockRequestRecord[] = [];
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      let parsed: any = undefined;
      if (raw.trim()) {
        try {
          parsed = JSON.parse(raw);
        } catch {
          parsed = raw;
        }
      }
      records.push({
        method: req.method || "GET",
        url: req.url || "/",
        body: parsed,
      });
      handler(req, res, parsed, records);
    });
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address() as AddressInfo;
      resolve({
        baseUrl: `http://127.0.0.1:${addr.port}`,
        records,
        close: () =>
          new Promise<void>((resClose, rejClose) => {
            server.closeAllConnections?.();
            server.close((err) => (err ? rejClose(err) : resClose()));
          }),
      });
    });
  });
}

function serveBasicSseAndTasks(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  replyText = "你好呀",
): boolean {
  const url = req.url || "";
  if (req.method === "PATCH" && url.startsWith("/api/sessions/")) {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: true }));
    return true;
  }
  if (req.method === "GET" && url.endsWith("/stream")) {
    res.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache",
    });
    res.write(`event: server_event\ndata: ${JSON.stringify({ type: "task_state", state: "idle" })}\n\n`);
    const timer = setInterval(() => {
      // Wait for POST /tasks to trigger completion on this test server
    }, 5000);
    req.on("close", () => clearInterval(timer));
    (res as any).__sseReply = () => {
      res.write(`event: server_event\ndata: ${JSON.stringify({ type: "task_state", state: "running" })}\n\n`);
      res.write(
        `data: ${JSON.stringify({ origin: [], payload: { type: "text", role: "assistant", text: replyText } })}\n\n`,
      );
      res.write(
        `data: ${JSON.stringify({ origin: [], payload: { type: "token_usage", usage: { input: 10, output: 5, total: 15 } } })}\n\n`,
      );
      res.write(`event: server_event\ndata: ${JSON.stringify({ type: "task_state", state: "idle" })}\n\n`);
      res.end();
    };
    return true;
  }
  return false;
}

describe("PenguinServerLLMClient.switchSessionModel & runInPersistentSession", () => {
  let activeClose: (() => Promise<void>) | null = null;

  afterEach(async () => {
    if (activeClose) {
      await activeClose();
      activeClose = null;
    }
  });

  it("triggers POST /switch-model on 200 immediate switch, adopts updated sessionId, and returns actual model", async () => {
    let activeSseRes: any = null;
    const srv = await startMockPenguinServer((req, res) => {
      const url = req.url || "";
      if (req.method === "GET" && url === "/api/sessions/sess-old") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            session: {
              sessionId: "sess-old",
              provider: "penguin-go",
              modelId: "gemini-3.8-flash",
              status: "idle",
            },
          }),
        );
        return;
      }
      if (req.method === "POST" && url === "/api/sessions/sess-old/switch-model") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            session: {
              sessionId: "sess-rotated-2",
              provider: "penguin-go",
              modelId: "gemini-4-argon",
              status: "idle",
            },
          }),
        );
        return;
      }
      if (req.method === "GET" && url === "/api/sessions/sess-rotated-2/stream") {
        activeSseRes = res;
        serveBasicSseAndTasks(req, res, "已切换到 argon 模型");
        return;
      }
      if (req.method === "POST" && url === "/api/sessions/sess-rotated-2/tasks") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: true }));
        setTimeout(() => activeSseRes?.__sseReply?.(), 15);
        return;
      }
      if (serveBasicSseAndTasks(req, res)) return;
      res.writeHead(404);
      res.end("not found");
    });
    activeClose = srv.close;

    const client = new PenguinServerLLMClient({ baseUrl: srv.baseUrl });
    const out = await client.runInPersistentSession("hello", {
      sessionId: "sess-old",
      provider: "penguin-go",
      modelId: "gemini-4-argon",
    });

    expect(out.sessionId).toBe("sess-rotated-2");
    expect(out.provider).toBe("penguin-go");
    expect(out.modelId).toBe("gemini-4-argon");
    expect(out.createdNewSession).toBe(false);
    expect(out.text).toBe("已切换到 argon 模型");

    const switchReq = srv.records.find(
      (r) => r.method === "POST" && r.url === "/api/sessions/sess-old/switch-model",
    );
    expect(switchReq?.body).toEqual({
      provider: "penguin-go",
      modelId: "gemini-4-argon",
      whenIdle: true,
    });
  });

  it("polls GET /api/sessions/:id on 202 until model matches and status !== compacting", async () => {
    let getCount = 0;
    let activeSseRes: any = null;
    const srv = await startMockPenguinServer((req, res) => {
      const url = req.url || "";
      if (req.method === "GET" && url === "/api/sessions/sess-202") {
        getCount += 1;
        res.writeHead(200, { "content-type": "application/json" });
        if (getCount === 1) {
          res.end(
            JSON.stringify({
              session: {
                sessionId: "sess-202",
                provider: "penguin-go",
                modelId: "gemini-3.8-flash",
                status: "idle",
              },
            }),
          );
        } else if (getCount === 2) {
          res.end(
            JSON.stringify({
              session: {
                sessionId: "sess-202",
                provider: "penguin-go",
                modelId: "gemini-3.8-flash",
                status: "compacting",
              },
            }),
          );
        } else {
          res.end(
            JSON.stringify({
              session: {
                sessionId: "sess-202",
                provider: "penguin-go",
                modelId: "deepseek-v4-pro",
                status: "idle",
              },
            }),
          );
        }
        return;
      }
      if (req.method === "POST" && url === "/api/sessions/sess-202/switch-model") {
        res.writeHead(202, { "content-type": "application/json" });
        res.end(JSON.stringify({ sessionId: "sess-202" }));
        return;
      }
      if (req.method === "GET" && url === "/api/sessions/sess-202/stream") {
        activeSseRes = res;
        serveBasicSseAndTasks(req, res, "202 轮询切换成功");
        return;
      }
      if (req.method === "POST" && url === "/api/sessions/sess-202/tasks") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: true }));
        setTimeout(() => activeSseRes?.__sseReply?.(), 15);
        return;
      }
      if (serveBasicSseAndTasks(req, res)) return;
      res.writeHead(404);
      res.end("not found");
    });
    activeClose = srv.close;

    const client = new PenguinServerLLMClient({ baseUrl: srv.baseUrl });
    const out = await client.runInPersistentSession("hello", {
      sessionId: "sess-202",
      provider: "penguin-go",
      modelId: "deepseek-v4-pro",
    });

    expect(getCount).toBeGreaterThanOrEqual(3);
    expect(out.provider).toBe("penguin-go");
    expect(out.modelId).toBe("deepseek-v4-pro");
    expect(out.text).toBe("202 轮询切换成功");
  });

  it("treats 409 code === 'same_model' as idempotently ready", async () => {
    let activeSseRes: any = null;
    const srv = await startMockPenguinServer((req, res) => {
      const url = req.url || "";
      if (req.method === "GET" && url === "/api/sessions/sess-same") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            session: {
              sessionId: "sess-same",
              provider: "penguin-go",
              modelId: "gemini-3.8-flash",
              status: "idle",
            },
          }),
        );
        return;
      }
      if (req.method === "POST" && url === "/api/sessions/sess-same/switch-model") {
        res.writeHead(409, { "content-type": "application/json" });
        res.end(JSON.stringify({ code: "same_model", error: "Already using target model" }));
        return;
      }
      if (req.method === "GET" && url === "/api/sessions/sess-same/stream") {
        activeSseRes = res;
        serveBasicSseAndTasks(req, res, "幂等就绪");
        return;
      }
      if (req.method === "POST" && url === "/api/sessions/sess-same/tasks") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: true }));
        setTimeout(() => activeSseRes?.__sseReply?.(), 15);
        return;
      }
      if (serveBasicSseAndTasks(req, res)) return;
      res.writeHead(404);
      res.end("not found");
    });
    activeClose = srv.close;

    const client = new PenguinServerLLMClient({ baseUrl: srv.baseUrl });
    const out = await client.runInPersistentSession("hello", {
      sessionId: "sess-same",
      provider: "penguin-go",
      modelId: "gemini-4-argon",
    });

    expect(out.provider).toBe("penguin-go");
    expect(out.modelId).toBe("gemini-4-argon");
    expect(out.text).toBe("幂等就绪");
  });

  it("fails closed on 409 model_unavailable without falling back to the old model", async () => {
    const srv = await startMockPenguinServer((req, res) => {
      const url = req.url || "";
      if (req.method === "GET" && url === "/api/sessions/sess-reject") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            session: {
              sessionId: "sess-reject",
              provider: "penguin-go",
              modelId: "gemini-3.8-flash",
              status: "idle",
            },
          }),
        );
        return;
      }
      if (req.method === "POST" && url === "/api/sessions/sess-reject/switch-model") {
        res.writeHead(409, { "content-type": "application/json" });
        res.end(JSON.stringify({ code: "model_unavailable", error: "Model disabled or missing key" }));
        return;
      }
      res.writeHead(500);
      res.end("should not reach task execution");
    });
    activeClose = srv.close;

    const client = new PenguinServerLLMClient({ baseUrl: srv.baseUrl });
    let caught: unknown = null;
    try {
      await client.runInPersistentSession("hello", {
        sessionId: "sess-reject",
        provider: "penguin-go",
        modelId: "non-existent-model",
      });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(PenguinServerHttpError);
    expect((caught as PenguinServerHttpError).status).toBe(409);
    expect((caught as PenguinServerHttpError).code).toBe("model_unavailable");
    expect(srv.records.some((r) => r.url.includes("/tasks"))).toBe(false);
    expect(srv.records.some((r) => r.url.includes("/stream"))).toBe(false);
  });

  it("creates a brand-new session with target model when switch-model returns 404", async () => {
    let activeSseRes: any = null;
    const srv = await startMockPenguinServer((req, res) => {
      const url = req.url || "";
      if (req.method === "GET" && url === "/api/sessions/sess-gone") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            session: {
              sessionId: "sess-gone",
              provider: "penguin-go",
              modelId: "gemini-3.8-flash",
              status: "idle",
            },
          }),
        );
        return;
      }
      if (req.method === "POST" && url === "/api/sessions/sess-gone/switch-model") {
        res.writeHead(404, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "Session not found" }));
        return;
      }
      if (
        req.method === "POST" &&
        url === "/api/projects/default_project/agents/ema_minimal/sessions"
      ) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            session: {
              sessionId: "sess-rebuilt",
              provider: "penguin-go",
              modelId: "gemini-4-argon",
            },
          }),
        );
        return;
      }
      if (req.method === "GET" && url === "/api/sessions/sess-rebuilt/stream") {
        activeSseRes = res;
        serveBasicSseAndTasks(req, res, "重建会话成功");
        return;
      }
      if (req.method === "POST" && url === "/api/sessions/sess-rebuilt/tasks") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: true }));
        setTimeout(() => activeSseRes?.__sseReply?.(), 15);
        return;
      }
      if (serveBasicSseAndTasks(req, res)) return;
      res.writeHead(404);
      res.end("not found");
    });
    activeClose = srv.close;

    const client = new PenguinServerLLMClient({ baseUrl: srv.baseUrl });
    const out = await client.runInPersistentSession("hello", {
      sessionId: "sess-gone",
      provider: "penguin-go",
      modelId: "gemini-4-argon",
    });

    expect(out.sessionId).toBe("sess-rebuilt");
    expect(out.createdNewSession).toBe(true);
    expect(out.provider).toBe("penguin-go");
    expect(out.modelId).toBe("gemini-4-argon");
    expect(out.text).toBe("重建会话成功");
  });

  it("skips switch-model for minimal mocks that omit provider/modelId in GET /api/sessions/:id", async () => {
    let activeSseRes: any = null;
    const srv = await startMockPenguinServer((req, res) => {
      const url = req.url || "";
      if (req.method === "GET" && url === "/api/sessions/sess-minimal") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ session: { sessionId: "sess-minimal" } }));
        return;
      }
      if (req.method === "GET" && url === "/api/sessions/sess-minimal/stream") {
        activeSseRes = res;
        serveBasicSseAndTasks(req, res, "极简 mock 兼容");
        return;
      }
      if (req.method === "POST" && url === "/api/sessions/sess-minimal/tasks") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: true }));
        setTimeout(() => activeSseRes?.__sseReply?.(), 15);
        return;
      }
      if (serveBasicSseAndTasks(req, res)) return;
      res.writeHead(404);
      res.end("not found");
    });
    activeClose = srv.close;

    const client = new PenguinServerLLMClient({ baseUrl: srv.baseUrl });
    const out = await client.runInPersistentSession("hello", {
      sessionId: "sess-minimal",
      provider: "penguin-go",
      modelId: "gemini-4-argon",
    });

    expect(srv.records.some((r) => r.url.includes("switch-model"))).toBe(false);
    expect(out.provider).toBe("penguin-go");
    expect(out.modelId).toBe("gemini-4-argon");
    expect(out.text).toBe("极简 mock 兼容");
  });

  it("aborts/times out switchSessionModel on hung POST or external AbortSignal", async () => {
    const srv = await startMockPenguinServer((req, res) => {
      const url = req.url || "";
      if (req.method === "POST" && url === "/api/sessions/sess-hang/switch-model") {
        // Intentionally never respond so timeout / AbortSignal triggers
        res.on("close", () => {
          if (!res.writableEnded) res.end();
        });
        return;
      }
      res.writeHead(404);
      res.end("not found");
    });
    activeClose = srv.close;

    const client = new PenguinServerLLMClient({ baseUrl: srv.baseUrl });

    // 1. Timeout bound via timeoutMs
    await expect(
      client.switchSessionModel("sess-hang", {
        provider: "penguin-go",
        modelId: "gemini-4-argon",
        timeoutMs: 80,
      }),
    ).rejects.toThrow();

    // 2. External AbortSignal
    const ac = new AbortController();
    setTimeout(() => ac.abort(new Error("caller cancelled")), 30);
    await expect(
      client.switchSessionModel("sess-hang", {
        provider: "penguin-go",
        modelId: "gemini-4-argon",
        timeoutMs: 5000,
        signal: ac.signal,
      }),
    ).rejects.toThrow(/caller cancelled/i);
  });

  it("throws AbortError/timeout when runInPersistentSession SSE stream times out instead of returning partial text", async () => {
    const srv = await startMockPenguinServer((req, res) => {
      const url = req.url || "";
      if (req.method === "GET" && url === "/api/sessions/sess-sse-hang") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            session: {
              sessionId: "sess-sse-hang",
              provider: "penguin-go",
              modelId: "gemini-4-argon",
              status: "idle",
            },
          }),
        );
        return;
      }
      if (req.method === "PATCH" && url.startsWith("/api/sessions/")) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: true }));
        return;
      }
      if (req.method === "GET" && url === "/api/sessions/sess-sse-hang/stream") {
        res.writeHead(200, {
          "content-type": "text/event-stream; charset=utf-8",
          "cache-control": "no-cache",
        });
        res.write(
          `event: server_event\ndata: ${JSON.stringify({ type: "task_state", state: "idle" })}\n\n`,
        );
        // Send partial text after /tasks, then keep stream open until client aborts on timeout
        (res as any).__emitPartial = () => {
          res.write(
            `event: server_event\ndata: ${JSON.stringify({ type: "task_state", state: "running" })}\n\n`,
          );
          res.write(
            `data: ${JSON.stringify({ origin: [], payload: { type: "text", role: "assistant", text: "半截回复" } })}\n\n`,
          );
        };
        (srv as any).__sse = res;
        return;
      }
      if (req.method === "POST" && url === "/api/sessions/sess-sse-hang/tasks") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: true }));
        setTimeout(() => (srv as any).__sse?.__emitPartial?.(), 10);
        return;
      }
      res.writeHead(404);
      res.end("not found");
    });
    activeClose = srv.close;

    const client = new PenguinServerLLMClient({ baseUrl: srv.baseUrl });
    let caught: any = null;
    try {
      await client.runInPersistentSession("hello", {
        sessionId: "sess-sse-hang",
        provider: "penguin-go",
        modelId: "gemini-4-argon",
        timeoutMs: 120,
      });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(Error);
    expect(caught.name === "AbortError" || /timed out|abort/i.test(caught.message)).toBe(true);
  });

  it("propagates non-404 errors (401/500) from GET /api/sessions/:id without creating a new session", async () => {
    for (const status of [401, 500]) {
      const srv = await startMockPenguinServer((req, res) => {
        const url = req.url || "";
        if (req.method === "GET" && url === "/api/sessions/sess-err") {
          res.writeHead(status, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: status === 401 ? "unauthorized" : "server error" }));
          return;
        }
        res.writeHead(500);
        res.end("should not create new session");
      });
      activeClose = srv.close;

      const client = new PenguinServerLLMClient({ baseUrl: srv.baseUrl });
      let caught: unknown = null;
      try {
        await client.runInPersistentSession("hello", {
          sessionId: "sess-err",
          provider: "penguin-go",
          modelId: "gemini-4-argon",
        });
      } catch (err) {
        caught = err;
      }

      expect(caught).toBeInstanceOf(PenguinServerHttpError);
      expect((caught as PenguinServerHttpError).status).toBe(status);
      expect(srv.records.some((r) => r.method === "POST" && r.url.endsWith("/sessions"))).toBe(
        false,
      );

      await srv.close();
      activeClose = null;
    }
  });
});
