import type { AmspRecord } from "@prismshadow/penguin-core";
import type { TeacherRow } from "../workbenches/ema/ui/view.js";

// Penguin's buildSkillsMessage(["ema-teacher"], text) prefix; the page SDK lacks /markers.
export const TEACHER_SKILL_PREFIX = "[use_skills]\nskills: ema-teacher\n[/use_skills]\n\n";
export const TEACHER_BRIEF_PREFIX = "[Ema 工坊已完成的修改，仅作参考，无需重复执行]\n";

export type TeacherRecord = AmspRecord;
export type { TeacherRow };

// SessionReader orders history and live records. A reset starts a fresh projection.
export function teacherTranscript() {
  const rows: TeacherRow[] = [];
  const completed = new Set<string>();
  const calls = new Map<string, { name: string; row: TeacherRow }>();
  let running = false, compacting = false;
  let draft: TeacherRow | undefined, answer: TeacherRow | undefined;
  let start = 0, request = -1, failure = "", turn = "";
  let input: string | undefined, brief: string | undefined, adjacent = false, answered = false;

  function add(kind: TeacherRow["kind"], text: string) {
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
    // A streamed fragment or a superseded tool turn is never an actionable reply.
    if (!status && answer && request < 0 && !compacting && !calls.size) {
      answer.final = true;
      if (turn) {
        answer.turn = turn;
        completed.add(turn);
        done = { turn, input, brief: answered ? brief : undefined };
      }
    }
    answer = undefined;
    for (const { name, row } of calls.values()) row.text = name + " · 结果未确认";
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
      adjacent = answered = false;
      compacting = false;
      request = -1;
      failure = "";
      return;
    }
    if (!running) return;
    const second = adjacent;
    adjacent = false;
    if (p.type === "abort") return finish("本轮已中断");
    if (p.type === "task_end") return finish(failure);
    if (p.type === "compaction_begin") compacting = true;
    if (p.type === "compaction_end") {
      compacting = false;
      if (p.status !== "completed") failure = "本轮未完成";
    }
    if (compacting) return;

    if (p.type === "request_begin") {
      request = rows.length;
      answered = false;
      answer = undefined;
      failure = "";
    } else if (p.type === "request_end") {
      answered = request >= 0 && p.status === "completed" && !!answer;
      // A rejected attempt, including its streamed text, is not the answer.
      if (p.status !== "completed") {
        if (request >= 0) rows.length = request;
        failure = p.status === "aborted" ? "本轮已中断" : "本轮未完成";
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
      const row = add("tool", p.name + " · 等待执行");
      calls.set(p.tool_call_id, { name: p.name, row });
    } else if (p.type === "partial_tool_call_output" || p.type === "tool_call_output") {
      const call = calls.get(p.tool_call_id);
      if (!call) return;
      if (p.type === "partial_tool_call_output") call.row.text = call.name + " · 执行中";
      else {
        // Legacy tool results predate status. An unfamiliar status is not a success.
        const status = p.status === "fatal" ? "失败" : p.status === "aborted" ? "已中断" :
          p.status === "completed" || p.status === undefined ? "已完成" : "结果未确认";
        call.row.text = call.name + " · " + status;
        calls.delete(p.tool_call_id);
      }
    }
  }

  return { rows, get running() { return running; }, accept, hasTurn: (id: string) => completed.has(id) };
}
