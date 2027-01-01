import { acknowledgedMessageIds } from "@prism-shadow/ema-action";
import { EMA_ROUTER_MAX_BODY_BYTES, PayloadTooLargeError, readRequestBytesBounded } from "@prism-shadow/ema-world/router.js";
import { asRecord } from "../shared.js";
import type { WorldClient, WorldProcess } from "./world-client.js";

export function isWorld(path: string) { return path === "/world" || path.startsWith("/world/"); }

export async function requestWorld(world: WorldProcess, path: string, init: RequestInit, owner?: "actor") {
  const raw = new Request("http://world" + path, init);
  const response = owner
    ? await world.ownerRequest(owner, raw)
    : await forwardWorld(raw, new URL(raw.url).pathname, world);
  const ack = await response.json() as { ok?: boolean; blocked?: boolean };
  if (!response.ok && !(ack?.ok === false && ack.blocked)) throw Error("World request failed");
  return ack;
}

// Host and HTTP callers share the delivery policy. Never re-encode a signed body.
export async function forwardWorld(raw: Request, path: string, worldClient: WorldClient | undefined): Promise<Response> {
  if (!isWorld(path)) return Response.json({ error: "Not a World route." }, { status: 404 });
  if (!worldClient) return Response.json({ error: "World offline" }, { status: 503 });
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
  const decision = post ? checkPost(post, input, worldClient) : undefined;
  if (decision?.status) return Response.json(decision.body, { status: decision.status });
  const url = new URL(raw.url);
  url.pathname = path;
  const response = await worldClient.router.app.fetch(new Request(url, {
    method: raw.method, headers: raw.headers, signal: raw.signal, body: bytes && Buffer.from(bytes),
  }));
  if (response.ok && decision?.accepted) await decision.accepted(await response.clone().json().catch(() => null));
  return response;
}

export function postTarget(method: string, path: string) {
  return method === "POST" ? /^\/world\/([^/]+)\/actions\/message\.post$/.exec(path)?.[1] : undefined;
}

// Public HTTP, host and structured SDK requests consult the same live gate.
// The SDK already has the input and the ACK as objects; only HTTP needs bytes.
export function checkPost(target: string, value: unknown, client: WorldClient) {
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
