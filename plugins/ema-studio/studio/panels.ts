import type { StudioEditAction, StudioResult } from "@prism-shadow/ema-workbench/companion.js";
import type { StudioFields, StudioSettled } from "../workbenches/ema/ui/view.js";
import type { ReceiptKey } from "./changes.js";
import { showError, state, toErrorMessage } from "./state.js";
import { studioView } from "./view.js";

const element = (id: string) => document.getElementById(id)!;
export type StudioAnchor = {
  slot: HTMLElement;
  signal: AbortSignal;
  fields: StudioFields;
  proposal: ReceiptKey;
  check(): Promise<void>;
  cancel(): Promise<StudioResult>;
  settled: StudioSettled;
};
type Target = { action: StudioEditAction; persona?: string; anchor?: StudioAnchor };
type Scope = Target & { signal: AbortSignal; title: string; busy?: boolean; result?: StudioResult };
let editor: { card: HTMLElement; node: HTMLElement; life: AbortController; scope: Scope; focus: () => void } | undefined;
let endInspection: (() => void) | undefined;

function returnFocus(fallback: string) {
  const prior = document.activeElement;
  return () => {
    const target = prior instanceof HTMLElement && prior.isConnected && prior !== document.body
      ? prior : element(fallback);
    target?.focus({ preventScroll: true });
  };
}

export function editorSignal() {
  return editor?.life.signal;
}

export function editScope(): Scope | undefined {
  return editor?.scope;
}

export function editFields(): StudioFields {
  return editor?.scope.anchor?.fields ?? {};
}

// A move to another desk or a React slot unmount is not a user decision.
export function closeEditor(id?: string, focus = true, result?: StudioResult) {
  if (!editor || (id && id !== editor.node.id)) return;
  const { card, node, scope: { anchor }, life, focus: restore } = editor;
  editor = undefined;
  life.abort();
  card.hidden = true;
  element("studio-panels").append(card, node);
  if (anchor) {
    if (!anchor.signal.aborted) anchor.settled(result);
  } else if (result) studioView.renderReceipt(result);
  if (focus && !endInspection) restore();
}

export function finishEdit(signal: AbortSignal | undefined, keepOpen = false) {
  const scope = editScope();
  if (!scope || signal !== scope.signal) return;
  const { result } = scope;
  if (scope.anchor && !result) return showError("尚未收到保存结果，请核对后再操作。");
  if (!keepOpen || scope.anchor) return closeEditor(undefined, true, result);
  scope.result = undefined;
  if (result) studioView.renderReceipt(result);
}

export async function cancelEdit() {
  const scope = editScope();
  if (!scope || scope.busy) return;
  if (!scope.anchor || scope.result) return closeEditor();
  scope.busy = true;
  try {
    const result = await scope.anchor.cancel();
    if (scope === editScope()) closeEditor(undefined, true, result);
  } catch (error) {
    if (scope === editScope()) showError(toErrorMessage(error));
  } finally {
    scope.busy = false;
  }
}

export function openEditor(target: Target, id: string, title: string, setup?: () => void | (() => void)) {
  closeEditor(undefined, false);
  const node = element(id), card = element("studio-editor");
  const life = new AbortController();
  const scope = { ...target, title, signal: life.signal };
  editor = { card, node, life, scope, focus: returnFocus("modify-trigger") };
  const { anchor } = target;
  anchor?.signal.addEventListener("abort", () => closeEditor(id, false), { once: true, signal: life.signal });
  if (document.querySelector(".ema-theatre")) document.getElementById("ema-scene-back")?.click();
  const pane = element(state.step === "teacher" ? "step-teacher" : "use-messages-stream");
  const follow = !anchor || pane.scrollHeight - pane.clientHeight - pane.scrollTop < 48;
  (anchor?.slot ?? pane).append(card);
  element("studio-edit-body").append(node);
  element("editor-title").textContent = title;
  card.hidden = false;
  const finish = setup?.();
  if (finish) life.signal.addEventListener("abort", finish, { once: true });
  if (!anchor) element("editor-title").focus({ preventScroll: true });
  if (follow) card.scrollIntoView({ block: !anchor || card.offsetHeight + 40 > pane.clientHeight ? "start" : "nearest" });
}

export function closeInspector() {
  const dialog = element("studio-inspector") as HTMLDialogElement;
  if (dialog.open) dialog.close();
  endInspection?.();
}

// A shared panel is lent to the dialog, never copied. Restore the same inputs on close.
export function inspect(id: string, title: string, setup: (borrowed: boolean) => void | (() => void)) {
  const dialog = element("studio-inspector") as HTMLDialogElement;
  if (dialog.open) return;
  endInspection?.();
  const node = element(id);
  const borrowed = editor?.node === node;
  const restore = returnFocus("view-trigger");
  const body = element("studio-edit-body");
  if (borrowed) body.style.minHeight = body.offsetHeight + "px";
  element("studio-inspect-body").append(node);
  element("inspector-title").textContent = title;
  dialog.showModal();
  const finish = setup(borrowed);
  endInspection = () => {
    endInspection = undefined;
    if (borrowed) body.style.minHeight = "";
    (borrowed && editor?.node === node ? body : element("studio-panels")).append(node);
    finish?.();
    restore();
  };
  dialog.onclose = () => { if (!dialog.open) endInspection?.(); };
  element("inspector-title").focus();
}
