/** Unix seconds. A physical lease only ends on a World receipt. */
export interface AttentionState {
  now:number;
  next:number;
  occupied?:boolean;
  blocked?:boolean;
  foreground?:boolean;
  backoff?:boolean;
  retryable?:boolean;
  event?:"call"|"arrival"|"presence";
  busy?:boolean;
  slots?:readonly number[];
  change?:{ambient:boolean};
}

export function attentionDue(s:AttentionState) {
  if (s.blocked || s.foreground) return {at:Infinity,trigger:"idle" as const};
  const timer={at:s.occupied ? Infinity : s.next,trigger:"timer" as const};
  const {now,change,slots}=s;
  // A due observation absorbs the invitation. Only a direct call can
  // interrupt a retryable backoff; it doesn't reschedule the ordinary turn.
  if (timer.at<=now) return timer;
  if (s.event==="call" && (!s.backoff || s.retryable)) return {at:now,trigger:"call" as const};
  if (s.backoff || s.busy) return timer;
  if (s.event==="arrival") return {at:now,trigger:"visit" as const};
  if (change?.ambient!==true || !Array.isArray(slots) ||
      !slots.every(t=>Number.isSafeInteger(t) && t>=0)) return timer;
  // The fourth most recent admission is a spending bound, not a cadence.
  const [,,,fourth=-Infinity]=[...slots].sort((a,b)=>b-a);
  const at=Math.max(now,fourth+3600);
  if (!(at<timer.at)) return timer;
  return {at,trigger:"ambient" as const};
}

// A handoff and a live restore must accept the same checkpoint.
export function restorableClock(saved:{next?:unknown; pending?:unknown; errors?:unknown}):
  saved is {next:number; pending?:boolean; errors?:number} {
  const {next,pending=false,errors=0}=saved;
  return typeof pending==="boolean" && typeof next==="number" && Number.isFinite(next) && next>=0 &&
    typeof errors==="number" && Number.isSafeInteger(errors) && errors>=0;
}

export function resumeAttention(now:number, previous?:{next:number; pending:boolean}) {
  if (!previous) return Math.floor(now)+5;
  if (!Number.isSafeInteger(previous.next) || previous.next<0) throw TypeError("invalid alarm");
  return Math.max(previous.next,Math.floor(now)+(previous.pending ? 300 : 2));
}

// No recipient here: quiet hours and permission to post belong to delivery.
export interface Cadence {
  /** Minimum interval for an idle Actor observation, in minutes (default 120). */
  minWakeMinutes?: number;
  /** Maximum interval for an idle Actor observation, in minutes (default 240). */
  maxWakeMinutes?: number;
  /** Legacy cadence in minutes, used only when both interval bounds are omitted. */
  heartbeatIntervalMinutes?: number;
}

export function idleDeadline(now: number, cadence: Cadence = {}, sample = Math.random()) {
  const {minWakeMinutes: min, maxWakeMinutes: max, heartbeatIntervalMinutes: period} = cadence;
  const legacy = min === undefined && max === undefined ? period : undefined;
  const from = legacy ? Math.max(15, Math.round(legacy * .8)) : min ?? Math.min(120, max ?? 120);
  const to = legacy ? Math.max(from, Math.min(1440, Math.round(legacy * 2.5))) : max ?? Math.max(240, from);
  return Math.floor(now) + 60 * Math.round(from + (to - from) * sample);
}

export function attentionDeadline(now:number,idle:number|((now:number)=>number),end?:number,duration?:number) {
  const wake=Number.isFinite(end) ? end! : duration && Number.isSafeInteger(duration)
    ? Math.floor(now)+duration : typeof idle==="function" ? idle(now) : idle;
  return Math.max(Math.floor(now)+60,Math.ceil(wake));
}

/** A completed action can bring the existing alarm forward, never into its first minute. */
export function completedDeadline(since:number,now:number,next:number) {
  return Math.max(since+60,Math.min(next,Math.floor(now)+1));
}

export function retryAttention(previous:number,f:{error:string; now:number; renew?:number}) {
  if (f.renew) return {next:Math.floor(Math.max(f.renew,f.now))+2,
    stage:"budget",errors:previous,fault:"budget_limit"};
  const delay=Math.min(6*3600,300*2**previous);
  return {next:Math.floor(f.now)+delay,stage:"deferred",errors:previous+1,fault:f.error};
}
