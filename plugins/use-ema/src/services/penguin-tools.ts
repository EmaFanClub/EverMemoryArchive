import type { AmspRecord } from "@prismshadow/penguin-core";
import type { ReadCalls } from "@prism-shadow/ema-actor/mcp.js";
import type { PenguinRunningTools } from "../index.js";

// Only the first root record can attest a live call. Missing arguments mean
// not yet visible; an empty string means that record cannot authorize a tool.
export function readCalls(host: PenguinRunningTools): ReadCalls {
  return session => {
    const pending = new Map(host.listToolCalls(session).map(c => [c.toolCallId, c.name]));
    if (!pending.size) return [];
    const calls: ReturnType<ReadCalls>[number][] = [];
    let compacting = false;
    for (const record of host.liveRun(session)?.records ?? []) {
      const { type, origin, payload: p } = record as AmspRecord;
      if (origin?.length || !("type" in p)) continue;
      if (type === "event_msg" && p.type === "compaction_begin") compacting = true;
      if (type === "event_msg" && p.type === "compaction_end") compacting = false;
      if (type !== "model_msg" || p.type !== "tool_call") continue;
      const name = pending.get(p.tool_call_id);
      if (name === undefined) continue;
      pending.delete(p.tool_call_id);
      calls.push({ toolCallId: p.tool_call_id, name, arguments: !compacting && p.name === name ? p.arguments ?? "" : "" });
      if (!pending.size) break;
    }
    for (const [toolCallId, name] of pending) calls.push({ toolCallId, name });
    return calls;
  };
}
