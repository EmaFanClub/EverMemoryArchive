import {
  pairScore,
  type PairAction,
  type PairMotive,
  type PairEffect,
  type PairProof,
} from "./pair-scores.js";
import {
  solvePairPose,
  pairLandmarks,
  type PairPose,
  type PairSpace,
  type PairPoint,
} from "./pair-body.js";

export type PairIntention = {
  motive: PairMotive;
  initiator: "actor" | "partner";
  recipient: "actor" | "partner";
};
type Receipt = { ticket: string; at: number };
export type PairObservation = {
  /** Fresh per tick, scoped to the selected participant, rig, activity and room. */
  tracked: boolean;
  allowed: boolean;
  stop?: boolean;
  /** Revoke these immediately on retreat or change of mind. */
  accepted?: string;
  /** Independent observation, never inferred from a command or timer. */
  proof?:
    | (Receipt & { kind: Exclude<PairProof, "both-arms"> })
    | (Receipt & { kind: "both-arms"; left: boolean; right: boolean });
  applied?: Receipt & { effect: PairEffect };
  neutral?: Receipt;
};
export type PairPhase =
  "offer" | "enter" | "verify" | "commit" | "hold" | "release" | "reset" | "done";
export type PairFrame = {
  id: PairAction;
  ticket: string;
  phase: PairPhase;
  pose: PairPose;
  progress: number;
  release: number;
  /** A request exactly once. The owner must check its own revision and permissions. */
  request?: PairEffect;
  applied: boolean;
  observed: boolean;
  reason:
    "finished" | "stopped" | "unavailable" | "withdrawn" | "timeout" | "clock" | "lost" | null;
};
export type PairConfig = PairSpace & {
  /** Unique per attempt. A ticket correlates samples, never grants permission. */
  run?: string;
  intention?: Partial<PairIntention>;
};
const clamp = (t: number) => Math.min(1, Math.max(0, t));

/** One interruptible score. The owner serialises performances until neutral is observed. */
export function createPairPerformance(id: PairAction, config: PairConfig) {
  const rig = structuredClone(config);
  const score = pairScore(id);
  pairLandmarks(id, rig);
  const intention: PairIntention = {
    motive: score.motives[0]!,
    initiator: "actor",
    recipient: "partner",
    ...rig.intention,
  };
  if (!score.motives.includes(intention.motive)) throw new RangeError("unsupported motive");
  const ticket = [rig.run, id, globalThis.crypto.randomUUID()].filter(Boolean).join(":");
  const needsYes =
    score.proof === "palm" ||
    score.proof === "shoulder" ||
    score.proof === "both-arms" ||
    score.proof === "forehead" ||
    id === "W07";
  const quiet = intention.motive === "comfort" || intention.motive === "company";
  const softness = quiet ? 0.87 : intention.motive === "play" ? 0.12 : 0.44;
  const pace = quiet ? 1.13 : intention.motive === "celebrate" ? 0.9 : 1;
  const invite = intention.initiator === "partner" ? 0.12 : 0.24;
  const enter = score.enter * pace,
    hold = score.hold * (intention.recipient === "actor" ? 1.14 : 1),
    exit = score.exit;
  let phase: PairPhase = "offer",
    last: number | undefined,
    since = 0,
    progress = 0,
    release = 0;
  let reason: PairFrame["reason"] = null,
    observed = false,
    applied = false;
  // Preflight the final contact against this attempt's immutable anchor snapshot.
  // A bad or distant target can't be turned into success by an echo.
  const target = inspectPairPose(id, rig, solvePairPose(id, rig, { reach: 1 }));
  const reachable = target.miss <= 0.02 && target.residual <= 0.006;
  function change(next: PairPhase, now: number) {
    phase = next;
    since = now;
  }
  function stop(why: PairFrame["reason"], now: number) {
    reason = why;
    change("release", now);
  }
  function tick(seconds: number, input: PairObservation): PairFrame {
    const now = Number.isFinite(seconds) ? Math.max(last ?? seconds, seconds) : (last ?? 0);
    const discontinuity = seconds !== now || (last !== undefined && now - last > 0.34);
    if (last === undefined) since = now;
    last = now;
    const elapsed = now - since;
    const fresh = (s?: Receipt) =>
      !!s && s.ticket === ticket && s.at >= since && s.at <= now && now - s.at <= 0.2;
    const proof = input.proof;
    const seen =
      fresh(proof) &&
      proof?.kind === score.proof &&
      (proof.kind !== "both-arms" || (proof.left === true && proof.right === true));
    const available = input.tracked === true && input.allowed === true;
    const yes = !needsYes || input.accepted === ticket;
    let request: PairEffect | undefined;
    // An acknowledged world mutation survives an interruption on the same tick.
    // Never send a compensating event on release.
    if (
      phase === "commit" &&
      elapsed <= 0.92 &&
      input.applied?.effect === score.effect &&
      fresh(input.applied)
    ) {
      applied = true;
      observed = true;
    }
    if (phase === "release") {
      release = clamp(elapsed / exit);
      if (release >= 1) change("reset", now);
    } else if (phase === "reset") {
      if (input.tracked === true && fresh(input.neutral) && !discontinuity) change("done", now);
    } else if (phase !== "done") {
      if (input.stop) stop("stopped", now);
      else if (discontinuity) stop("clock", now);
      else if (!available || !reachable) stop("unavailable", now);
      else if (phase !== "offer" && !yes) stop("withdrawn", now);
      else if (phase === "offer") {
        if (elapsed >= 2.4) stop("timeout", now);
        else if (elapsed >= invite && yes) change("enter", now);
      } else if (phase === "enter") {
        progress = clamp(elapsed / enter);
        if (progress >= 1) change("verify", now);
      } else if (phase === "verify") {
        // Mirror replication of a non-contact invitation can lag beyond one second.
        const timeout = id === "P07" || id === "P19" ? 2.2 : 1.24;
        if (elapsed > timeout) stop("timeout", now);
        else if (seen) {
          if (score.effect) {
            request = score.effect;
            change("commit", now);
          } else {
            observed = true;
            change("hold", now);
          }
        }
      } else if (phase === "commit") {
        if (elapsed > 0.92) stop("timeout", now);
        else if (applied) change("hold", now);
      } else if (phase === "hold") {
        if (needsYes && !applied && !seen) stop("lost", now);
        else if (elapsed >= hold) stop("finished", now);
      }
    }
    const pose = solvePairPose(id, rig, {
      reach: progress,
      release,
      softness,
      applied,
      receiving: intention.recipient === "actor",
    });
    return {
      id,
      ticket,
      phase,
      pose,
      progress,
      release,
      ...(request ? { request } : {}),
      applied,
      observed,
      reason,
    };
  }
  return { ticket, intention: Object.freeze(intention), tick };
}

/** A lane for a single actor. An interrupted action also needs a positive neutral receipt. */
export function createPairLane() {
  let active: ReturnType<typeof createPairPerformance> | undefined;
  let frame: PairFrame | undefined;
  return {
    start(id: PairAction, config: PairConfig) {
      if (active) throw new Error("actor awaiting reset");
      active = createPairPerformance(id, config);
      frame = undefined;
      return active.ticket;
    },
    tick(seconds: number, input: PairObservation) {
      if (active) {
        frame = active.tick(seconds, input);
        if (frame.phase === "done") active = undefined;
      }
      return frame;
    },
  };
}

/** Geometric rehearsal only. Never use these diagnostics as live observations. */
export function inspectPairPose(id: PairAction, space: PairSpace, pose: PairPose) {
  const marks = pairLandmarks(id, space);
  const d = (a: PairPoint, b: PairPoint) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  const { left, right, leftLeg, rightLeg } = pose;
  const residual = Math.max(...[left, right, leftLeg, rightLeg].map((l) => l.error));
  const miss = (() => {
    switch (id) {
      case "P09":
      case "W07":
        return d(right.tip, marks.palm);
      case "P17":
        return d(right.base, marks.cheek);
      case "P20":
      case "P24":
        return Math.max(d(left.tip, marks.back[0]), d(right.tip, marks.back[1]));
      case "P28":
        return Math.max(
          d(pose.lips, marks.forehead),
          Math.abs(d(pose.chest, pose.eye) - space.actorEye * 0.211),
        );
      case "P31":
        return d(pose.pelvis, marks.seat);
      case "W13":
        return d(right.tip, marks.lamp);
      case "W04":
        return pose.book ? d(pose.book.position, marks.shelf) : Infinity;
      default:
        return 0;
    }
  })();
  return { miss, residual };
}
