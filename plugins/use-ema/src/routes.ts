/** Penguin authenticates the user. The selected operation supplies any stronger Studio policy. */
import { Hono, type Context } from "hono";
import { stream } from "hono/streaming";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { EmaTtsSynthesizer } from "@prism-shadow/ema-cognition/senses/index.js";
import { checkPost, postTarget } from "./routes/world-post.js";
import { DEFAULT_PENGUIN_PROJECT_ID } from "@prism-shadow/ema-penguin/paths.js";
import { EMA_ROUTER_MAX_BODY_BYTES, PayloadTooLargeError, readRequestBytesBounded } from "@prism-shadow/ema-world/router.js";
import { worldAccessRoute } from "./routes/world-access.js";
import { invalid, studioEdit } from "./routes/studio-edits.js";
import { operation, isWorld, workbenchRoutePath } from "./routes/workbench.js";
import { asRecord, resolveEmaConfig, type WorkbenchContext, type WorkbenchResponse,
  type UseEmaRuntimeOptions, type WorkbenchHost } from "./shared.js";
import { speakBubble } from "./services/speak-bubble.js";
import type { ProactiveOutboundBrakeDecision, ProactiveOutboundBrakeRequest } from "./services/companion-runtime.js";

export interface UseEmaRoutesDeps extends UseEmaRuntimeOptions {
  host?: WorkbenchHost;
  getTtsSynthesizer?: () => EmaTtsSynthesizer | null;
  checkProactiveOutboundBrake?: (req: ProactiveOutboundBrakeRequest) => ProactiveOutboundBrakeDecision;
}

// Host and HTTP callers share the delivery policy. Never re-encode a signed body.
export async function forwardWorld(raw: Request, path: string, deps: UseEmaRoutesDeps): Promise<Response> {
  if (!isWorld(path)) return Response.json({ error: "Not a World route." }, { status: 404 });
  if (!deps.worldClient) return Response.json({ error: "World offline" }, { status: 503 });
  const post = postTarget(raw.method, path);
  let bytes: Uint8Array | undefined;
  if (raw.method !== "GET" && raw.method !== "HEAD") {
    try { bytes = await readRequestBytesBounded(raw, EMA_ROUTER_MAX_BODY_BYTES); }
    catch (err) {
      if (!(err instanceof PayloadTooLargeError)) throw err;
      return Response.json({ error: "Payload too large.", ...(post && { ok: false, blocked: true }) }, { status: 413 });
    }
  }

  let input: unknown;
  if (post && bytes) {
    try { input = JSON.parse(Buffer.from(bytes).toString("utf8")); }
    catch { /* The original request still belongs to the World. */ }
  }
  const decision = post ? checkPost(post, input, deps) : undefined;
  if (decision?.status) return Response.json(decision.body, { status: decision.status });
  const url = new URL(raw.url);
  url.pathname = path;
  const response = await deps.worldClient.router.app.fetch(new Request(url, {
    method: raw.method, headers: raw.headers, signal: raw.signal, body: bytes && Buffer.from(bytes),
  }));
  if (response.ok && decision?.accepted) await decision.accepted(await response.clone().json().catch(() => null));
  return response;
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
      if (isWorld(path)) return forwardWorld(raw, path, deps);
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

    const globalCfg = resolveEmaConfig(deps);
    const ctx: WorkbenchContext = {
      method, path, query, body, studio, runtime: deps, host: deps.host, globalCfg, personasDir: globalCfg.personasDir,
      getTtsSynthesizer: deps.getTtsSynthesizer, headers: { "if-none-match": c.req.header("If-None-Match") ?? "" },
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
