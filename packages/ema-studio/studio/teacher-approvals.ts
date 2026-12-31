import type { Pending } from "../workbenches/ema/ui/view.js";
import { studioView } from "./view.js";

export function teacherApprovals(sessionId: string, signal: AbortSignal, error: (message: string) => void,
  onPending?: (pending: boolean) => void) {
  const url = "/api/sessions/" + encodeURIComponent(sessionId) + "/approvals";
  const sending = new Set<string>();
  let reading: AbortController | undefined, waiting = false;
  let current: readonly Pending[] = [];
  signal.addEventListener("abort", () => { reading?.abort(); show([]); }, { once: true });

  function show(items: readonly Pending[]) {
    if (!signal.aborted && !!current.length !== !!items.length) onPending?.(items.length > 0);
    current = items;
    studioView.renderApprovals(items, async (id, decision) => {
      if (signal.aborted || current !== items || sending.has(id) || !items.some(p => p.tool_call.tool_call_id === id)) return;
      sending.add(id);
      try {
        // The parent session owns child approvals too. Leaving this desk only stops reads.
        const res = await fetch(url + "/" + encodeURIComponent(id), {
          method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ decision }),
        });
        if (signal.aborted) return;
        if (res.status === 404) error("这项请求已处理或已失效。");
        else if (res.status !== 204) throw Error();
        show(current.filter(p => p.tool_call.tool_call_id !== id));
      } catch {
        if (!signal.aborted) error("未能确认处理结果，请核对当前待确认的请求。");
      } finally {
        sending.delete(id);
        await refresh();
      }
    });
  }

  async function refresh(event?: "tool" | "settled") {
    if (signal.aborted || (event === "settled" && sending.size)) return;
    // A tool record can precede registration. Wait once on Penguin's queue,
    // never poll an idle session or infer an approval from a transcript.
    const wait = event === "tool";
    if (waiting && wait) return;
    reading?.abort();
    const read = reading = new AbortController();
    waiting = wait;
    try {
      const res = await fetch(wait ? url + "?wait=30" : url, {
        credentials: "same-origin", cache: "no-store", signal: read.signal,
      });
      if (!res.ok) throw Error();
      const { approvals }: { approvals: Pending[] } = await res.json();
      if (read.signal.aborted) return;
      if (!approvals.every(({ tool_call }) => typeof tool_call.tool_call_id === "string" && tool_call.tool_call_id)) throw Error();
      show(approvals);
    } catch {
      if (!read.signal.aborted) {
        show([]);
        error("暂时无法读取 Ema 的待确认请求。");
      }
    } finally {
      if (reading === read) { reading = undefined; waiting = false; }
    }
  }
  return refresh;
}
