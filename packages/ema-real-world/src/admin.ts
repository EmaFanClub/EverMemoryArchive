import { Hono } from "hono";
import type { RealityBroker } from "./broker.js";

export const prefix = "/api/plugins/@penguinharness/ema-real-world";
// Registered on Penguin's user-authenticated route, never on the EMA router.
export function ownerRoutes(broker: RealityBroker) {
  const app = new Hono();
  app.all("*", async (c) => {
    const req = c.req.raw;
    const path = c.req.path.startsWith(prefix) ? c.req.path.slice(prefix.length) : c.req.path;
    c.header("Cache-Control", "no-store");
    if (
      req.headers.get("sec-fetch-site") === "cross-site" ||
      req.headers.get("x-ema-reality") !== "owner"
    )
      return c.json({ error: "forbidden" }, 403);
    if (path === "/state" && req.method === "GET") return c.json(broker.owner());
    if (req.method !== "POST" || req.headers.get("content-type") !== "application/json")
      return c.json({ error: "method" }, 405);
    try {
      const text = await req.text();
      if (text.length > 2048) return c.json({ error: "too large" }, 413);
      const x = JSON.parse(text);
      if (path === "/configure") return c.json(broker.configure(x));
      if (path === "/search") return c.json({ cities: await broker.search(x.city) });
      if (path === "/decide" && !broker.owner().managed)
        return c.json(broker.decide(x.id, x.action, x.duration));
      return c.json({ error: "not found" }, 404);
    } catch {
      return c.json(
        {
          error:
            path === "/search"
              ? "城市查询失败，请检查网络或改用手动输入。"
              : "未生效，请检查配置或刷新申请。",
        },
        400,
      );
    }
  });
  return app;
}
