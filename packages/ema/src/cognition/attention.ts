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
  change?:{ at:number; expiresAt:number };
}

export function attentionDue(s:AttentionState) {
  if (s.blocked || s.foreground) return {at:Infinity, trigger:"idle" as const};
  const planned = {at:s.occupied ? Infinity : s.next, trigger:"timer" as const};
  const {change,slots}=s;
  // Merge only if this observation will still be available at the ordinary turn.
  if (s.backoff || !change || !Number.isFinite(change.at) || !(s.now<change.expiresAt) ||
      planned.at<change.expiresAt || !Array.isArray(slots) ||
      !slots.every(t=>Number.isSafeInteger(t) && t>=0)) return planned;
  // One deadline, including both rolling limits. An expiring part of the
  // snapshot can leave a newer cause; re-sample before spending anything.
  const [last,,,fourth]=[...slots].sort((a,b)=>b-a);
  const at=Math.max(s.now,change.at,s.lastCall+15,(last??-Infinity)+180,(fourth??-Infinity)+3600);
  if (!Number.isFinite(at) || at>=planned.at) return planned;
  if (at>=change.expiresAt) return {at:change.expiresAt,trigger:"idle" as const};
  return {at,trigger:"ambient" as const};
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
  if (f.renew) return { next: Math.floor(Math.max(f.renew,f.now)) + 2,
    stage: "budget", errors: previous, fault: "budget_limit" };
  const errors = previous + 1;
  // No connector may increase retry frequency after repeated outages.
  const cap = 6 * 3600;
  return { stage: f.blocked ? "blocked" : "deferred", errors, fault: f.error,
    next: Math.floor(f.now) + Math.min(cap, 300 * 2 ** Math.min(7, errors - 1)) };
}
