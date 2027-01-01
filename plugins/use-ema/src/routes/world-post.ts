import { acknowledgedMessageIds } from "@prism-shadow/ema-action";
import type { CompanionRuntime } from "../services/companion-runtime.js";
import { asRecord, type UseEmaRuntimeOptions } from "../shared.js";

export function postTarget(method: string, path: string) {
  return method === "POST" ? /^\/world\/([^/]+)\/actions\/message\.post$/.exec(path)?.[1] : undefined;
}

// Public HTTP, host and structured SDK requests consult the same live gate.
// The SDK already has the input and the ACK as objects; only HTTP needs bytes.
export function checkPost(target: string, value: unknown, runtime: UseEmaRuntimeOptions & {
  checkProactiveOutboundBrake?: CompanionRuntime["checkProactiveOutboundBrake"];
}) {
  const check = runtime.worldClient?.checkProactiveOutboundBrake ?? runtime.checkProactiveOutboundBrake;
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
