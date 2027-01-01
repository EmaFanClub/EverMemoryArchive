import { studioResult } from "@prism-shadow/ema-transcript/studio.js";
import { clearTeacherDraft } from "./chat.js";
import { readReceipts, setEditSession, type ReceiptList } from "./changes.js";
import { state } from "./state.js";
import type { StudioLink, StudioPropose, StudioTarget } from "../workbenches/ema/ui/view.js";
import { teacherApprovals } from "./teacher-approvals.js";
import { teacherProposals, type AttachEdit } from "./teacher-proposal.js";
import { acknowledgeTeacherBrief, getTeacherSession, sendTeacherMessage, teacherRunning, teacherUserId, type TeacherSession } from "./teacher-session.js";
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
export const teacherActive = () => !!desk;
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

export function enterTeacher(refresh: () => void, openStudio: (target: StudioTarget) => void, attach: AttachEdit) {
  if (desk) return;
  const status = document.getElementById("teacher-status")!, send = button("btn-use-send");
  const stop = button("teacher-stop"), reconnect = button("teacher-reconnect");
  let left = false, busy = true, running = false, stopping = false;
  let warning = "", session: TeacherSession | undefined, sdk: PageSdk;
  let detach = () => setEditSession(), refreshLinks = () => {}, redraw = () => {};
  let fresh = "", restored = false;
  function restoreManual({ receipts }: ReceiptList) {
    if (left || restored) return;
    restored = true;
    const last = receipts.find(row => row.turn === "" && row.result?.state === "saved");
    if (last) studioView.renderReceipt(studioResult(last), true);
  }
  let sent: { sessionId: string; text: string; after: number; accepted: boolean; turn?: string; brief?: string } | undefined;
  // History can win the race against the 202. Neither the text nor the 202 alone identifies the turn.
  function acceptHistory() {
    if (!sent?.accepted || !sent.turn || sent.sessionId !== session?.sessionId) return;
    fresh = sent.turn;
    if (sent.brief) void acknowledgeTeacherBrief(session, sent.brief);
    sent = undefined;
    refreshLinks();
  }
  function controls() {
    if (left) return;
    send.disabled = busy || running || !reconnect.hidden;
    stop.hidden = !running || !reconnect.hidden;
    stop.disabled = stopping || busy;
    status.textContent = warning || (stopping ? "正在停止…" : "");
    redraw();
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
    if (session && session.sessionId !== next.sessionId) {
      studioView.renderReceipt();
      restored = false;
    }
    studioView.renderThread([]);
    session = next;
    setEditSession(next);
    fresh = "";
    running = !!next.running;
    const reader = sdk.followSession(next.sessionId), controller = new AbortController();
    const { signal } = controller;
    let view = teacherTranscript(), frame = 0, checking = false, pendingApproval = false;
    const go = (target: StudioTarget) => { if (!signal.aborted) openStudio(target); };
    let link = studioLinks(go), propose: StudioPropose | undefined;
    async function proposals(source = view) {
      propose = undefined;
      const here = () => !signal.aborted && session === next && source === view;
      const active = (turn: string) => here() && source.hasTurn(turn) && sent?.turn !== turn;
      const nextProposal = await teacherProposals(next, active, turn => turn === fresh, attach,
        restored ? undefined : list => { if (here() && teacherUserId() === next.userId) restoreManual(list); })
        .catch((): StudioPropose => turn => ({ key: turn, label: "未能核实修改记录，请重新打开会话。", disabled: true }));
      if (here()) { propose = nextProposal; render(); }
    }
    function render() {
      frame ||= requestAnimationFrame(() => {
        frame = 0;
        if (signal.aborted) return;
        // Only the active task can be waiting. Neither opening a desk nor replaying old rows is a reply.
        const waiting = running && !stopping && !pendingApproval && !warning &&
          (view.waiting || (!view.running && sent?.sessionId === next.sessionId));
        studioView.renderThread(view.rows, link, state.personasLoaded ? propose : undefined, waiting);
      });
    }
    redraw = render;
    // The roster may finish loading after the first batch of history.
    refreshLinks = () => { if (!signal.aborted) { link = studioLinks(go); render(); } };
    detach = () => {
      setEditSession(undefined);
      controller.abort();
      reader.close();
      cancelAnimationFrame(frame);
      redraw = () => {};
      if (!left) studioView.renderThread(view.rows);
      detach = () => {};
    };
    void proposals();
    const approvals = teacherApprovals(next.sessionId, signal, msg => { warning = msg; controls(); },
      pending => { pendingApproval = pending; render(); });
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
      if (source === "live" && stopping) view.stopRequested();
      const completed = view.accept(record);
      if (completed && source === "live") {
        fresh = completed.turn;
        if (completed.brief && sent?.sessionId === next.sessionId && completed.input === sent.text)
          void acknowledgeTeacherBrief(next, completed.brief);
        sent = undefined;
      } else if (completed && sent && sent.sessionId === next.sessionId &&
          completed.input === sent.text && Date.parse(completed.turn) > sent.after) {
        sent.turn = completed.turn;
        sent.brief = completed.brief;
        acceptHistory();
      }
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
      fresh = "";
      void proposals();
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
      if (left) return;
      if (!next) {
        const user = teacherUserId();
        if (user) setEditSession({ userId: user });
        if (user && !restored) void readReceipts(undefined, user, true).then(list => {
          if (teacherUserId() === user) restoreManual(list);
        }).catch(() => { /* A missing receipt must not prevent the first conversation. */ });
        return;
      }
      if (session?.sessionId !== next.sessionId) await follow(next);
      if (left || !text || !reconnect.hidden) return;
      // A busy snapshot can veto this send, but not undo a newer live task_end.
      if (next.running || running) return;
      running = true; // Never let a late 202 overwrite an already delivered task_end.
      sent = { sessionId: next.sessionId, text, after: Date.parse(next.lastActiveAt ?? ""), accepted: false };
      controls();
      const result = await sendTeacherMessage(next, text, discard);
      reject = undefined;
      if (left) return;
      if (sent?.sessionId === result.sessionId) {
        sent.accepted = true;
        acceptHistory();
      } else sent = undefined; // A replacement session has a different history and clock.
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
  reconnect.onclick = () => { leaveTeacher(); enterTeacher(refresh, openStudio, attach); };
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
