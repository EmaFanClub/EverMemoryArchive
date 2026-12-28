import { clearTeacherDraft } from "./chat.js";
import { state } from "./state.js";
import type { StudioLink, StudioTarget } from "../workbenches/ema/ui/view.js";
import { teacherApprovals } from "./teacher-approvals.js";
import { teacherProposals } from "./teacher-proposal.js";
import { getTeacherSession, sendTeacherMessage, teacherRunning, type TeacherSession } from "./teacher-session.js";
import { teacherTranscript, type TeacherRecord } from "./teacher-transcript.js";
import { studioView } from "./view.js";

interface Reader {
  on(type: "event", fn: (event: { record: TeacherRecord; source: "live" | "history" }) => void): void;
  on(type: "reset" | "error", fn: () => void): void;
  close(): void;
}
interface PageSdk {
  followSession(id: string): Reader;
  abortSession(id: string): Promise<boolean>;
}

const button = (id: string) => document.getElementById(id) as HTMLButtonElement;
let desk: { send(text: string, reject: () => void): boolean; refreshLinks(): void; close(): void } | undefined;
let submission: Promise<void> | undefined;
let notice = "";

function studioLinks(go: (target: StudioTarget) => void): StudioLink {
  return href => {
    if (href === "#studio/create") return { label: "创建伙伴", open: () => go({ page: "create" }) };
    if (href === "#studio/voice") return { label: "设置语音", open: () => go({ page: "voice" }) };
    const [studio, page, id, extra] = href.split("/");
    if (studio !== "#studio" || (page !== "budget" && page !== "persona") || !id || extra !== undefined) return;
    const person = state.personas.find(p => p.id === id);
    if (!person) return;
    const name = person.displayName || person.name || id;
    const label = page === "budget" ? "查看" + name + "的开销" : name + "的角色设置";
    return { label, open: () => go({ page, id }) };
  };
}

export function refreshTeacherLinks() {
  desk?.refreshLinks();
}

export function enterTeacher(refresh: () => void, openStudio: (target: StudioTarget) => void) {
  if (desk) return;
  const status = document.getElementById("teacher-status")!, send = button("btn-use-send");
  const stop = button("teacher-stop"), reconnect = button("teacher-reconnect");
  let left = false, busy = true, running = false, stopping = false;
  let warning = "", session: TeacherSession | undefined, sdk: PageSdk;
  let detach = () => {}, refreshLinks = () => {};
  function controls() {
    if (left) return;
    send.disabled = busy || running || !reconnect.hidden;
    stop.hidden = !running || !reconnect.hidden;
    stop.disabled = stopping || busy;
    status.textContent = warning || (stopping ? "正在停止…" : running ? "Ema 正在处理…" : busy ? "正在连接…" : "");
  }
  function failed(error: unknown) {
    if (left) return;
    detach();
    warning = error instanceof Error ? error.message : "会话已断开，请重新连接。";
    reconnect.hidden = false;
    controls();
  }
  function changed() {
    clearTeacherDraft();
    notice = warning = "";
    if (!left) {
      studioView.renderReceipt();
      studioView.renderThread([]);
      session = undefined;
    }
  }
  async function follow(next: TeacherSession) {
    sdk ??= await import(new URL("../sdk/workbench.js", document.baseURI).href)
      .catch(() => { throw Error("无法加载 Penguin 会话组件，请重新连接。"); });
    if (left) return;
    detach();
    if (session && session.sessionId !== next.sessionId) studioView.renderReceipt();
    studioView.renderThread([]);
    session = next;
    running = !!next.running;
    const reader = sdk.followSession(next.sessionId), controller = new AbortController();
    const { signal } = controller;
    let view = teacherTranscript(), frame = 0, checking = false;
    const go = (target: StudioTarget) => { if (!signal.aborted) openStudio(target); };
    function proposals(source = view) {
      return teacherProposals(next, turn => !signal.aborted && session === next && source === view && source.hasTurn(turn),
        () => {
          if (signal.aborted) return;
          changed();
          failed(Error("Ema 账号已变化，请重新连接。"));
        });
    }
    let link = studioLinks(go), propose = proposals();
    function render() {
      frame ||= requestAnimationFrame(() => {
        frame = 0;
        if (!signal.aborted) studioView.renderThread(view.rows, link, state.personasLoaded ? propose : undefined);
      });
    }
    // The roster may finish loading after the first batch of history.
    refreshLinks = () => { if (!signal.aborted) { link = studioLinks(go); render(); } };
    detach = () => { controller.abort(); reader.close(); cancelAnimationFrame(frame); detach = () => {}; };
    const approvals = teacherApprovals(next.sessionId, signal, msg => { warning = msg; controls(); });
    function finish() {
      running = stopping = false;
      approvals();
      refresh();
      controls();
    }
    // The initial history can include either the previous end or a fast new end.
    // Reconcile this one ambiguity after acceptance, never on every fragment.
    async function checkEnd() {
      if (!running || checking) return;
      checking = true;
      try {
        await submission;
        if (signal.aborted || !running || view.running) return;
        const pending = await teacherRunning(next, () => { if (!signal.aborted) changed(); });
        if (!pending && !signal.aborted && running && !view.running) finish();
      } catch (e) { if (!signal.aborted) failed(e); }
      finally { checking = false; }
    }
    reader.on("event", ({ record, source }) => {
      if (signal.aborted) return;
      view.accept(record);
      const kind = "type" in record.payload && record.payload.type;
      if (source !== "history") {
        if (kind === "tool_call") approvals("tool");
        if (kind === "approval_decision" || kind === "tool_call_output") approvals("settled");
      }
      if (!record.origin?.length) {
        if (source === "history") {
          if (kind === "task_end" || kind === "abort") void checkEnd();
        } else if (kind === "task_end") finish();
        else if (kind === "task_begin" || kind === "abort") {
          running = view.running;
          if (!running) { stopping = false; approvals(); }
          controls();
        }
      }
      render();
    });
    reader.on("reset", () => {
      if (signal.aborted) return;
      view = teacherTranscript();
      propose = proposals();
      studioView.renderThread([]);
      approvals();
    });
    reader.on("error", () => { if (!signal.aborted) failed(null); });
    approvals();
  }
  async function connect(text?: string, reject?: () => void) {
    const discard = () => { reject = undefined; changed(); };
    try {
      if (submission) await submission;
      if (left) return;
      if (notice) { warning = notice; notice = ""; }
      const next = await getTeacherSession(!!text, discard);
      if (left || !next) return;
      if (session?.sessionId !== next.sessionId) await follow(next);
      if (left || !text || !reconnect.hidden) return;
      if (next.running || running) { running = true; return; }
      running = true; // Never let a late 202 overwrite an already delivered task_end.
      const result = await sendTeacherMessage(next, text, discard);
      reject = undefined;
      if (left) return;
      if (result.sessionId !== next.sessionId) {
        await follow(result);
        if (!left && !running) refresh();
      }
    } catch (e) { failed(e); }
    finally {
      if (left && reject) notice = running ? "请先核对上条消息是否已送达。" : "上条消息未发送，请检查草稿。";
      reject?.();
      busy = false;
      controls();
    }
  }
  send.setAttribute("aria-label", "发送");
  reconnect.hidden = true;
  reconnect.onclick = () => { leaveTeacher(); enterTeacher(refresh, openStudio); };
  stop.onclick = async () => {
    if (!session || !running || stopping || left) return;
    stopping = true;
    controls();
    try {
      if (!await sdk.abortSession(session.sessionId)) failed(Error("未能确认停止，请重新连接。"));
    } catch { failed(Error("未能确认停止，请重新连接。")); }
  };
  desk = {
    refreshLinks() { refreshLinks(); },
    send(text, reject) {
      if (left || busy || running || submission || !reconnect.hidden || !text.trim()) return false;
      busy = true;
      warning = "";
      controls();
      submission = connect(text, reject).finally(() => { submission = undefined; });
      return true;
    },
    close() {
      left = true;
      detach();
      studioView.renderReceipt();
      studioView.renderThread([]);
      send.disabled = false;
      status.textContent = "";
      stop.hidden = reconnect.hidden = true;
      stop.onclick = reconnect.onclick = null;
    },
  };
  controls();
  void connect();
}

export function sendTeacher(text: string, onRejected: () => void): boolean {
  return desk?.send(text, onRejected) ?? false;
}

export function leaveTeacher() {
  desk?.close();
  desk = undefined;
}
