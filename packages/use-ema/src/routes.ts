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
    const prefix = "/api/plugins/@penguinharness/use-ema";
    const subPath = c.req.path.startsWith(prefix)
      ? c.req.path.slice(prefix.length) || "/"
      : c.req.path || "/";

    // Pass /world/* requests directly to the in-process SharedWorldHub Hono app so
    // exact raw body bytes, signature headers (e.g. X-Signature-Ed25519), and streaming
    // responses are preserved without JSON re-serialization.
    if (deps.worldHub && (subPath === "/world" || subPath.startsWith("/world/"))) {
      const targetUrl = new URL(`${subPath}${reqUrl.search}`, reqUrl.origin);
      const rawReq = c.req.raw;
      const hasBody = rawReq.method !== "GET" && rawReq.method !== "HEAD";
      const forwarded = new Request(targetUrl.toString(), {
        method: rawReq.method,
        headers: rawReq.headers,
        body: hasBody ? await rawReq.arrayBuffer() : undefined,
      });
      return await deps.worldHub.router.app.fetch(forwarded);
    }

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
