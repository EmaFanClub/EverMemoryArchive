/**
 * Hono HTTP router mounting the EMA Companion Studio API under
 * `/api/plugins/@local/ema-beta`.
 */

import { Hono } from "hono";
import {
  EMA_ROUTER_MAX_BODY_BYTES,
  PayloadTooLargeError,
  readRequestBytesBounded,
} from "@prism-shadow/EverMemoryArchive";
import {
  handleWorkbenchRequest,
  type UseEmaRuntimeOptions,
  type WorkbenchHost,
} from "./module.js";

export interface EmaBetaRoutesDeps extends UseEmaRuntimeOptions {
  host?: WorkbenchHost;
}

export function createEmaBetaRoutes(deps: EmaBetaRoutesDeps = {}): Hono {
  const app = new Hono();

  app.all("*", async (c) => {
    const reqUrl = new URL(c.req.url);
    const prefix = "/api/plugins/@local/ema-beta";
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
      let bodyBytes: Uint8Array | undefined;
      if (hasBody) {
        try {
          bodyBytes = await readRequestBytesBounded(rawReq, EMA_ROUTER_MAX_BODY_BYTES);
        } catch (err) {
          if (err instanceof PayloadTooLargeError) {
            return c.json({ error: "Payload too large." }, 413);
          }
          throw err;
        }
      }
      const forwarded = new Request(targetUrl.toString(), {
        method: rawReq.method,
        headers: rawReq.headers,
        body: bodyBytes ? Buffer.from(bodyBytes) : undefined,
      });
      return await deps.worldHub.router.app.fetch(forwarded);
    }

    const query: Record<string, string> = {};
    for (const [k, v] of reqUrl.searchParams.entries()) {
      query[k] = v;
    }

    let body: unknown = undefined;
    if (c.req.method !== "GET" && c.req.method !== "HEAD") {
      let bodyBytes: Uint8Array;
      try {
        bodyBytes = await readRequestBytesBounded(c.req.raw, EMA_ROUTER_MAX_BODY_BYTES);
      } catch (err) {
        if (err instanceof PayloadTooLargeError) {
          return c.json({ error: "Payload too large." }, 413);
        }
        throw err;
      }
      const raw = Buffer.from(bodyBytes).toString("utf8");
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

export const createUseEmaRoutes = createEmaBetaRoutes;
export type UseEmaRoutesDeps = EmaBetaRoutesDeps;
