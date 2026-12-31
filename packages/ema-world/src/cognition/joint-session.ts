/**
 * Participation outlives the receipt for entering an activity. A world supplies
 * the already confirmed members and its exact, local activity instance. This
 * reducer does not issue invitations, choose actions or schedule work.
 */
export type JointSession<W extends object> = Readonly<{
  witness: W;
  members: readonly string[];
  phase: "joining" | "joined" | "leaving" | "ended";
}>;

export function beginJoint<W extends object>(witness: W, confirmed: readonly string[]): JointSession<W> {
  const members = [...new Set(confirmed)];
  if (!witness || members.length < 2 || members.some(id => !id.trim()))
    throw new TypeError("A joint session needs a witness and distinct confirmed participants");
  return { witness, members, phase: "joining" };
}

type Event = { type: "arrived" | "superseded" | "departed" } | { type: "withdraw"; member: string };

/** Delayed callbacks cannot close a replacement activity, or revive a withdrawal.
 * Departure is acknowledged separately so the world can unwind physical support. */
export function advanceJoint<W extends object>(
  current: JointSession<W>, witness: W, event: Event,
): JointSession<W> {
  if (current.witness !== witness || current.phase === "ended") return current;
  if (event.type === "departed") return { ...current, phase: "ended" };
  if (current.phase === "leaving") return current;
  if (event.type === "arrived")
    return current.phase === "joining" ? { ...current, phase: "joined" } : current;
  if (event.type === "withdraw" && !current.members.includes(event.member)) return current;
  return { ...current, phase: "leaving" };
}

/**
 * A world owns its schedule. One current leg per participant, not a queue of
 * activities to resume. An issued leg is a capability for this exact revision.
 * Adapters supply member ids, exclusive resources and evidence of arrival;
 * neither a future intent nor an animation timer is evidence.
 */
export type ActivityLeg = {
  actor: string;
  journey: number;
  revision: number;
  target: string;
  claims: readonly string[];
  phase: "travelling" | "ready";
};
export type ActivitySchedule = { epoch: number; lanes: ActivityLeg[]; closed: {actor: string; through: number}[] };
export function activitySchedule(): ActivitySchedule { return {epoch: 0, lanes: [], closed: []}; }
export function openJourney(s: ActivitySchedule): number { return ++s.epoch; }

export function assignActivity(s: ActivitySchedule, journey: number, actor: string,
  target: string, claims: readonly string[] = []): ActivityLeg | undefined {
  if (!Number.isSafeInteger(journey) || journey <= 0 || journey > s.epoch || !actor || !target) return;
  // At most one cancellation fence per participant; no retained history of tasks.
  if (s.closed?.some(c => c.actor === actor && c.through >= journey)) return;
  const current = s.lanes.find(q => q.actor === actor);
  if (current && current.journey > journey) return;
  if (s.lanes.some(q => q.actor !== actor && q.claims.some(c => claims.includes(c)))) return;
  if (current?.journey === journey && current.target === target && current.phase === "travelling" &&
      current.claims.length === claims.length && current.claims.every(c => claims.includes(c))) return current;
  const leg: ActivityLeg = { actor, target, journey, revision: ++s.epoch,
    claims: [...new Set(claims)], phase: "travelling" };
  if (current) s.lanes[s.lanes.indexOf(current)] = leg;
  else s.lanes.push(leg);
  return leg;
}
export function currentLeg(s: ActivitySchedule, journey: number, actor: string) {
  return s.lanes.find(q => q.actor === actor && q.journey === journey);
}
export function arriveAt(s: ActivitySchedule, leg: ActivityLeg, actual: string): boolean {
  const active = currentLeg(s, leg.journey, leg.actor);
  if (!active || active.revision !== leg.revision || active.target !== actual) return false;
  active.phase = "ready";
  return true;
}
export function retireActivity(s: ActivitySchedule, journey: number, actor?: string): ActivityLeg[] {
  const old = s.lanes.filter(q => q.journey === journey && (actor == null || q.actor === actor));
  for (const leg of old) {
    const fence = (s.closed ??= []).find(c => c.actor === leg.actor);
    if (fence) fence.through = Math.max(fence.through, journey);
    else s.closed.push({actor: leg.actor, through: journey});
  }
  s.lanes = s.lanes.filter(q => !old.includes(q));
  return old;
}

/** Collision test over a complete tick, not just its endpoints. A moving
 * actor may retreat from an existing overlap but never move deeper. A leader
 * can additionally reserve a polyline, releasing each part as it passes. */
type Point = readonly number[];
function closest(x: number, y: number, dx: number, dy: number): number {
  const t = Math.max(0, Math.min(1, -(x*dx + y*dy) / (dx*dx + dy*dy || 1)));
  return Math.hypot(x+t*dx, y+t*dy);
}
export function mayStep(from: Point, to: Point, otherFrom: Point, otherTo: Point,
  clearance: number, corridor: readonly Point[] = []): boolean {
  if (!(clearance > 0 && Number.isFinite(clearance))) return false;
  const x = from[0] - otherFrom[0], y = from[1] - otherFrom[1];
  const dx = to[0] - otherTo[0] - x, dy = to[1] - otherTo[1] - y;
  const before = Math.hypot(x,y);
  if (!(closest(x,y,dx,dy) >= Math.min(clearance, before) - 1e-8)) return false;
  if (before < clearance && Math.hypot(x+dx,y+dy) <= before && (dx || dy)) return false;
  let a = otherTo;
  for (const b of corridor) {
    const vx = b[0] - a[0], vy = b[1] - a[1];
    const start = closest(a[0]-from[0],a[1]-from[1],vx,vy);
    const end = closest(a[0]-to[0],a[1]-to[1],vx,vy);
    const bound = Math.min(start, clearance) - 1e-8;
    if (!(end >= bound)) return false;
    const ux = to[0] - from[0], uy = to[1] - from[1];
    const ax = a[0] - from[0], ay = a[1] - from[1];
    if (closest(ax, ay, -ux, -uy) < bound ||
        closest(ax+vx, ay+vy, -ux, -uy) < bound) return false;
    // Endpoint distances alone miss the case where two long segments cross.
    const det = ux*vy - uy*vx;
    if (det && bound > 0) {
      const t = (ax*vy - ay*vx) / det, u = (ax*uy - ay*ux) / det;
      if (t > 0 && t < 1 && u > 0 && u < 1) return false;
    }
    a = b;
  }
  return true;
}
