import { acknowledgedMessageIds } from "@prism-shadow/ema-action";
import { asRecord } from "@prism-shadow/ema-core/config.js";
import { PayloadTooLargeError, readRequestBytesBounded } from "./router.js";
import type { Call } from "./fork-ipc.js";
import type { WorldClient, WorldProcess } from "./world-client.js";
import type { WireRequest, WireResponse, WorldCalls, WorldOwner } from "./world-ipc.js";

export type ProactiveOutboundBrake = (request: { world: string; channelId: string; messagePreview?: string }) => {
  allow: boolean;
  reason: string;
  nextAllowedAtMs?: number;
  recordDeliveryAfterSend?: (adapterMessageId: string) => void;
};

export function isWorld(path: string) { return path === "/world" || path.startsWith("/world/"); }

export async function requestWorld(world: WorldProcess<unknown>, path: string, init: RequestInit, owner?: "actor") {
  const raw = new Request("http://world" + path, init);
  const response = owner
    ? await world.ownerRequest(owner, raw)
    : await forwardWorld(raw, new URL(raw.url).pathname, world);
  const ack = await response.json() as { ok?: boolean; blocked?: boolean };
  if (!response.ok && !(ack?.ok === false && ack.blocked)) throw Error("World request failed");
  return ack;
}

// Host and HTTP callers share the delivery policy. Never re-encode a signed body.
export async function forwardWorld(raw: Request, path: string, worldClient: Pick<WorldClient, "router" | "checkProactiveOutboundBrake"> | undefined): Promise<Response> {
  if (!isWorld(path)) return jsonRes({ error: "Not a World route." }, 404);
  if (!worldClient) return jsonRes({ error: "World offline" }, 503);
  const url = new URL(raw.url);
  url.pathname = path;
  const { app } = worldClient.router;
  const post = postTarget(raw.method, path);
  // The local router or the IPC sender performs the bounded read. Only a
  // message needs inspection here, before any adapter can deliver it.
  if (!post) return app.fetch(url.href === raw.url ? raw : new Request(url, raw));
  let bytes: Buffer<ArrayBuffer>;
  try { bytes = Buffer.from(await readRequestBytesBounded(raw)); }
  catch (err) {
    if (!(err instanceof PayloadTooLargeError)) throw err;
    return jsonRes({ error: "Payload too large.", ok: false, blocked: true }, 413);
  }
  let input: unknown;
  try { input = JSON.parse(bytes.toString("utf8")); }
  catch { /* The original request still belongs to the World. */ }
  const decision = checkPost(post, input, worldClient);
  if (decision?.status) return jsonRes(decision.body, decision.status);
  const response = await app.fetch(new Request(url, {
    method: raw.method, headers: raw.headers, signal: raw.signal, body: bytes,
  }));
  if (response.ok && decision?.accepted) await decision.accepted(await response.clone().json().catch(() => null));
  return response;
}

export function postTarget(method: string, path: string) {
  return method === "POST" ? /^\/world\/([^/]+)\/actions\/message\.post$/.exec(path)?.[1] : undefined;
}

// Public HTTP, host and structured SDK requests consult the same live gate.
// The SDK already has the input and the ACK as objects; only HTTP needs bytes.
export function checkPost(target: string, value: unknown, client: Pick<WorldClient, "checkProactiveOutboundBrake">) {
  const check = client.checkProactiveOutboundBrake;
  const { proactive, channelId, message, voice, messages } = asRecord(value);
  if (!check || proactive !== true) return;
  if (typeof channelId !== "string" || !channelId.trim())
    return { status: 400, body: { ok: false, blocked: true, error: "channelId required" } };
  try {
    const world = decodeURIComponent(target);
    const brake = check({
      world, channelId, messagePreview: typeof message === "string" ? message : typeof voice === "string" ? voice : "",
    });
    if (!brake.allow) return { status: 429, body: {
      ok: false, blocked: true, error: brake.reason, nextAllowedAtMs: brake.nextAllowedAtMs,
    } };
    const record = brake.recordDeliveryAfterSend;
    if (!record) return;
    const requested = Array.isArray(messages) ? Math.max(1, messages.filter(m => String(m ?? "").trim()).length) : 1;
    return { async accepted(receipt: unknown) {
      try {
        const [id] = acknowledgedMessageIds(receipt, world, channelId, requested);
        if (id) await record(id);
      } catch { console.warn("[use-ema] World delivery acknowledged, but accounting failed."); }
    } };
  } catch { return { status: 503, body: { ok: false, blocked: true, error: "delivery_check_failed" } }; }
}

/** Preserve binary bodies, HTTP status, cancellation and backpressure (including SSE). */
export function worldFetch(call: Call<WorldCalls>) {
  let nextId = 0;
  return async (req: Request, owner?: WorldOwner) => {
    const id = ++nextId;
    const body = req.method === "GET" || req.method === "HEAD" ? undefined : await readRequestBytesBounded(req);
    const { signal } = req;
    signal.throwIfAborted();
    // Request abort and downstream cancellation can race for the same reader.
    let cancelled: Promise<void> | undefined;
    const cancel = () => cancelled ??= call("cancel", id).catch(() => {});
    const release = () => signal.removeEventListener("abort", cancel);
    signal.addEventListener("abort", cancel, { once: true });
    try {
      const response = await call("request", {
        id, method: req.method, url: req.url, headers: [...req.headers], body, owner,
      });
      signal.throwIfAborted();
      if (!response.stream) {
        release();
        return new Response(null, response);
      }
      return new Response(new ReadableStream<Uint8Array>({
        async pull(controller) {
          try {
            const chunk = await call("pull", id);
            if (chunk) controller.enqueue(chunk);
            else { release(); controller.close(); }
          } catch (error) { release(); controller.error(error); }
        },
        cancel() { release(); return cancel(); },
      }), response);
    } catch (error) {
      release();
      void cancel();
      throw error;
    }
  };
}

export function worldRequests(fetch: (req: Request, owner?: WorldOwner) => Response | Promise<Response>) {
  type Pending = { abort: AbortController; reader?: ReadableStreamDefaultReader<Uint8Array> };
  const pending = new Map<number, Pending>();
  async function cancel(id: number) {
    const row = pending.get(id);
    pending.delete(id);
    row?.abort.abort();
    await row?.reader?.cancel().catch(() => {});
  }
  return {
    async request({ id, url, method, headers, body, owner }: WireRequest): Promise<WireResponse> {
      const row: Pending = { abort: new AbortController() };
      pending.set(id, row);
      try {
        const req = new Request(url, {
          method, headers, body: body && Buffer.from(body), signal: row.abort.signal,
        });
        const res = await fetch(req, owner);
        if (req.signal.aborted) {
          await res.body?.cancel();
          req.signal.throwIfAborted();
        }
        row.reader = res.body?.getReader();
        return { status: res.status, statusText: res.statusText, headers: [...res.headers], stream: !!row.reader };
      } finally { if (!row.reader) pending.delete(id); }
    },
    async pull(id: number) {
      const reader = pending.get(id)?.reader;
      if (!reader) return;
      try {
        const { done, value } = await reader.read();
        if (done) pending.delete(id);
        return value;
      } catch (error) { pending.delete(id); throw error; }
    },
    cancel,
    dispose() { for (const id of pending.keys()) void cancel(id); },
  };
}

export function jsonRes(body: unknown, status = 200, noStore = false): Response {
  return Response.json(body, { status, headers: noStore ? { "cache-control": "no-store" } : undefined });
}
