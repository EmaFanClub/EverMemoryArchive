// A short window of committed object deltas. No model, clock or motor work.
// The generation of a write is local bookkeeping, never part of an observation.
export const SETTLE = 2;
const SPAN = 45, GAP = 180, CAP = 4;

export class Window {
  facts = new Map();
  since = null;
  last = null;

  clear() {
    this.facts.clear();
    this.since = this.last = null;
  }

  expire(now) {
    if (this.since !== null && (now < this.since || now >= this.since + SPAN)) this.clear();
  }

  add({fixture, field, before, after, consumable}, now, serial = Symbol()) {
    this.expire(now);
    if (before === after) return false;
    const key = fixture + ":" + field;
    const previous = this.facts.get(key);
    this.facts.delete(key);
    if (!this.facts.size && !previous) this.since = now;
    // Do not bridge a visibility gap. Returning a toggle to its original
    // state cancels it, but an emptied cup still carries its observed peak.
    const old = previous?.row.after === before ? previous.row : null;
    const start = old ? old.before : before;
    if (start !== after || (consumable && old && old.peak > after)) {
      const row = {object:fixture, field, before:start, after,
        count:old ? Math.min(15,old.count+1) : 1, peak:Math.max(before,after,old?.peak ?? 0)};
      this.facts.set(key,{row, first:old ? previous.first : serial, last:serial});
    }
    if (this.facts.size > 4) this.facts.delete(this.facts.keys().next().value);
    this.last = now;
    if (!this.facts.size) this.clear();
    return true;
  }

  view(now) {
    this.expire(now);
    return Array.from(this.facts.values(), ({row}) => ({...row}));
  }

  ready(now) {
    this.expire(now);
    if (!this.facts.size || now - this.last < SETTLE) return false;
    // Several fields from a single atomic write are still one observation.
    const revisions = new Set();
    for (const {first,last} of this.facts.values()) revisions.add(first).add(last);
    return revisions.size >= 2;
  }
}

// Sliding wall-clock limits survive restarts, midnight, and backwards clocks.
export function permitted(slots, now) {
  return Array.isArray(slots) && slots.every(t => Number.isSafeInteger(t) && t >= 0 && now-t >= GAP)
    && slots.filter(t => now-t < 3600).length < CAP;
}
