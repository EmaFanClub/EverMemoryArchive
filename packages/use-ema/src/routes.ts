/**
 * Hono HTTP router mounting the EMA Companion Studio API under
 * `/api/plugins/@local/ema-beta`.
 */

import fs from "node:fs";
import path from "node:path";
import { Hono } from "hono";
import {
  EMA_ROUTER_MAX_BODY_BYTES,
  PayloadTooLargeError,
  readRequestBytesBounded,
  type KernelInvalidationHint,
} from "@prism-shadow/EverMemoryArchive";
import {
  getOrCreateKernelStore,
  handleWorkbenchRequest,
  resolveEmaConfig,
  type UseEmaRuntimeOptions,
  type WorkbenchHost,
} from "./module.js";
import { resolveWorldAssetsRoot } from "./routes/kernel-world.js";
import { resolveCustomAssetsRoot } from "./services/world-asset-gen.js";

export interface EmaBetaRoutesDeps extends UseEmaRuntimeOptions {
  host?: WorkbenchHost;
}

const ASSET_CONTENT_TYPES: Record<string, string> = {
  ".png": "image/png",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
};

const BILIBILI_WRITE_ACTION_RE =
  /^\/world\/bilibili\/actions\/(?:comment|dynamic|dm|post|reply|like|danmaku)(?:$|[./])/i;

export function createEmaBetaRoutes(deps: EmaBetaRoutesDeps = {}): Hono {
  const app = new Hono();

  app.all("*", async (c) => {
    const reqUrl = new URL(c.req.url);
    const prefix = "/api/plugins/@local/ema-beta";
    const rawSubPath = c.req.path.startsWith(prefix)
      ? c.req.path.slice(prefix.length) || "/"
      : c.req.path || "/";
    let subPath = rawSubPath;
    try {
      subPath = decodeURIComponent(rawSubPath).replace(/\/+/g, "/");
    } catch {
      return c.json({ error: "Malformed request path encoding." }, 400);
    }

    // Static world-assets serving with strict traversal & symlink confinement
    if (c.req.method === "GET" && subPath.startsWith("/assets/")) {
      const rawRel = rawSubPath.startsWith("/assets/")
        ? rawSubPath.slice("/assets/".length)
        : "";
      const rel = subPath.slice("/assets/".length);
      if (
        !rel ||
        rawRel.startsWith("/") ||
        rel.startsWith("/") ||
        rel.includes("\\") ||
        rel.includes("\0")
      ) {
        return c.json({ error: "Invalid asset path." }, 400);
      }
      const segments = rel.split("/");
      if (segments.some((seg) => seg === "." || seg === ".." || seg === "")) {
        return c.json({ error: "Forbidden asset path." }, 403);
      }
      const rootsToTry: Array<{ dir: string; custom: boolean }> = [];
      try {
        const cfg = resolveEmaConfig(deps);
        const customRoot = resolveCustomAssetsRoot(cfg);
        if (fs.existsSync(customRoot)) {
          rootsToTry.push({ dir: customRoot, custom: true });
        }
      } catch {
        // fallback cleanly to built-in assetsRoot
      }
      const assetsRoot = resolveWorldAssetsRoot();
      if (assetsRoot) {
        rootsToTry.push({ dir: assetsRoot, custom: false });
      }
      if (rootsToTry.length === 0) {
        return c.json({ error: "World assets directory not found." }, 404);
      }

      for (const entry of rootsToTry) {
        let realRoot: string;
        try {
          realRoot = fs.realpathSync(entry.dir);
        } catch {
          continue;
        }
        const candidate = path.resolve(realRoot, rel);
        let stat: fs.Stats;
        let realCandidate: string;
        try {
          stat = fs.statSync(candidate);
          realCandidate = fs.realpathSync(candidate);
        } catch {
          continue;
        }
        if (!realCandidate.startsWith(realRoot + path.sep)) {
          return c.json({ error: "Forbidden asset path." }, 403);
        }
        if (!stat.isFile()) {
          continue;
        }
        const ext = path.extname(realCandidate).toLowerCase();
        const contentType = ASSET_CONTENT_TYPES[ext] ?? "application/octet-stream";
        const bytes = fs.readFileSync(realCandidate);
        return new Response(new Uint8Array(bytes), {
          status: 200,
          headers: {
            "content-type": contentType,
            "cache-control": entry.custom ? "no-cache" : "public, max-age=3600",
          },
        });
      }
      return c.json({ error: "Asset not found." }, 404);
    }

    // S3-PK-6 Invalidation-only SSE stream (ZERO private memory/message text!)
    if (c.req.method === "GET" && subPath === "/kernel/stream") {
      const effectiveCfg = resolveEmaConfig(deps);
      const kernelStore = getOrCreateKernelStore(effectiveCfg);
      if (kernelStore.isKillSwitchDisabled("sse")) {
        return c.json({ ok: false, error: "KILL_SWITCH_ACTIVE:sse" }, 503);
      }

      const encoder = new TextEncoder();
      let closed = false;
      let unsubscribe: (() => void) | null = null;
      let keepaliveTimer: ReturnType<typeof setInterval> | null = null;

      const cleanup = () => {
        if (closed) return;
        closed = true;
        if (unsubscribe) {
          try {
            unsubscribe();
          } catch {
            // ignore
          }
          unsubscribe = null;
        }
        if (keepaliveTimer) {
          clearInterval(keepaliveTimer);
          keepaliveTimer = null;
        }
      };

      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          const safeEnqueue = (chunk: string) => {
            if (closed) return;
            try {
              controller.enqueue(encoder.encode(chunk));
            } catch {
              cleanup();
            }
          };

          safeEnqueue("retry: 3000\n\n");

          unsubscribe = kernelStore.onInvalidate((hint: KernelInvalidationHint) => {
            const payload = {
              personaId: hint.personaId,
              revision: hint.revision,
              factToken: hint.factToken,
              reason: hint.reason,
            };
            safeEnqueue(`event: invalidate\ndata: ${JSON.stringify(payload)}\n\n`);
          });

          keepaliveTimer = setInterval(() => {
            safeEnqueue(": keepalive\n\n");
          }, 15_000);
          if (typeof (keepaliveTimer as { unref?: () => void }).unref === "function") {
            (keepaliveTimer as { unref: () => void }).unref();
          }

          const abortSignal = c.req.raw?.signal;
          if (abortSignal) {
            if (abortSignal.aborted) {
              cleanup();
              try {
                controller.close();
              } catch {
                // ignore
              }
            } else {
              abortSignal.addEventListener(
                "abort",
                () => {
                  cleanup();
                  try {
                    controller.close();
                  } catch {
                    // ignore
                  }
                },
                { once: true },
              );
            }
          }
        },
        cancel() {
          cleanup();
        },
      });

      return new Response(stream, {
        status: 200,
        headers: {
          "content-type": "text/event-stream; charset=utf-8",
          "cache-control": "no-cache, no-transform",
          connection: "keep-alive",
        },
      });
    }

    // S3-PK-6 / S4-A Fail-closed HTTP edge guard for Bilibili write endpoints
    if (
      c.req.method !== "GET" &&
      c.req.method !== "HEAD" &&
      BILIBILI_WRITE_ACTION_RE.test(subPath)
    ) {
      const effectiveCfg = resolveEmaConfig(deps);
      const kernelStore = getOrCreateKernelStore(effectiveCfg);
      if (kernelStore.isKillSwitchDisabled("bilibili_write")) {
        return c.json({ ok: false, error: "KILL_SWITCH_ACTIVE:bilibili_write" }, 403);
      }
    }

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
