/** One actor, one next opportunity. All times are Unix seconds. An already
 * admitted foreground turn takes precedence; a physical lease ends by World
 * receipt, never by our estimate. Perception stays live while thinking. */
export interface AttentionState {
  now:number;
  next:number;
  occupied?:boolean;
  blocked?:boolean;
  foreground?:boolean;
  backoff?:boolean;
  lastCall:number;
  slots:readonly number[];
  changedAt?:number;
}

export function attentionDue(s:AttentionState) {
  if (s.blocked || s.foreground) return {at:Infinity, trigger:"idle" as const};
  const planned = {at:s.occupied ? Infinity : s.next, trigger:"timer" as const};
  const brief = Math.max(s.lastCall + 15, s.changedAt ?? Infinity);
  // Existing short-interruption budget. Keep the facts for the next ordinary
  // turn instead of discarding them because a separate interruption is costly.
  if (s.backoff || !Number.isFinite(brief) || s.next - Math.max(brief,s.now) < 45 ||
      !permitted(s.slots,Math.max(brief,s.now))) return planned;
  return {at:brief, trigger:"ambient" as const};
}

export function permitted(slots:readonly number[], now:number) {
  return Array.isArray(slots) && slots.every(t => Number.isSafeInteger(t) && t>=0 && now-t>=180)
    && slots.filter(t => now-t<3600).length<4;
}

export function resumeAttention(now: number, previous?: {next: number; pending: boolean}): number {
  if (!previous) return Math.floor(now) + 5;
  if (!Number.isSafeInteger(previous.next) || previous.next < 0) throw TypeError("invalid alarm");
  return Math.max(previous.next, Math.floor(now) + (previous.pending ? 300 : 2));
}

/** Long-running work and page turns are signalled by the World. With
 * nothing in flight, reuse the resident's own configured wake band. */
export function attentionDeadline(now: number, idle: number, end?: number, reading?: number) {
  const earliest = Math.floor(now) + 60;
  if (Number.isFinite(end)) return Math.max(earliest, Math.ceil(end!));
  if (reading && Number.isSafeInteger(reading)) return Math.max(earliest, Math.floor(now) + reading);
  return Math.max(earliest, Math.ceil(idle));
}

export function pageDeadline(now: number, next: number, last: number) {
  return Math.max(last + 60, Math.min(next, Math.floor(now) + 1));
}

export function retryAttention(previous:number, f:{error:string; now:number; renew?:number; blocked?:boolean}) {
  if (f.renew) return { next: Math.floor(f.renew) + 2, stage: "budget", errors: previous, fault: "budget_limit" };
  const errors = previous + 1;
  // No connector may increase retry frequency after repeated outages.
  const cap = 6 * 3600;
  return { stage: f.blocked ? "blocked" : "deferred", errors, fault: f.error,
    next: Math.floor(f.now) + Math.min(cap, 300 * 2 ** Math.min(7, errors - 1)) };
}
