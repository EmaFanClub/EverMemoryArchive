/**
 * Hono HTTP router mounting the EMA Companion Studio API under
 * `/api/plugins/@penguinharness/use-ema`.
 */

import { Hono } from "hono";
import {
  handleWorkbenchRequest,
  type UseEmaRuntimeOptions,
  type WorkbenchHost,
} from "./module.js";

export interface UseEmaRoutesDeps extends UseEmaRuntimeOptions {
  host?: WorkbenchHost;
}

export function createUseEmaRoutes(deps: UseEmaRoutesDeps = {}): Hono {
  const app = new Hono();

  app.all("*", async (c) => {
    const reqUrl = new URL(c.req.url);
    const query: Record<string, string> = {};
    for (const [k, v] of reqUrl.searchParams.entries()) {
      query[k] = v;
    }

    let body: unknown = undefined;
    if (c.req.method !== "GET" && c.req.method !== "HEAD") {
      const raw = await c.req.text();
      if (raw.trim().length > 0) {
        try {
          body = JSON.parse(raw);
        } catch {
          return c.json({ error: "Request body must be valid JSON." }, 400);
        }
      }
    }

    // Hono sub-router mounted at `/api/plugins/@penguinharness/use-ema` receives the
    // full pathname in `c.req.path` when nested via `app.route(...)` or the stripped path
    // in standalone tests. Normalize both cleanly.
    const prefix = "/api/plugins/@penguinharness/use-ema";
    const subPath = c.req.path.startsWith(prefix)
      ? c.req.path.slice(prefix.length) || "/"
      : c.req.path || "/";

    const res = await handleWorkbenchRequest(
      {
        method: c.req.method,
        path: subPath,
        query,
        body,
      },
      deps.host,
      deps,
    );

    const status = (res.status ?? 200) as 200;
    if (res.headers) {
      for (const [k, v] of Object.entries(res.headers)) {
        c.header(k, v);
      }
    }
    return c.json(res.body ?? {}, status);
  });

  return app;
}
