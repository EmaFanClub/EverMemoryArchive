/**
 * @prism-shadow/ema - SimpleEmaRouter
 *
 * Web-standard HTTP resource router for EMA Worlds powered by Hono.
 * Conforms to EmaRouter interface from RFC-0001.
 */

import { Hono, type Context } from "hono";
import type {
  EmaRouter,
  EmaRouteHandler,
  EmaRouteEntry,
  EmaRouteContext,
  Disposable,
} from "./interfaces.js";

/**
 * Hard streaming request-body cap for all EMA Router POST/PUT/PATCH routes.
 * Sized at 8 MiB to comfortably hold a 5 MiB Base64 upload (6,990,508 chars) plus JSON metadata,
 * while rejecting oversized or unbounded chunked bodies with HTTP 413 BEFORE `JSON.parse`.
 */
export const EMA_ROUTER_MAX_BODY_BYTES = 8 * 1024 * 1024;

export class PayloadTooLargeError extends Error {
  constructor(maxBytes: number) {
    super(`Request body exceeds ${maxBytes} byte limit.`);
    this.name = "PayloadTooLargeError";
  }
}

export async function readRequestBytesBounded(
  req: Request,
  maxBytes: number = EMA_ROUTER_MAX_BODY_BYTES,
): Promise<Uint8Array> {
  const cl = req.headers.get("content-length");
  if (cl) {
    const parsedLen = Number(cl);
    if (Number.isFinite(parsedLen) && parsedLen > maxBytes) {
      await req.body?.cancel().catch(() => {});
      throw new PayloadTooLargeError(maxBytes);
    }
  }
  if (!req.body) {
    return new Uint8Array(0);
  }
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new PayloadTooLargeError(maxBytes);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const merged = Buffer.concat(chunks, total);
  return new Uint8Array(merged.buffer, merged.byteOffset, merged.byteLength);
}

interface RouteRegistration {
  readonly path: string;
  readonly handler: EmaRouteHandler;
  readonly description?: string;
  readonly worldName?: string;
  disposed?: boolean;
}

export class SimpleEmaRouter implements EmaRouter {
  private routes: RouteRegistration[] = [];
  private honoApp: Hono | null = null;

  /**
   * The underlying Hono instance, supporting Web Standard Fetch and Penguin plugin route binding.
   * Built lazily from mounted routes on demand.
   */
  get app(): Hono {
    return this.getApp();
  }

  /**
   * Mounts a handler under a standard Hono route path (e.g. `/world/channel/*` or `/world/channel/messages/:id`).
   * Preserves exact registration order.
   */
  serve(path: string, handler: EmaRouteHandler, description?: string, worldName?: string): Disposable {
    const entry: RouteRegistration = {
      path,
      handler,
      description,
      worldName,
      disposed: false,
    };

    this.routes.push(entry);
    this.honoApp = null;

    return {
      dispose: () => {
        if (!entry.disposed) {
          entry.disposed = true;
          this.honoApp = null;
        }
      },
    };
  }

  private getApp(): Hono {
    if (!this.honoApp) {
      // Lazy delete: compact out tombstoned routes in a single O(n) pass during rebuild
      this.routes = this.routes.filter((r) => !r.disposed);

      const app = new Hono();

      app.onError((err, c) => {
        return c.text(err.message || "Internal Server Error", 500);
      });

      for (const entry of this.routes) {
        app.all(entry.path, async (c: Context) => {
          const url = new URL(c.req.url);
          let body: unknown;
          let rawBody: string | undefined;
          let rawBodyBytes: Uint8Array | undefined;
          if (
            c.req.method === "POST" ||
            c.req.method === "PUT" ||
            c.req.method === "PATCH" ||
            c.req.method === "DELETE"
          ) {
            const contentType = c.req.header("content-type") || "";
            try {
              rawBodyBytes = await readRequestBytesBounded(c.req.raw, EMA_ROUTER_MAX_BODY_BYTES);
            } catch (err) {
              if (err instanceof PayloadTooLargeError) {
                return c.json({ error: "Payload too large." }, 413);
              }
              throw err;
            }
            if (rawBodyBytes.byteLength > 0) {
              rawBody = Buffer.from(
                rawBodyBytes.buffer,
                rawBodyBytes.byteOffset,
                rawBodyBytes.byteLength,
              ).toString("utf8");
              if (contentType.includes("application/json")) {
                try {
                  body = JSON.parse(rawBody);
                } catch {
                  body = undefined;
                }
              } else {
                body = rawBody;
              }
            }
          }

          const ctx: EmaRouteContext = {
            path: c.req.path,
            params: (c.req.param() || {}) as Record<string, string>,
            query: url.searchParams,
            body,
            rawBody,
            rawBodyBytes,
            method: c.req.method,
            headers: c.req.raw.headers,
            req: c.req.raw,
            raw: c,
          };

          const result = await entry.handler(ctx);
          if (result instanceof Response) {
            return result;
          }
          if (result === undefined) {
            return c.body(null, 204);
          }
          if (typeof result === "string") {
            return c.text(result);
          }
          return c.json(result);
        });
      }

      this.honoApp = app;
    }

    return this.honoApp;
  }

  /**
   * Reads a resource by URI path using Web Standard request dispatch.
   *
   * @throws {Error} if route is not found or handler throws.
   */
  async read<T = unknown>(uri: string, init?: RequestInit): Promise<T> {
    const url = new URL(uri, "http://localhost");
    const res = await this.getApp().request(url.toString(), init);

    if (res.status === 404) {
      throw new Error(`Route not found: ${url.pathname}`);
    }

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new Error(`Route error (${res.status}): ${errText || url.pathname}`);
    }

    if (res.status === 204 || res.headers.get("content-length") === "0") {
      return undefined as unknown as T;
    }

    const contentType = res.headers.get("content-type") || "";
    if (contentType.includes("application/json")) {
      return (await res.json()) as T;
    }

    return (await res.text()) as unknown as T;
  }

  /**
   * Lists all mounted route prefixes in their exact registration order.
   */
  listRoutes(): ReadonlyArray<EmaRouteEntry> {
    return this.routes
      .filter((r) => !r.disposed)
      .map((r) => ({
        prefix: r.path,
        description: r.description,
        worldName: r.worldName,
      }));
  }
}
