import { expect, it } from "vitest";
import {
  abortEvent, assistantText, compactionBegin, compactionEnd, imageUrlMessage, partialText,
  partialToolCallOutput, requestBegin, requestEnd, taskBegin, taskEnd, thinkingMessage,
  toolCall, toolCallOutput, userText, withOrigin,
} from "@prismshadow/penguin-core";
import { TEACHER_BRIEF_PREFIX, TEACHER_SKILL_PREFIX, teacherTranscript } from "../studio/teacher-transcript.js";

it("keeps literal user text, projecting only the adjacent Studio brief out of the visible history", () => {
  const view = teacherTranscript();
  const begin = taskBegin(), brief = TEACHER_BRIEF_PREFIX + "截至第 9 项：2 项已完成。";
  const input = brief + "\n\n这是我粘贴的原文。";
  [begin, userText(TEACHER_SKILL_PREFIX + input), userText(brief), requestBegin(),
    assistantText("收到。"), requestEnd("completed")].forEach(view.accept);
  expect(view.accept(withOrigin(taskEnd(), "child"))).toBeUndefined();
  expect(view.accept(taskEnd())).toEqual({ turn: begin.timestamp, input, brief });
  [taskBegin(), userText(brief), userText(brief), taskEnd()].forEach(view.accept);
  expect(view.rows.filter(r => r.kind === "user").map(r => r.text)).toEqual([input, brief, brief]);
});

it("acknowledges a brief on confirmed tool-only completion without authorizing a Studio proposal", () => {
  const input = "检查一下", brief = TEACHER_BRIEF_PREFIX + "资料";
  for (const status of ["completed", "fatal", "aborted", undefined] as const) {
    const view = teacherTranscript(), begin = taskBegin();
    [begin, userText(TEACHER_SKILL_PREFIX + input), userText(brief), requestBegin(),
      toolCall({ name: "check", arguments: "{}", toolCallId: "a" }),
      toolCall({ name: "list", arguments: "{}", toolCallId: "b" }), requestEnd("completed")].forEach(view.accept);
    if (status) view.accept(toolCallOutput({ toolCallId: "a", status, output: "" }));
    view.accept(toolCallOutput({ toolCallId: "b", status: "completed", output: "[创建伙伴](#studio/create)" }));
    const done = view.accept(taskEnd());
    expect(view.running).toBe(false);
    expect(view.hasTurn(begin.timestamp)).toBe(false);
    expect(view.rows.map(row => row.kind)).toEqual(["user", "tool", "tool"]);
    if (status === "completed") expect(done).toEqual({ turn: begin.timestamp, input, brief });
    else expect(done).toBeUndefined();
  }
});

it("does not acknowledge a brief from an incomplete, failed or interrupted reply", () => {
  for (const ending of [[], [requestEnd("fatal")], [requestEnd("completed"), abortEvent()]]) {
    const view = teacherTranscript();
    [taskBegin(), userText(TEACHER_SKILL_PREFIX + "在吗？"), userText(TEACHER_BRIEF_PREFIX + "资料"),
      requestBegin(), assistantText("尚未确认"), ...ending].forEach(view.accept);
    expect(view.accept(taskEnd())).toBeUndefined();
  }
});

it("replaces the live draft with the saved text and keeps independent repeats", () => {
  const view = teacherTranscript();
  const first = { ...taskBegin(), timestamp: "2026-12-28T00:00:00.000Z" };
  const next = { ...taskBegin(), timestamp: "2026-12-28T00:01:00.000Z" };
  const start = [first, userText("<原话>"), requestBegin()];
  start.forEach(view.accept);
  expect(view.running).toBe(true);
  [partialText("start", "你"), partialText("delta", "好"), partialText("stop")].forEach(view.accept);
  expect(view.rows.at(-1)).toEqual({ kind: "assistant", text: "你好" });
  const end = [assistantText("你好！"), requestEnd("completed"), taskEnd()];
  end.forEach(view.accept);
  const history = teacherTranscript();
  [...start, ...end].forEach(history.accept);
  expect(view.rows).toEqual(history.rows);
  expect(history.hasTurn(first.timestamp)).toBe(true);
  [next, ...start.slice(1), ...end].forEach(view.accept);
  expect(view.rows.map(r => r.text)).toEqual(["<原话>", "你好！", "<原话>", "你好！"]);
  expect(view.rows.filter(r => r.final).map(r => r.turn)).toEqual([first.timestamp, next.timestamp]);
  expect(view.running).toBe(false);
});

it("shows only the main conversation and matches tool outcomes by call id", () => {
  const view = teacherTranscript();
  const compact = { reason: "context", mode: "summarize" } as const;
  [taskBegin(), userText("检查"), userText("指令", "harness"), userText("计划", "server"),
    imageUrlMessage("private"), thinkingMessage("private"), withOrigin(assistantText("child"), "sub"),
    withOrigin(taskEnd(), "sub"), compactionBegin({ ...compact, context: 50, turns: 1 }),
    partialText("start", "摘要"), assistantText("摘要"), compactionEnd({ ...compact, status: "completed" }),
    toolCall({ name: "查找", arguments: "private", toolCallId: "a" }),
    toolCall({ name: "设置", arguments: "private", toolCallId: "b" }),
    partialToolCallOutput({ eventType: "delta", toolCallId: "a", output: "private" }),
  ].forEach(view.accept);
  expect(view.rows[1]).toEqual({ kind: "tool", text: "查找", tool: "执行中" });
  expect(view.waiting).toBe(false);
  [toolCallOutput({ toolCallId: "b", status: "fatal", output: "成功" }),
    toolCallOutput({ toolCallId: "a", status: "completed", output: "失败", images: ["private"] }),
    toolCallOutput({ toolCallId: "unknown", status: "completed", output: "private" }),
    taskEnd()].forEach(view.accept);
  expect(view.rows).toEqual([
    { kind: "user", text: "检查" }, { kind: "tool", text: "查找", tool: "已完成" },
    { kind: "tool", text: "设置", tool: "失败" },
  ]);
  [taskBegin(), toolCall({ name: "发布", arguments: "private", toolCallId: "a" }),
    toolCallOutput({ toolCallId: "a", status: "aborted", output: "private" }), taskEnd()].forEach(view.accept);
  expect(view.rows.at(-1)).toEqual({ kind: "tool", text: "发布", tool: "已中断" });
});

it("drops discarded attempts and reports silent, failed and interrupted tasks once", () => {
  const view = teacherTranscript();
  [taskBegin(), requestBegin(), assistantText("旧稿"), toolCall({ name: "弃用", arguments: "{}", toolCallId: "c" }),
    requestEnd("retryable", { errorCode: "timeout", retryInMs: 1 }), requestBegin()].forEach(view.accept);
  expect(view.waiting).toBe(true);
  view.accept(assistantText("重试"));
  expect(view.waiting).toBe(false);
  [requestEnd("completed"), taskEnd(),
    taskBegin(), taskEnd(), taskBegin(), requestBegin(), requestEnd("fatal", { errorMessage: "private" }),
    taskEnd(), taskBegin(), partialText("start", "未确认"), abortEvent(), taskEnd()].forEach(view.accept);
  expect(view.rows[0].final).toBe(true);
  expect(view.rows.map(r => r.text)).toEqual(["重试", "本轮没有回复", "本轮未完成。请稍后重试。", "本轮已中断。请检查模型服务的登录状态和设置后重试。"]);
  expect(view.running).toBe(false);
});

it("uses only the classified failure for a status note, even when an abort follows", () => {
  for (const [errorCode, reason] of [
    ["auth", "认证失败"], ["denied", "模型名称和账号权限"], ["rejected", "拒绝了这次请求"],
    ["rate_limited", "限流"], ["timeout", "响应超时"],
  ] as const) {
    const view = teacherTranscript();
    [taskBegin(), requestBegin(), assistantText("草稿"),
      requestEnd("fatal", { errorCode, errorMessage: "private" })].forEach(view.accept);
    expect(view.rows).toEqual([]);
    if (errorCode === "auth") view.accept(abortEvent("user_abort", "private"));
    view.accept(taskEnd());
    expect(view.rows).toEqual([{ kind: "status", text: expect.stringContaining(reason) }]);
    expect(view.rows[0].text).toContain("重试");
    expect(view.rows[0].text).not.toMatch(/private|未登录/);
  }
});

it("distinguishes a local stop from the same aborted request and user_abort on replay", () => {
  const view = teacherTranscript();
  for (const local of [true, false]) {
    [taskBegin(), requestBegin(), partialText("start", "草稿")].forEach(view.accept);
    if (local) view.stopRequested();
    [requestEnd("aborted"), abortEvent("user_abort", "private"), taskEnd()].forEach(view.accept);
  }
  expect(view.rows).toEqual([
    { kind: "status", text: "本轮已停止。" },
    { kind: "status", text: "本轮已中断。请检查模型服务的登录状态和设置后重试。" },
  ]);
});

it("binds Studio actions only to the successful main reply and its task start", () => {
  const view = teacherTranscript();
  const begin = { ...taskBegin(), timestamp: "2026-12-28T01:00:00.000Z" };
  const draft = "[创建伙伴](#studio/create)", reply = "[查看开销](#studio/budget/aid)";
  [begin, userText(reply), requestBegin(), partialText("start", draft)].forEach(view.accept);
  expect(view.rows.at(-1)).toEqual({ kind: "assistant", text: draft });
  [partialText("stop"), assistantText(draft), toolCall({ name: "查找", arguments: "{}", toolCallId: "a" }), requestEnd("completed"),
    toolCallOutput({ toolCallId: "a", status: "completed", output: draft }),
    requestBegin(), assistantText(reply), requestEnd("completed"),
    withOrigin(taskBegin(), "sub"), withOrigin(assistantText(draft), "sub"), withOrigin(taskEnd(), "sub")].forEach(view.accept);
  expect(view.rows.some(row => row.final || row.turn !== undefined)).toBe(false);
  expect(view.hasTurn(begin.timestamp)).toBe(false);
  view.accept(taskEnd());
  expect(view.rows.filter(row => row.final || row.turn !== undefined)).toEqual([
    { kind: "assistant", text: reply, final: true, turn: begin.timestamp },
  ]);
});

it("never promotes a failed, interrupted or superseded answer to a Studio action", () => {
  const view = teacherTranscript();
  const link = "[查看开销](#studio/budget/aid)";
  [taskBegin(), requestBegin(), assistantText(link), requestEnd("fatal"), taskEnd(),
    taskBegin(), requestBegin(), assistantText(link), toolCall({ name: "设置", arguments: "{}", toolCallId: "b" }),
    requestEnd("completed"), toolCallOutput({ toolCallId: "b", status: "fatal", output: link }), taskEnd(),
    taskBegin(), requestBegin(), assistantText(link), requestEnd("completed"), abortEvent(), taskEnd(),
    taskBegin(), requestBegin(), assistantText(link), taskEnd(),
    taskBegin(), requestBegin(), assistantText(link), requestEnd("completed"),
    taskBegin(), requestBegin(), partialText("start", link), requestEnd("completed"), taskEnd(),
  ].forEach(view.accept);
  expect(view.rows.some(row => row.final || row.turn !== undefined)).toBe(false);
});
