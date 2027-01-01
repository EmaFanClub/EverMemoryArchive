/** Penguin authenticates the user. The selected operation supplies any stronger Studio policy. */
import { Hono, type Context } from "hono";
import { stream } from "hono/streaming";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { forwardWorld, isWorld } from "@prism-shadow/ema-world/world-http.js";
import { DEFAULT_PENGUIN_PROJECT_ID } from "@prism-shadow/ema-penguin/paths.js";
import { PayloadTooLargeError, readRequestBytesBounded } from "@prism-shadow/ema-world/router.js";
import { bindStudioEdit, denied, invalid } from "./routes/edits.js";
import { operation, operationContext } from "./routes/index.js";
import type { OperationContext, UseEmaRuntimeOptions, WorkbenchResponse } from "./routes/types.js";
import { workbenchRoutePath } from "./service.js";

export interface UseEmaRoutesDeps extends UseEmaRuntimeOptions, Pick<OperationContext, "host" | "getTtsSynthesizer"> {}

function reply(c: Context, result: WorkbenchResponse | Response) {
  if (result instanceof Response) return result;
  for (const [name, value] of Object.entries(result.headers ?? {})) c.header(name, value);
  if (result.status === 304) return c.body(null, 304);
  return c.json(result.body ?? {}, (result.status ?? 200) as ContentfulStatusCode);
}

export function createUseEmaRoutes(deps: UseEmaRoutesDeps = {}): Hono {
  const app = new Hono();
  app.all("*", async c => {
    const { method, raw } = c.req, url = new URL(raw.url);
    const path = workbenchRoutePath(url.pathname), edit = c.req.header("X-Ema-Edit");
    if (edit === undefined && isWorld(path)) return forwardWorld(raw, path, deps.worldClient);
    const route = operation(method, path);
    if (!route) return c.json({ error: `Route not found: ${method} ${path}` }, 404);
    const { access } = route;
    if (access === "scope" || access === "world") c.header("Cache-Control", "no-store");
    if (access === "world") {
      const site = c.req.header("sec-fetch-site");
      if ((site && site !== "same-origin" && site !== "none") || c.req.header("x-ema-workbench") !== "world-access")
        return c.json({ error: "请从 EMA 工坊管理权限。" }, 403);
    }
    // Never trust a browser field, the model or a local API token for this identity.
    const { user, sessionVia } = c.var as { user?: { isAdmin?: boolean; userId?: string }; sessionVia?: string };
    const admin = user?.isAdmin === true && (sessionVia === "desktop" || sessionVia === "password");
    const studio = admin && user.userId?.trim() ? { userId: user.userId, projectId: DEFAULT_PENGUIN_PROJECT_ID } : undefined;
    const scoped = edit !== undefined || access === "scope" || access === "project";
    if ((scoped && !studio) || (access === "admin" && !admin))
      return c.json({ error: "Administrator required." }, 403);
    if (edit !== undefined && (!route.edit || method === "GET")) return reply(c, invalid());

    const query = Object.fromEntries(url.searchParams);
    if (scoped && url.searchParams.getAll("projectId").length > 1) return reply(c, denied());
    let body: unknown;
    if (method !== "GET") {
      try {
        const bytes = await readRequestBytesBounded(raw, route.maxBytes);
        const mime = c.req.header("content-type") ?? "";
        if ((method !== "DELETE" || bytes.length) && (scoped || access || route.studioOnly) &&
            (access === "world" ? mime !== "application/json" : !/^application\/json(?:\s*;|$)/i.test(mime)))
          return c.json({ error: "JSON required." }, 415);
        if (bytes.length) body = JSON.parse(Buffer.from(bytes).toString("utf8"));
      } catch (err) {
        if (err instanceof PayloadTooLargeError) return c.json({ error: "Payload too large." }, 413);
        if (err instanceof SyntaxError) return c.json({ error: "Request body must be valid JSON." }, 400);
        throw err;
      }
    }
    const ctx = operationContext(deps, route, {
      method, path, query, body, studio, host: deps.host, getTtsSynthesizer: deps.getTtsSynthesizer,
      headers: { "if-none-match": c.req.header("If-None-Match") ?? "" },
    }, scoped);
    if ("status" in ctx) return reply(c, ctx);
    if (edit !== undefined) {
      const error = bindStudioEdit(ctx, edit);
      if (error) return reply(c, error);
    }
    // SSH gets a live movement followed by the final receipt, or an ordinary
    // JSON response if the turn completes without movement. Never run it twice.
    if (route.motion && query.stream === "1") {
      const first = new Promise<{ motion: object }>(resolve => { ctx.onMotion = motion => resolve({ motion }); });
      const done = Promise.resolve(route.handle(ctx));
      const event = await Promise.race([first, done]);
      if (!("motion" in event)) return reply(c, event);
      c.header("Content-Type", "application/x-ndjson");
      return stream(c, async out => {
        await out.writeln(JSON.stringify({ ok: true, id: ctx.params.turnId, motion: event.motion }));
        await out.writeln(JSON.stringify((await done).body));
      });
    }
    return reply(c, await route.handle(ctx));
  });
  return app;
}
