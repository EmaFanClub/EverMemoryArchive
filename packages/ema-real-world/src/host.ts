// Optional standalone host for desktop labs which do not run Penguin.
// The management page uses a different loopback origin and an independent
// unguessable path. The room never receives the URL, the broker or owner API.
import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { once } from "node:events";
import { RealityBroker } from "./broker.js";
import { ownerRoutes } from "./admin.js";
export { RealityBroker } from "./broker.js";
export type { Frame, RealityPort } from "./broker.js";
export type { Scope, Environment, Settings } from "./sources.js";

const assets = new Map([
  ["", "text/html"],
  ["index.html", "text/html"],
  ["app.js", "text/javascript"],
  ["style.css", "text/css"],
  ["icon.svg", "image/svg+xml"],
]);
export async function openLocalReality(file?: string) {
  const broker = new RealityBroker({ file, desktop: true }),
    app = ownerRoutes(broker);
  const root = "/" + randomBytes(24).toString("hex") + "/";
  let address = "";
  const server = createServer(async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'self'; base-uri 'none'; frame-ancestors 'none'; object-src 'none'; form-action 'none'",
    );
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Permissions-Policy", "geolocation=(), camera=(), microphone=()");
    const fail = (n: number) => {
      res.writeHead(n);
      res.end();
    };
    if (
      req.headers.host !== address.slice(7) ||
      !req.url?.startsWith(root) ||
      (req.headers.origin && req.headers.origin !== address) ||
      req.headers["sec-fetch-site"] === "cross-site"
    )
      return fail(403);
    const key = req.url.slice(root.length);
    try {
      const mime = assets.get(key);
      if (mime && req.method === "GET") {
        const file = new URL(
          "../workbenches/real-world/ui/" + (key || "index.html"),
          import.meta.url,
        );
        const body = readFileSync(file);
        res.writeHead(200, { "Content-Type": mime + "; charset=utf-8" });
        res.end(body);
        return;
      }
      if (!/^api\/(state|configure|search|decide)$/.test(key)) return fail(404);
      if (req.method !== "GET" && (req.method !== "POST" || req.headers.origin !== address))
        return fail(403);
      let body = "";
      req.setEncoding("utf8");
      for await (const chunk of req) {
        body += chunk;
        if (body.length > 2048) return fail(413);
      }
      const r = await app.request("/" + key.slice(4), {
        method: req.method,
        headers: {
          "x-ema-reality": String(req.headers["x-ema-reality"] || ""),
          "content-type": req.headers["content-type"] || "",
        },
        body: req.method === "POST" ? body : undefined,
      });
      res.writeHead(r.status, { "Content-Type": "application/json; charset=utf-8" });
      res.end(await r.text());
    } catch {
      fail(400);
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const a = server.address();
  if (!a || typeof a === "string") throw Error("no loopback");
  address = "http://127.0.0.1:" + a.port;
  return {
    ownerUrl: address + root,
    mount: (id: string) => broker.mount(id),
    close() {
      broker.dispose();
      server.closeAllConnections();
      server.close();
    },
  };
}
