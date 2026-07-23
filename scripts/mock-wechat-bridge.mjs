#!/usr/bin/env node
import http from "node:http";

const port = Number(process.env.WECHAT_BRIDGE_PORT || 2531);

const server = http.createServer(async (req, res) => {
  if (req.method === "POST" && req.url === "/message/send-text") {
    const chunks = [];
    for await (const chunk of req) {
      chunks.push(chunk);
    }
    const body = Buffer.concat(chunks).toString("utf8");
    console.log("[mock-wechat-bridge] send-text", body);
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: true, data: { messageId: `mock-${Date.now()}` } }));
    return;
  }

  res.writeHead(404, { "content-type": "application/json" });
  res.end(JSON.stringify({ ok: false, error: "not found" }));
});

server.listen(port, "127.0.0.1", () => {
  console.log(`[mock-wechat-bridge] listening on http://127.0.0.1:${port}`);
});
