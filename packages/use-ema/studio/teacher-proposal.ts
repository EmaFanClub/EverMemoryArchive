import type { OwnerProposal, OwnerResult, StudioPropose } from "../workbenches/ema/ui/view.js";
import { readOwner, saveOwner, validOwner } from "./profile.js";
import { CURRENT_PROJECT_ID, state } from "./state.js";
import { checkTeacherScope, confirmTeacherScope, type TeacherSession } from "./teacher-session.js";

// A local receipt, not a Penguin event. A remount can overlap a save already in flight.
const saving = new Set<string>();
type Receipt = { target: string; id: string; name?: string; result?: OwnerResult };
const page = new Map<string, Receipt[]>();

function receipts(scope: string): Receipt[] {
  const local = page.get(scope);
  if (local) return local;
  try {
    const saved = JSON.parse(localStorage.getItem(scope) || "[]");
    if (Array.isArray(saved)) return saved.filter(r => {
      if (typeof r?.target !== "string" || typeof r.id !== "string") return false;
      const result = r.result;
      if (result === undefined) return true;
      return typeof r.name === "string" && (result?.state === "cancelled" ||
        (result?.state === "saved" && typeof result.before === "string" && typeof result.after === "string"));
    });
  } catch { /* Unavailable or unreadable local storage is not a profile result. */ }
  return [];
}

function record(scope: string, entry: Receipt) {
  const updated = receipts(scope).filter(r => r.id !== entry.id);
  updated.push(entry);
  try {
    localStorage.setItem(scope, JSON.stringify(updated.filter(r => !r.result?.localOnly)));
    if (!page.has(scope)) return;
  } catch {
    if (entry.result) entry.result.localOnly = true;
  }
  page.set(scope, updated);
}

function resolve(target: string) {
  const exact = state.personas.find(p => p.id === target);
  if (exact) return exact;
  const matches = state.personas.filter(p => p.displayName?.includes(target) || p.name?.includes(target));
  return matches.length === 1 ? matches[0] : undefined;
}

export function teacherProposals(session: TeacherSession, active: (turn: string) => boolean, notify?: () => void): StudioPropose {
  const cards = new Map<string, OwnerProposal>();
  const reads = new Map<string, Promise<string>>();
  return (turn, target, value) => {
    if (!turn || !active(turn) || typeof target !== "string" || !target.trim() || target.trim() !== target ||
        typeof value !== "string" || !validOwner(value)) return;
    const scope = "ema.studio.owner.v1:" + JSON.stringify([session.userId, CURRENT_PROJECT_ID, session.sessionId, turn]);
    const records = receipts(scope);
    const match = resolve(target);
    // A replayed shorthand belongs to the original recipient, even after a rename or removal.
    const past = records.find(r => r.target === target) ?? records.find(r => r.id === match?.id);
    const id = past?.id ?? match?.id;
    if (!id) return;
    const person = match?.id === id ? match : state.personas.find(p => p.id === id);
    const key = scope + ":" + id;
    const name = past?.name || person?.displayName || person?.name || id;
    const prior = cards.get(key);
    if (prior) {
      prior.result ??= past?.result;
      if (!prior.result) { prior.name = name; prior.avatar = person?.avatarDataUrl; }
      return prior;
    }

    let loaded: string | undefined;
    function ready(committing = false) {
      if (!active(turn)) throw Error("会话已变化，请重新核对。");
      checkTeacherScope(session);
      if (!committing && saving.has(key)) throw Error("正在保存，请勿重复操作。");
      const bound = receipts(scope).find(r => r.id === id || r.target === target);
      if (resolve(target)?.id !== id || (bound && bound.id !== id)) throw Error("伙伴已变化，请让 Ema 重新提议。");
      card.result ??= bound?.result;
      if (card.result) throw Error("这项提议已处理。");
      return bound;
    }
    function finish(result: OwnerResult) {
      record(scope, { target, id: card.id, name: card.name, result });
      card.result = result;
      return result;
    }
    const card: OwnerProposal = {
      kind: "owner", key, id, name,
      avatar: !past?.result ? person?.avatarDataUrl : undefined, value, result: past?.result,
      async load() {
        // Pin the recipient before the first read, not the proposed or edited wording.
        if (!ready()) record(scope, { target, id });
        // Share only simultaneous reads during a history replay, never a cached profile.
        const pending = reads.get(id) ?? readOwner(id).finally(() => reads.delete(id));
        reads.set(id, pending);
        const current = await pending;
        ready();
        loaded = current;
        return current;
      },
      async confirm(before, after) {
        ready();
        if (!loaded || before !== loaded) throw Error("请先核对当前称呼。");
        if (before === after) throw Error("称呼没有变化。");
        saving.add(key);
        try {
          await saveOwner(id, before, after, async () => {
            await confirmTeacherScope(session, notify);
            ready(true);
          });
          return finish({ state: "saved", before, after });
        } finally {
          saving.delete(key);
        }
      },
      cancel() {
        ready();
        return finish({ state: "cancelled" });
      },
    };
    cards.set(key, card);
    return card;
  };
}
