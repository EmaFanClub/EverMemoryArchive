import { afterEach, expect, it, vi } from "vitest";
import {
  abortEvent, assistantText, partialText, requestBegin, requestEnd, taskBegin, taskEnd, toolCall, toolCallOutput, userText, withOrigin,
} from "@prismshadow/penguin-core";
import { enterTeacher, leaveTeacher, sendTeacher } from "../studio/teacher.js";
import { getTeacherSession, sendTeacherMessage } from "../studio/teacher-session.js";
import type { TeacherRecord } from "../studio/teacher-transcript.js";
import { studioView } from "../studio/view.js";

vi.mock("../studio/chat.js", () => ({ clearTeacherDraft: vi.fn() }));
vi.mock("../studio/state.js", () => ({ state: { personas: [], personasLoaded: true } }));
vi.mock("../studio/changes.js", () => ({ setEditSession: vi.fn() }));
vi.mock("../studio/teacher-proposal.js", () => ({ teacherProposals: async () => undefined }));
vi.mock("../studio/teacher-session.js", () => ({
  getTeacherSession: vi.fn(async () => ({ sessionId: "s1", userId: "test" })),
  sendTeacherMessage: vi.fn(async () => ({ sessionId: "s1", userId: "test" })),
  teacherRunning: async () => false,
}));
vi.mock("../studio/view.js", () => ({
  studioView: { renderThread: vi.fn(), renderReceipt: vi.fn(), renderApprovals: vi.fn() },
}));

const sdk = vi.hoisted(() => ({ followSession: vi.fn(), abortSession: vi.fn(async () => true) }));
vi.doMock(new URL("./sdk/workbench.js", import.meta.url).href, () => sdk);

afterEach(() => { leaveTeacher(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

async function desk() {
  const buttons = new Map<string, HTMLButtonElement>();
  vi.stubGlobal("document", {
    baseURI: new URL("./page/", import.meta.url).href,
    getElementById(id: string) {
      if (!buttons.has(id)) buttons.set(id, { setAttribute: vi.fn() } as unknown as HTMLButtonElement);
      return buttons.get(id);
    },
  });
  let frame: FrameRequestCallback | undefined;
  vi.stubGlobal("requestAnimationFrame", (fn: FrameRequestCallback) => { frame = fn; return 1; });
  vi.stubGlobal("cancelAnimationFrame", () => { frame = undefined; });
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ approvals: [] })));
  const on = vi.fn();
  sdk.followSession.mockReturnValue({ on, close: vi.fn() });
  const listener = (name: string) => on.mock.calls.find(([type]) => type === name)![1];
  const emit = (record: TeacherRecord, source = "live") => listener("event")({ record, source });
  const waiting = () => {
    const pending = frame;
    frame = undefined;
    pending?.(0);
    return !!vi.mocked(studioView.renderThread).mock.calls.at(-1)?.[3];
  };
  enterTeacher(vi.fn(), vi.fn(), () => false);
  const status = buttons.get("teacher-status")!;
  const initial = status.textContent;
  await vi.waitFor(() => expect(buttons.get("btn-use-send")!.disabled, status.textContent).toBe(false));
  return { buttons, emit, initial, status, waiting, listener };
}

it("waits in the transcript only until the first real text, without a connecting or running banner", async () => {
  const { buttons, emit, initial, status, waiting } = await desk();
  expect.soft(initial).toBe("");
  for (const r of [taskBegin(), userText("以前"), assistantText("在。"), taskEnd()]) emit(r, "history");
  expect(waiting()).toBe(false);
  expect(sendTeacher("你好", vi.fn())).toBe(true);
  await vi.waitFor(() => expect(buttons.get("teacher-stop")!.hidden).toBe(false));
  expect.soft(status.textContent).toBe("");
  emit(taskBegin()); emit(userText("你好")); emit(requestBegin());
  expect.soft(waiting()).toBe(true);
  emit(partialText("start", "好"));
  expect(waiting()).toBe(false);
  emit(assistantText("好的。")); emit(requestEnd("completed")); emit(taskEnd());
  expect(waiting()).toBe(false);
  expect(buttons.get("teacher-stop")!.hidden).toBe(true);
});

it("does not re-lock a settled task or send a draft on a late busy snapshot", async () => {
  const { buttons, emit, waiting } = await desk();
  vi.mocked(getTeacherSession).mockResolvedValueOnce({ sessionId: "s1", userId: "test", running: true });
  const restoreDraft = vi.fn();
  expect(sendTeacher("下一条", restoreDraft)).toBe(true);
  emit(taskBegin()); emit(requestBegin());
  emit(toolCall({ name: "check", arguments: "{}", toolCallId: "a" }));
  emit(requestEnd("completed"));
  emit(toolCallOutput({ toolCallId: "a", status: "completed", output: "" }));
  emit(taskEnd());
  await vi.waitFor(() => expect(restoreDraft).toHaveBeenCalledOnce());
  expect(sendTeacherMessage).not.toHaveBeenCalled();
  expect(waiting()).toBe(false);
  expect(buttons.get("btn-use-send")!.disabled).toBe(false);
  expect(buttons.get("teacher-stop")!.hidden).toBe(true);
});

it("waits again after a tool, but not over a live approval even when requested by a child", async () => {
  const { emit, waiting } = await desk();
  emit(taskBegin()); emit(userText("查一下")); emit(requestBegin());
  expect(waiting()).toBe(true);
  emit(toolCall({ name: "read_file", arguments: "{}", toolCallId: "check" }));
  expect(waiting()).toBe(false);
  emit(requestEnd("completed"));
  emit(toolCallOutput({ toolCallId: "check", status: "completed", output: "not chat text" }));
  expect(waiting()).toBe(true);
  expect(vi.mocked(studioView.renderThread).mock.calls.at(-1)![0].at(-1))
    .toEqual({ kind: "tool", text: "read_file", tool: "已完成" });
  const item = { origin: ["child"], tool_call: { tool_call_id: "other", name: "setup", arguments: "{}" } };
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ approvals: [item] }));
  emit(withOrigin(toolCall({ name: "setup", arguments: "{}", toolCallId: "other" }), "child"));
  const approvals = () => vi.mocked(studioView.renderApprovals).mock.calls.at(-1)?.[0];
  await vi.waitFor(() => expect(approvals()).toEqual([item]));
  expect(waiting()).toBe(false);
  emit(withOrigin(toolCallOutput({ toolCallId: "other", status: "completed", output: "ok" }), "child"));
  await vi.waitFor(() => expect(approvals()).toEqual([]));
  expect(waiting()).toBe(true);
});

it("clears the indicator on stop, disconnect or leaving the desk, ignoring late events", async () => {
  const { buttons, emit, waiting, listener, status } = await desk();
  emit(taskBegin()); emit(userText("你好"));
  expect(waiting()).toBe(true);
  await (buttons.get("teacher-stop")!.onclick as () => Promise<void>)();
  expect(waiting()).toBe(false);
  expect(sdk.abortSession).toHaveBeenCalledWith("s1");
  emit(abortEvent());
  expect(waiting()).toBe(false);
  expect(vi.mocked(studioView.renderThread).mock.calls.at(-1)![0].at(-1))
    .toEqual({ kind: "status", text: "本轮已停止。" });
  emit(taskBegin()); emit(userText("再试一次"));
  expect(waiting()).toBe(true);
  listener("error")();
  expect(waiting()).toBe(false);
  expect(status.textContent).toContain("重新连接");
  expect(buttons.get("teacher-reconnect")!.hidden).toBe(false);
  leaveTeacher(); emit(assistantText("迟到"));
  expect(waiting()).toBe(false);
  expect(vi.mocked(studioView.renderThread).mock.calls.at(-1)![0]).toEqual([]);
});
