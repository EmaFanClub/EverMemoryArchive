import { readRequestBytesBounded } from "@prism-shadow/ema-world/router.js";
import type { Call } from "@prism-shadow/ema-world/fork-ipc.js";
import type { WireRequest, WireResponse, WorldCalls, WorldOwner } from "./world-ipc.js";

/** Preserve binary bodies, HTTP status, cancellation and backpressure (including SSE). */
export function worldFetch(call: Call<WorldCalls>) {
  let nextId = 0;
  return async (req: Request, owner?: WorldOwner) => {
    const id = ++nextId;
    const body = req.body ? await readRequestBytesBounded(req) : undefined;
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
