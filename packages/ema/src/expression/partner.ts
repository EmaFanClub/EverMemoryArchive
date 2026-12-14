/**
 * One partner-relative, interruptible gesture. The adapter must explicitly arm
 * this sampler. No identity, consent, intent or affect is inferred from a pose.
 * All times are monotonic milliseconds; all distances are proximity in [0,1].
 */
export interface PartnerProximity {
  near: number;
  bearing: number; // -1 left .. +1 right, relative to the performer
  left: number;
  right: number;
}
export interface PartnerFrame {
  phase: "idle" | "attend" | "notice" | "offer" | "release";
  reach: number;
  lookX: number;
  lookY: number;
}

const clip = (n: number, min = 0) => (Number.isFinite(n) ? Math.max(min, Math.min(n, 1)) : 0);
function easeTo(value: number, target: number, dt: number, tau: number) {
  const next = target + (value - target) * Math.exp(-dt / tau);
  return Math.abs(next - target) < 0.003 ? target : next;
}

export function createPartnerMotion() {
  let seen = false,
    offering = false;
  let together: number | undefined,
    since = 0,
    last: number | undefined;
  let rearm = true,
    withdrawn = -Infinity;
  let reach = 0,
    lookX = 0,
    lookY = 0;

  return function sample(now: number, input: PartnerProximity): PartnerFrame {
    const gap = last === undefined ? 0 : now - last;
    if (!Number.isFinite(now) || gap < 0 || gap > 750) {
      last = Number.isFinite(now) ? now : undefined;
      together = undefined;
      seen = offering = false;
      rearm = true;
      withdrawn = -Infinity;
      reach = lookX = lookY = 0;
      return { phase: "idle", reach, lookX, lookY };
    }
    const dt = gap;
    last = now;
    const near = clip(input.near);
    const both = Math.min(clip(input.left), clip(input.right));
    seen = near >= (seen ? 0.11 : 0.21);
    const hand = seen && Math.max(clip(input.left), clip(input.right)) >= 0.26;
    if (!seen || both < 0.24) rearm = true;
    if (offering && (!seen || both < 0.24 || now - since >= 2400)) {
      offering = false;
      withdrawn = now;
    }
    if (rearm && seen && both >= 0.42 && now - withdrawn >= 420) {
      if (together === undefined) together = now;
      if (now - together >= 200) {
        since = now;
        offering = true;
        rearm = false;
      }
    } else {
      together = undefined;
    }
    // Eyes lead. Changing course never requires completing a clip first.
    const aim = seen ? clip(input.bearing, -1) * 0.73 : 0;
    lookX = easeTo(lookX, aim, dt, 82);
    lookY = easeTo(lookY, !seen ? 0 : hand && !offering ? -0.47 : 0.23, dt, 100);
    reach = easeTo(reach, offering ? 0.58 + 0.34 * both : 0, dt, offering ? 185 : 103);
    const phase = offering
      ? "offer"
      : reach > 0.018 || now - withdrawn < 310
        ? "release"
        : hand
          ? "notice"
          : seen
            ? "attend"
            : "idle";
    return { phase, reach, lookX, lookY };
  };
}
