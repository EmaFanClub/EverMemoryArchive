/** Penguin authenticates the user. The selected operation supplies any stronger Studio policy. */
import { Hono, type Context } from "hono";
import { stream } from "hono/streaming";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { EmaTtsSynthesizer } from "@prism-shadow/ema-cognition/senses/index.js";
import { forwardWorld, isWorld } from "@prism-shadow/ema-world/world-http.js";
import { DEFAULT_PENGUIN_PROJECT_ID } from "@prism-shadow/ema-penguin/paths.js";
import { EMA_ROUTER_MAX_BODY_BYTES, PayloadTooLargeError, readRequestBytesBounded } from "@prism-shadow/ema-world/router.js";
import { invalid, studioEdit } from "@prism-shadow/ema-workbench/edits.js";
import { operation, type WorkbenchOperation, type WorkbenchResponse,
  type UseEmaRuntimeOptions, type WorkbenchHost } from "@prism-shadow/ema-workbench/workbench.js";
import { asRecord } from "@prism-shadow/ema-core/config.js";
import { resolveEmaConfig } from "@prism-shadow/ema-penguin/project.js";
import { speakBubble } from "@prism-shadow/ema-workbench/speak-bubble.js";
import { service, workbenchRoutePath } from "./service.js";

export interface UseEmaRoutesDeps extends UseEmaRuntimeOptions {
  host?: WorkbenchHost;
  getTtsSynthesizer?: () => EmaTtsSynthesizer | null;
}

// Mounted ONLY on the user-authenticated Studio router. Not registered on
// EmaRouter, /world/*, actor tools, chat, or the workbench agent bridge.
async function worldAccessRoute(req: Request, service?: NonNullable<UseEmaRuntimeOptions["worldClient"]>["access"]): Promise<Response> {
  const reply = (status: number, data: unknown) =>
    Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
  const site = req.headers.get("sec-fetch-site");
  if (
    (site && site !== "same-origin" && site !== "none") ||
    req.headers.get("x-ema-workbench") !== "world-access"
  )
    return reply(403, { error: "请从 EMA 工坊管理权限。" });
  const unavailable = () => reply(503, { error: "世界权限服务未就绪。" });
  if (!service) return unavailable();
  if (req.method === "GET") {
    try { return reply(200, { requests: await service.list() }); }
    catch { return unavailable(); }
  }
  if (req.method !== "POST") return reply(405, { error: "仅支持读取和审批。" });
  if (req.headers.get("content-type") !== "application/json")
    return reply(415, { error: "请使用 JSON。" });
  try {
    const body = JSON.parse(new TextDecoder().decode(await readRequestBytesBounded(req, 2048)));
    if (typeof body.id !== "string" || Object.keys(body).some(k => !["id", "action", "duration"].includes(k)))
      throw Error();
    await service.decide(body.id, body.action, body.duration);
  } catch {
    return reply(409, { error: "申请已变化、来源未配置或此项不支持该期限。请刷新后重试。" });
  }
  // The decision is committed. Studio refreshes the list independently.
  return reply(200, {});
}

function reply(c: Context, result: WorkbenchResponse) {
  for (const [name, value] of Object.entries(result.headers ?? {})) c.header(name, value);
  if (result.status === 304) return c.body(null, 304);
  return c.json(result.body ?? {}, (result.status ?? 200) as ContentfulStatusCode);
}

export function createUseEmaRoutes(deps: UseEmaRoutesDeps = {}): Hono {
  const app = new Hono();
  app.all("*", async c => {
    const path = workbenchRoutePath(c.req.path);
    const { method, raw } = c.req;
    const edit = c.req.header("X-Ema-Edit");
    if (edit === undefined) {
      if (isWorld(path)) return forwardWorld(raw, path, deps.worldClient);
      if (path === "/access/worlds") return worldAccessRoute(raw, deps.worldClient?.access);
    }

    const route = operation(method, path);
    // Never trust a browser field, the model or a local API token for this identity.
    const { user, sessionVia } = c.var as { user?: { isAdmin?: boolean; userId?: string }; sessionVia?: string };
    const admin = user?.isAdmin === true && (sessionVia === "desktop" || sessionVia === "password");
    const studio = admin && user.userId?.trim() ? { userId: user.userId, projectId: DEFAULT_PENGUIN_PROJECT_ID } : undefined;
    const scoped = edit !== undefined || route?.access === "scope" || route?.access === "project";
    if ((scoped && !studio) || (route?.access === "admin" && !admin))
      return c.json({ error: "Administrator required." }, 403);
    const bubble = path === "/persona/voice";
    if (method !== "GET" && (scoped || route?.access || ((route?.json || bubble) && method === "POST")) &&
        !/^application\/json(?:\s*;|$)/i.test(c.req.header("content-type") ?? ""))
      return c.json({ error: "JSON required." }, 415);
    if (edit !== undefined && (!route?.edit || (method !== "POST" && method !== "PUT"))) return reply(c, invalid());
    if (bubble && method !== "POST") return c.json({ error: "POST required." }, 405);

    const query = Object.fromEntries(new URL(raw.url).searchParams);
    let body: unknown;
    if (method !== "GET" && method !== "HEAD") {
      try {
        const bytes = await readRequestBytesBounded(raw, route?.maxBytes ?? EMA_ROUTER_MAX_BODY_BYTES);
        const text = Buffer.from(bytes).toString("utf8");
        if (text.trim()) body = JSON.parse(text);
      } catch (err) {
        if (err instanceof PayloadTooLargeError) return c.json({ error: "Payload too large." }, 413);
        if (err instanceof SyntaxError) return c.json({ error: "Request body must be valid JSON." }, 400);
        throw err;
      }
    }
    if (route?.access === "project" && [query.projectId, asRecord(body).projectId]
      .some(id => id !== undefined && id !== studio!.projectId))
      return c.json({ error: "Wrong project." }, 403);
    if (bubble) return speakBubble(body, resolveEmaConfig(deps), deps.getTtsSynthesizer);
    if (!route) return c.json({ error: `Route not found: ${method} ${path}` }, 404);

    const { dataRoot, actors, builtinPersonas, worldPlugins, worldClient, host, getTtsSynthesizer } = deps;
    const ctx: Parameters<WorkbenchOperation["handle"]>[0] = {
      service, method, path, query, body, studio, host, dataRoot, actors, builtinPersonas, worldPlugins, worldClient,
      globalCfg: resolveEmaConfig(deps), worldApiPrefix: service.mount + "/world",
      getTtsSynthesizer, headers: { "if-none-match": c.req.header("If-None-Match") ?? "" },
    };
    if (edit !== undefined) return reply(c, await studioEdit(ctx, edit, route.handle));

    // SSH gets a live movement followed by the final receipt, or an ordinary
    // JSON response if the turn completes without movement. Never run it twice.
    if (route.motion && query.stream === "1") {
      const first = new Promise<{ motion: object }>(resolve => { ctx.onMotion = motion => resolve({ motion }); });
      const done = Promise.resolve(route.handle(ctx));
      const event = await Promise.race([first, done]);
      if (!("motion" in event)) return reply(c, event);
      c.header("Content-Type", "application/x-ndjson");
      return stream(c, async out => {
        await out.writeln(JSON.stringify({ ok: true, id: asRecord(body).turnId, motion: event.motion }));
        await out.writeln(JSON.stringify((await done).body));
      });
    }
    return reply(c, await route.handle(ctx));
  });
  return app;
}
