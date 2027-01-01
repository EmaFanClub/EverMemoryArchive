import { Hono } from "hono";
import { cities } from "./sources.js";

// The user can look up city centres here. Only Penguin can save a choice.
export function ownerRoutes(get: typeof fetch = fetch) {
  const app = new Hono();
  app.post("/search", async (c) => {
    const req = c.req.raw;
    c.header("Cache-Control", "no-store");
    if (req.headers.get("sec-fetch-site") === "cross-site" || req.headers.get("x-ema-reality") !== "owner")
      return c.json({ error: "forbidden" }, 403);
    if (req.headers.get("content-type") !== "application/json")
      return c.json({ error: "method" }, 405);
    try {
      const text = await req.text();
      if (text.length > 2048) return c.json({ error: "too large" }, 413);
      return c.json({ cities: await cities(JSON.parse(text).city, get) });
    } catch {
      return c.json({ error: "城市查询失败，请检查网络或改用手动输入。" }, 400);
    }
  });
  return app;
}
