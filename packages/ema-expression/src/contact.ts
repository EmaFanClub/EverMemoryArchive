/**
 * Reversible contact, independent of any clock, renderer or place.
 * One cursor lives on the action that owns the object, not on the avatar.
 * 'source' and 'destination' denote supports, not owners of a loan.
 * The world validates the source and the receiving support separately.
 */
export interface ContactPath {
  readonly seconds: number;
  /** Normalised interval in which the source and destination exchange load. */
  readonly lift: number;
  readonly land: number;
}

export type ContactCommand = "hold" | "continue" | "cancel";
export interface ContactCursor {
  readonly progress: number;
  readonly state: "moving" | "held" | "returning" | "settling" | "returned" | "arrived";
}

/** Single source of timing for the object, the carrier and the display.
 * A transfer runs in one direction for placement and in reverse for pickup.
 * A sheet is a hinged contact; both directions use the same clock. */
export const placePath: ContactPath = Object.freeze({ seconds: 1.42, lift: 0.1, land: 0.6 });
export const takePath: ContactPath = Object.freeze({
  seconds: placePath.seconds,
  lift: 1 - placePath.land,
  land: 1 - placePath.lift,
});
export const turnPath: ContactPath = Object.freeze({ seconds: 0.91, lift: 0.155, land: 0.845 });

export function sampleTransfer(progress: number, taking: boolean) {
  const t = taking ? 1 - progress : progress;
  const { travel } = contactFrame(placePath, t);
  // Support the far edge first. Slide out beneath it, guide the lip all
  // the way down, then leave. Reversing the motion places the fingertips
  // on the rim *before* the object can tip up.
  const withdraw = contactRamp(0.8, 1, t);
  return {
    travel,
    withdraw,
    slide: contactRamp(placePath.land, 0.665, t),
    guide: contactRamp(0.665, 0.737, t),
    tip: 1 - contactRamp(0.695, 0.8, t),
    reach: contactRamp(0, placePath.land, t) * (1 - withdraw),
  };
}

/** One hand keeps supporting the object. The other clears the lip, grips
 * the moving sheet over centre, releases and returns clear of the stack. */
export function sampleLeaf(t: number) {
  const { travel: fold } = contactFrame(turnPath, t);
  return {
    fold,
    follow: contactRamp(0.176, 0.28, t) * (1 - contactRamp(0.635, 0.826, t)),
    clearance:
      contactRamp(0.02, 0.185, t) * (1 - contactRamp(0.276, 0.37, t)) +
      contactRamp(0.536, 0.64, t) * (1 - contactRamp(0.822, 0.988, t)),
  };
}

export function startContact(): ContactCursor {
  return { progress: 0, state: "moving" };
}

export function contactRamp(a: number, b: number, t: number) {
  const k = Math.max(0, Math.min(1, (t - a) / (b - a)));
  return k * k * (3 - 2 * k);
}

export function contactFrame(path: ContactPath, progress: number) {
  const { lift, land, seconds } = path;
  if (!(
    seconds > 0 &&
    Number.isFinite(seconds) &&
    Number.isFinite(lift) &&
    Number.isFinite(land) &&
    0 < lift &&
    lift < land &&
    land < 1 &&
    Number.isFinite(progress) &&
    progress >= 0 &&
    progress <= 1
  ))
    throw RangeError("Invalid contact path");
  return {
    approach: contactRamp(0, lift, progress),
    travel: contactRamp(lift, land, progress),
    release: contactRamp(land, 1, progress),
    support: progress <= lift ? "source" : progress >= land ? "destination" : "carrier",
  } as const;
}

/**
 * Delta seconds only; paused wall time is never integrated. No callbacks,
 * implicit queue or timers. Checkpoints can cross JSON / renderer restarts.
 * Cancel before landing reverses the same path. After landing withdraw the
 * effector; never undo a handoff that has already physically taken place.
 * A terminal cursor is not itself a world receipt.
 */
export function advanceContact(
  path: ContactPath,
  cursor: ContactCursor,
  dt: number,
  command?: ContactCommand,
): ContactCursor {
  const { progress, state } = cursor;
  const frame = contactFrame(path, progress);
  if (state === "returned" || state === "arrived") return cursor;
  if (state !== "moving" && state !== "held" && state !== "returning" && state !== "settling")
    throw RangeError("Invalid contact cursor");
  let mode = state;
  if (state === "moving" || state === "held") {
    if (command === "hold") mode = "held";
    if (command === "continue") mode = "moving";
    if (command === "cancel") mode = frame.support === "destination" ? "settling" : "returning";
  }
  if (mode === "held" || !Number.isFinite(dt) || dt <= 0)
    return mode === state ? cursor : { progress, state: mode };
  const step = dt / path.seconds;
  if (mode === "returning")
    return progress <= step
      ? { progress: 0, state: "returned" }
      : { progress: progress - step, state: mode };
  return progress + step >= 1
    ? { progress: 1, state: "arrived" }
    : { progress: progress + step, state: mode };
}
