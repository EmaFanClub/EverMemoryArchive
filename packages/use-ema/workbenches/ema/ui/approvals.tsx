import { Button, Card, InlineCode, type ApprovalChoice, type ApprovalLabels } from "@prismshadow/penguin-ui";
import { useState } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { followsTeacher } from "./thread.js";
import type { Pending } from "./view.js";

type Decide = (id: string, decision: ApprovalChoice) => Promise<void>;
const labels: ApprovalLabels = { allow: "允许这一次", deny: "拒绝" };
let root: Root | undefined;

function Approval({ item, decide }: { item: Pending; decide: Decide }) {
  const { tool_call: call, origin } = item;
  const [reviewed, review] = useState<Pending>();
  const [busy, setBusy] = useState(false);
  const open = reviewed === item;
  const raw = typeof call.arguments === "string" && call.arguments.trim();
  const canAllow = open && !!raw && !!call.name?.trim();

  async function send(decision: ApprovalChoice) {
    if (busy || (decision === "allow" && !canAllow)) return;
    setBusy(true);
    try { await decide(call.tool_call_id, decision); }
    finally { setBusy(false); }
  }

  // Penguin's paired ApprovalButtons cannot disable approval independently of refusal.
  return <Card className="teacher-approval flex min-w-0 flex-col gap-3">
    <strong>Ema{origin?.length ? " 的子任务 " + origin.join(" › ") : ""} 请求调用 <InlineCode>{call.name || "未知工具"}</InlineCode></strong>
    <details className="min-w-0" open={open} onToggle={e => review(e.currentTarget.open ? item : undefined)}>
      <summary className="cursor-pointer text-sm text-fg-muted">核对用途和参数（可能包含敏感内容）</summary>
      {open && <pre className="mt-2 rounded-md bg-surface-muted p-3 text-sm leading-relaxed whitespace-pre-wrap wrap-anywhere">
        {raw || "未提供可核对的参数"}
      </pre>}
    </details>
    <div className="flex flex-wrap gap-2">
      <Button type="button" size="sm" variant="primary" disabled={busy || !canAllow} onClick={() => void send("allow")}>{labels.allow}</Button>
      <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={() => void send("deny")}>{labels.deny}</Button>
    </div>
  </Card>;
}

export function renderApprovals(approvals: readonly Pending[], decide: Decide): void {
  const pane = document.getElementById("step-teacher")!;
  const follow = followsTeacher(pane);
  const target = root ??= createRoot(document.getElementById("teacher-approvals")!);
  flushSync(() => target.render(approvals.map(item =>
    <Approval key={item.tool_call.tool_call_id} item={item} decide={decide} />)));
  if (follow && approvals.length) pane.scrollTop = pane.scrollHeight;
}
