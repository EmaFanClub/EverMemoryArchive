/** Unix seconds. A physical lease only ends on a World receipt. */
export interface AttentionState {
  now:number;
  next:number;
  occupied?:boolean;
  blocked?:boolean;
  foreground?:boolean;
  backoff?:boolean;
  /** @deprecated A previous call no longer delays a new observation. */
  lastCall?:number;
  slots:readonly number[];
  change?:{at:number; expiresAt:number};
}

export function attentionDue(s:AttentionState) {
  if (s.blocked || s.foreground) return {at:Infinity,trigger:"idle" as const};
  const timer={at:s.occupied ? Infinity : s.next,trigger:"timer" as const};
  const {now,change,slots}=s;
  // A regular turn can absorb changes only while the whole snapshot survives.
  if (s.backoff || !change || !(now<change.expiresAt) || timer.at<change.expiresAt ||
      !Number.isFinite(change.at) || !Array.isArray(slots) ||
      !slots.every(t=>Number.isSafeInteger(t) && t>=0)) return timer;
  // The fourth most recent admission is a spending bound, not a cadence.
  const [,,,fourth=-Infinity]=[...slots].sort((a,b)=>b-a);
  const at=Math.max(now,change.at,fourth+3600);
  if (!(at<timer.at)) return timer;
  // A newer cause can survive the expiry of the oldest part. Recheck, don't buy.
  if (at>=change.expiresAt) return {at:change.expiresAt,trigger:"idle" as const};
  return {at,trigger:"ambient" as const};
}

export function resumeAttention(now:number, previous?:{next:number; pending:boolean}) {
  if (!previous) return Math.floor(now)+5;
  if (!Number.isSafeInteger(previous.next) || previous.next<0) throw TypeError("invalid alarm");
  return Math.max(previous.next,Math.floor(now)+(previous.pending ? 300 : 2));
}

// No recipient here: quiet hours and permission to post belong to delivery.
type Cadence = Pick<import("../config-types.js").EmaPersonaActivityConfig,
  "minWakeMinutes" | "maxWakeMinutes" | "heartbeatIntervalMinutes">;

export function idleDeadline(now: number, cadence: Cadence = {}, sample = Math.random()) {
  const {minWakeMinutes: min, maxWakeMinutes: max, heartbeatIntervalMinutes: period} = cadence;
  const legacy = min === undefined && max === undefined ? period : undefined;
  const from = legacy ? Math.max(15, Math.round(legacy * .8)) : min ?? Math.min(120, max ?? 120);
  const to = legacy ? Math.max(from, Math.min(1440, Math.round(legacy * 2.5))) : max ?? Math.max(240, from);
  return Math.floor(now) + 60 * Math.round(from + (to - from) * sample);
}

export function attentionDeadline(now:number,idle:number|((now:number)=>number),end?:number,reading?:number) {
  const wake=Number.isFinite(end) ? end! : reading && Number.isSafeInteger(reading) ? Math.floor(now)+reading :
    typeof idle==="function" ? idle(now) : idle;
  return Math.max(Math.floor(now)+60,Math.ceil(wake));
}

export function pageDeadline(now:number,next:number,started:number) {
  return Math.max(started+60,Math.min(next,Math.floor(now)+1));
}

export function retryAttention(previous:number,f:{error:string; now:number; renew?:number; blocked?:boolean}) {
  if (f.renew) return {next:Math.floor(Math.max(f.renew,f.now))+2,
    stage:"budget",errors:previous,fault:"budget_limit"};
  const delay=Math.min(6*3600,300*2**previous);
  return {next:Math.floor(f.now)+delay,stage:f.blocked?"blocked":"deferred",errors:previous+1,fault:f.error};
}
