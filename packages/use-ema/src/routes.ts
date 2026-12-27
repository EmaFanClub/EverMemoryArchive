/**
 * Hono HTTP router mounting the EMA Companion Studio API under
 * `/api/plugins/@penguinharness/use-ema`.
 */

import { Hono } from "hono";
import { stream } from "hono/streaming";
import { voiceSetup } from "./services/voice-setup.js";
import { worldAccessRoute } from "./routes/world-access.js";
import { createVrcDesktop } from "./services/vrc-desktop.js";
import { resolveEmaConfig } from "./shared.js";
import { speakBubble } from "./services/speak-bubble.js";
import type { RoomMotion } from "./services/room-turn.js";
import type { EmaTtsSynthesizer } from "@prism-shadow/EverMemoryArchive";
import {
  acknowledgedMessageIds,
  EMA_ROUTER_MAX_BODY_BYTES,
  PayloadTooLargeError,
  readRequestBytesBounded,
} from "@prism-shadow/EverMemoryArchive";
import {
  handleWorkbenchRequest,
  workbenchRoutePath,
  type UseEmaRuntimeOptions,
  type WorkbenchHost,
} from "./module.js";

import type {
  ProactiveOutboundBrakeDecision,
  ProactiveOutboundBrakeRequest,
} from "./services/companion-runtime.js";

export interface UseEmaRoutesDeps extends UseEmaRuntimeOptions {
  host?: WorkbenchHost;
  getTtsSynthesizer?: () => EmaTtsSynthesizer | null;
  checkProactiveOutboundBrake?: (
    req: ProactiveOutboundBrakeRequest,
  ) => ProactiveOutboundBrakeDecision;
}

export function createUseEmaRoutes(deps: UseEmaRoutesDeps = {}): Hono {
  const app = new Hono();
  const vrcDesktop = createVrcDesktop();

  app.all("*", async (c) => {
    const reqUrl = new URL(c.req.url);
    const prefix = "/api/plugins/@penguinharness/use-ema";
    const subPath = c.req.path.startsWith(prefix)
      ? c.req.path.slice(prefix.length) || "/"
      : c.req.path || "/";
    const route = workbenchRoutePath(subPath);
    const settings = route === "/settings/voice";
    if (settings || (route === "/budget" && ["POST", "PUT"].includes(c.req.method))) {
      // Provided by Penguin's HttpModule auth, not a client flag or a local API token.
      const { user, sessionVia } = c.var as { user?: { isAdmin?: boolean }; sessionVia?: string };
      if (user?.isAdmin !== true || (sessionVia !== "desktop" && sessionVia !== "password"))
        return c.json({ error: "Administrator required." }, 403);
      if (c.req.method !== "GET" && !/^application\/json(?:\s*;|$)/i.test(c.req.header("content-type") ?? ""))
        return c.json({ error: "JSON required." }, 415);
    }
    if (subPath === "/access/worlds") return worldAccessRoute(c.req.raw, deps.worldClient?.access);
    if (subPath === "/desktop/vrc") return vrcDesktop(c.req.raw);

    // Keep the original signed bytes and headers. Run delivery policy on the host before IPC.
    if (deps.worldClient && (subPath === "/world" || subPath.startsWith("/world/"))) {
      const targetUrl = new URL(`${subPath}${reqUrl.search}`, reqUrl.origin);
      const rawReq = c.req.raw;
      const msgPostMatch =
        rawReq.method === "POST"
          ? subPath.match(/^\/world\/([^/]+)\/actions\/message\.post$/)
          : null;
      const hasBody = rawReq.method !== "GET" && rawReq.method !== "HEAD";
      let bodyBytes: Uint8Array | undefined;
      if (hasBody) {
        try {
          bodyBytes = await readRequestBytesBounded(rawReq, EMA_ROUTER_MAX_BODY_BYTES);
        } catch (err) {
          if (err instanceof PayloadTooLargeError) {
            return c.json({ error: "Payload too large.", ...(msgPostMatch && { ok: false, blocked: true }) }, 413);
          }
          throw err;
        }
      }
      let channel: string | undefined;
      let proactiveBrake: ProactiveOutboundBrakeDecision | null = null;
      if (msgPostMatch && bodyBytes && deps.checkProactiveOutboundBrake) {
        try {
          const parsed = JSON.parse(Buffer.from(bodyBytes).toString("utf8")) as Record<
            string,
            unknown
          >;
          if (parsed && parsed.proactive === true && typeof parsed.channelId === "string") {
            channel = parsed.channelId;
            const worldId = decodeURIComponent(msgPostMatch[1]);
            const msgPreview =
              typeof parsed.message === "string"
                ? parsed.message
                : typeof parsed.voice === "string"
                  ? parsed.voice
                  : "";
            proactiveBrake = deps.checkProactiveOutboundBrake({
              world: worldId,
              channelId: parsed.channelId,
              messagePreview: msgPreview,
            });
            if (!proactiveBrake.allow) {
              return c.json(
                {
                  ok: false,
                  blocked: true,
                  error: proactiveBrake.reason,
                  ...(proactiveBrake.nextAllowedAtMs !== undefined
                    ? { nextAllowedAtMs: proactiveBrake.nextAllowedAtMs }
                    : {}),
                },
                429,
              );
            }
          }
        } catch {
          if (channel) return c.json({ok:false, blocked:true, error:"delivery_check_failed"}, 503);
        }
      }
      const forwarded = new Request(targetUrl.toString(), {
        method: rawReq.method,
        headers: rawReq.headers,
        signal: rawReq.signal,
        body: bodyBytes ? Buffer.from(bodyBytes) : undefined,
      });
      const response = await deps.worldClient.router.app.fetch(forwarded);
      if (response.ok && msgPostMatch && proactiveBrake?.recordDeliveryAfterSend) {
        const receipt = await response.clone().json().catch(() => null);
        const [id] = acknowledgedMessageIds(receipt, decodeURIComponent(msgPostMatch[1]), channel);
        if (id) proactiveBrake.recordDeliveryAfterSend(id);
      }
      return response;
    }

    const query: Record<string, string> = {};
    for (const [k, v] of reqUrl.searchParams.entries()) {
      query[k] = v;
    }

    let body: unknown = undefined;
    if (c.req.method !== "GET" && c.req.method !== "HEAD") {
      let bodyBytes: Uint8Array;
      try {
        bodyBytes = await readRequestBytesBounded(c.req.raw, settings ? 4096 : EMA_ROUTER_MAX_BODY_BYTES);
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

    if (settings) return voiceSetup(resolveEmaConfig(deps).configPath, c.req.method, body);

    if(subPath==="/persona/origin-taste"&&c.req.method==="POST"&&
      !/^application\/json(?:\s*;|$)/i.test(c.req.header("content-type")??""))
      return c.json({error:"JSON required."},415);

    if (subPath === "/persona/voice") {
      if (c.req.method !== "POST") return c.json({ error: "POST required." }, 405);
      if (!/^application\/json(?:\s*;|$)/i.test(c.req.header("content-type") ?? ""))
        return c.json({ error: "JSON required." }, 415);
      return speakBubble(body, resolveEmaConfig(deps), deps.getTtsSynthesizer);
    }

    // A local fork supplies its live sink in Hono's per-request bindings.
    // SSH carries the same event and final receipt on its one authenticated POST.
    const invoke = (onMotion?: (m: RoomMotion) => void) => handleWorkbenchRequest(
      {method:c.req.method, path:subPath, query, body, onMotion}, deps.host, deps);
    const local: {onMotion?: (m: RoomMotion) => void} = c.env ?? {};
    let res;
    if (route === "/persona/chat/receipt" && c.req.method === "POST" && query.stream === "1" &&
        body && typeof body === "object" && "turnId" in body && "op" in body && body.op === "send") {
      const id = body.turnId;
      let publish!: (motion: RoomMotion) => void;
      const first = new Promise<{motion: RoomMotion}>(resolve => { publish = motion => resolve({motion}); });
      const done = invoke(publish);
      const event = await Promise.race([first, done]);
      if ("motion" in event) {
        c.header("Content-Type","application/x-ndjson");
        return stream(c, async out => {
          await out.writeln(JSON.stringify({ok:true,id,motion:event.motion}));
          await out.writeln(JSON.stringify((await done).body));
        });
      }
      res = event; // No movement: preserve the ordinary JSON and status.
    } else res = await invoke(local.onMotion);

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
