/**
 * One human event may arrive with unrelated transport IDs. Pair only within a
 * configured identity, in the same channel, with matching event times. Each
 * occurrence accounts for at most one opposite-source observation.
 */
import {createHash} from "node:crypto";

type Copy = {
  key: string;
  eventTime: number;
  received: number;
  observer: boolean;
  contextOnly?: () => void;
  pending?: ReturnType<typeof setTimeout>;
};

export class BoundFlowPairs {
  private copies: Copy[] = [];

  /** true: don't dispatch this copy (an observer is either held or already paired). */
  accept(
    channel: string,
    user: string,
    content: string,
    eventTime: number,
    now: number,
    forwardObserver?: () => void,
    contextOnly?: () => void,
  ): boolean {
    // Only a duplicate face representation is transport noise. Keep repetitions,
    // punctuation and case in ordinary text. Don't try to match empty attachments.
    const text = content.trim().replace(/^(\[[^\[\]]+\]) \1$/, "$1");
    if (!text) return false;
    const key = createHash("sha256").update(JSON.stringify([channel,user,text])).digest("hex");
    const observer = !!forwardObserver || !!contextOnly;
    this.copies = this.copies.filter((c) => c.pending || now - c.received <= 5000);
    const i = this.copies.findIndex(
      (c) =>
        c.key === key &&
        c.observer !== observer &&
        Math.abs(eventTime - c.eventTime) <= 2000 &&
        Math.abs(now - c.received) <= 5000,
    );
    if (i >= 0) {
      const [other] = this.copies.splice(i, 1);
      // A context-only copy never dispatched a turn. Let an official
      // envelope through even if the observer arrived first.
      if (other.contextOnly) { other.contextOnly(); return false; }
      if (contextOnly) { contextOnly(); return true; }
      if (!other.pending) return true;
      clearTimeout(other.pending);
      return false; // Official attachment, identity and reply window win.
    }
    if (this.copies.length >= 300) {
      const done = this.copies.findIndex((c) => !c.pending);
      if (done < 0) return false; // never discard unpaired real input on overflow
      this.copies.splice(done, 1);
    }
    const copy: Copy = { key, eventTime, received: now, observer, contextOnly };
    this.copies.push(copy);
    if (forwardObserver) {
      copy.pending = setTimeout(() => {
        copy.pending = undefined;
        forwardObserver();
      }, 850);
      copy.pending.unref?.();
    }
    return observer;
  }

  dispose(): void {
    for (const c of this.copies) if (c.pending) clearTimeout(c.pending);
    this.copies = [];
  }
}
