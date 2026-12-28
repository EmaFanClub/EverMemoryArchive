import { state } from "./state.js";

const element = (id: string) => document.getElementById(id)!;
type Setup = () => void | (() => void);
let editor: { node: HTMLElement; life: AbortController; focus: () => void } | undefined;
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

export function closeEditor(id?: string, focus = true) {
  if (!editor || (id && id !== editor.node.id)) return;
  const { node, life, focus: restore } = editor;
  editor = undefined;
  life.abort();
  const card = element("studio-editor");
  card.hidden = true;
  element("studio-panels").append(card, node);
  if (focus && !endInspection) restore();
}

export function openEditor(id: string, title: string, setup?: Setup) {
  closeEditor(undefined, false);
  const node = element(id), card = element("studio-editor");
  const life = new AbortController();
  editor = { node, life, focus: returnFocus("modify-trigger") };
  if (document.querySelector(".ema-theatre")) document.getElementById("ema-scene-back")?.click();
  element(state.step === "teacher" ? "step-teacher" : "use-messages-stream").append(card);
  element("studio-edit-body").append(node);
  element("editor-title").textContent = title;
  card.hidden = false;
  const finish = setup?.();
  if (finish) life.signal.addEventListener("abort", finish, { once: true });
  element("editor-title").focus({ preventScroll: true });
  card.scrollIntoView({ block: "start" });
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
