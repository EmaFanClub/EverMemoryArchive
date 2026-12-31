import type { AmspRecord, ErrorCode } from "@prismshadow/penguin-core";
import type { TeacherRow } from "../workbenches/ema/ui/view.js";

// Penguin's buildSkillsMessage(["ema-teacher"], text) prefix; the page SDK lacks /markers.
export const TEACHER_SKILL_PREFIX = "[use_skills]\nskills: ema-teacher\n[/use_skills]\n\n";
export const TEACHER_BRIEF_PREFIX = "[Ema 工坊已完成的修改，仅作参考，无需重复执行]\n";

export type TeacherRecord = AmspRecord;
export type { TeacherRow };

// Provider messages and legacy abort reasons can contain private data. Only localize stable codes.
function problem(code: ErrorCode | undefined, interrupted: boolean) {
  switch (code) {
    case "auth": return "模型服务认证失败。请检查登录状态和授权设置后重试。";
    case "denied": return "当前模型不可用。请检查模型名称和账号权限后重试。";
    case "unsupported": return "当前模型不支持这项设置。请调整模型设置后重试。";
    case "rejected": return "模型服务拒绝了这次请求。请检查消息内容和模型设置后重试。";
    case "image_rejected": return "模型未接受图片。请改用文字重试。";
    case "invalid_input": return "无法提交这条消息。请检查消息内容后重试。";
    case "rate_limited": return "模型服务限流或额度不足。请检查额度，稍后重试。";
    case "timeout": return "模型响应超时。请稍后重试。";
    case "network": return "模型服务连接异常。请检查连接后重试。";
    case "malformed": return "无法读取模型回复。请稍后重试。";
    case "output_truncated": return "模型回复超出长度限制。请分步提问。";
    case "max_turns": return "已达到本轮处理上限。请分步提问。";
    default: return interrupted ? "本轮已中断。请检查模型服务的登录状态和设置后重试。" : "本轮未完成。请稍后重试。";
  }
}

// SessionReader orders history and live records. A reset starts a fresh projection.
export function teacherTranscript() {
  const rows: TeacherRow[] = [];
  const completed = new Set<string>();
  const calls = new Map<string, TeacherRow>();
  let running = false, compacting = false, stopping = false;
  let draft: TeacherRow | undefined, answer: TeacherRow | undefined;
  let start = 0, request = -1, failure = "", turn = "";
  let input: string | undefined, brief: string | undefined, adjacent = false, requestCompleted = false;
  let toolsCompleted: boolean | undefined;

  function add(kind: TeacherRow["kind"], text: string): TeacherRow {
    const row = { kind, text };
    rows.push(row);
    return row;
  }

  function clearDraft() {
    if (draft && rows.at(-1) === draft) rows.pop();
    draft = undefined;
  }

  function finish(status: string) {
    clearDraft();
    let done;
    if (!status && turn && request < 0 && !compacting && !calls.size) {
      // A confirmed tool-only task can consume the brief, but only a final reply can propose an edit.
      if (answer) {
        answer.final = true;
        answer.turn = turn;
        completed.add(turn);
      }
      if (answer || (brief && requestCompleted && toolsCompleted))
        done = { turn, input, brief: requestCompleted ? brief : undefined };
    }
    answer = undefined;
    for (const row of calls.values()) row.tool = "结果未确认";
    calls.clear();
    if (status) add("status", status);
    else if (!rows.slice(start).some(r => r.kind !== "user" && r.text.trim())) add("status", "本轮没有回复");
    running = false;
    return done;
  }

  function accept({ origin, type, timestamp, payload: p }: TeacherRecord) {
    if (origin?.length || type === "session_meta" || !("type" in p)) return;
    if (p.type === "task_begin") {
      if (running) finish("上一轮未结束");
      running = true;
      start = rows.length;
      turn = timestamp;
      input = brief = undefined;
      adjacent = requestCompleted = false;
      toolsCompleted = undefined;
      compacting = stopping = false;
      request = -1;
      failure = "";
      return;
    }
    if (!running) return;
    const second = adjacent;
    adjacent = false;
    // Penguin also emits user_abort when the model stream itself ended as aborted.
    if (p.type === "abort") return finish(stopping ? "本轮已停止。" : failure || problem(p.error_code, true));
    if (p.type === "task_end") return finish(failure);
    if (p.type === "compaction_begin") compacting = true;
    if (p.type === "compaction_end") {
      compacting = false;
      if (p.status !== "completed") failure = problem(p.error_code, p.status === "aborted");
    }
    if (compacting) return;

    if (p.type === "request_begin") {
      request = rows.length;
      requestCompleted = false;
      answer = undefined;
      failure = "";
    } else if (p.type === "request_end") {
      requestCompleted = request >= 0 && p.status === "completed";
      // A rejected attempt, including its streamed text, is not the answer.
      if (p.status !== "completed") {
        if (request >= 0) {
          for (const [id, row] of calls) if (rows.includes(row, request)) calls.delete(id);
          rows.length = request;
        }
        answer = undefined;
        failure = problem(p.error_code, p.status === "aborted");
      }
      request = -1;
      clearDraft();
    } else if (p.type === "text" && p.role === "user") {
      if (p.sender !== undefined && p.sender !== "user") return;
      // Only the separate block right after the skill input is metadata. Never split user text.
      if (second && p.text.startsWith(TEACHER_BRIEF_PREFIX)) {
        brief = p.text;
        return;
      }
      const skill = p.text.startsWith(TEACHER_SKILL_PREFIX);
      const text = skill ? p.text.slice(TEACHER_SKILL_PREFIX.length) : p.text;
      if (rows.length === start) {
        input = text;
        adjacent = skill;
      }
      add("user", text);
    } else if (p.type === "partial_text" && p.role === "assistant") {
      if (p.event_type === "stop" || !p.text) return;
      draft ??= add("assistant", "");
      draft.text = p.event_type === "start" ? p.text : draft.text + p.text;
    } else if (p.type === "text" && p.role === "assistant") {
      answer = draft ?? add("assistant", p.text);
      answer.text = p.text;
      draft = undefined;
    } else if (p.type === "tool_call") {
      answer = undefined;
      const row = add("tool", p.name);
      row.tool = "等待执行";
      calls.set(p.tool_call_id, row);
    } else if (p.type === "partial_tool_call_output" || p.type === "tool_call_output") {
      const call = calls.get(p.tool_call_id);
      if (!call) return;
      if (p.type === "partial_tool_call_output") call.tool = "执行中";
      else {
        toolsCompleted = toolsCompleted !== false && p.status === "completed";
        // Legacy tool results predate status. An unfamiliar status is not a success.
        call.tool = p.status === "fatal" ? "失败" : p.status === "aborted" ? "已中断" :
          p.status === "completed" || p.status === undefined ? "已完成" : "结果未确认";
        calls.delete(p.tool_call_id);
      }
    }
  }

  return {
    rows, accept, hasTurn: (id: string) => completed.has(id),
    get running() { return running; },
    get waiting() { return running && !draft && !answer && !calls.size && !failure; },
    stopRequested() { if (running) stopping = true; },
  };
}
