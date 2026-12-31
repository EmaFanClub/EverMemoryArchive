import {
  EMPTY, Subject, distinctUntilKeyChanged, endWith, expand, map, noop, of, scan, share, switchMap, tap, timer,
} from "rxjs";
import { hd0House, hd0Shared } from "./hd0-actions.ts";
import { readRoomFrame } from "./hd0-view.ts";
import type { actorFaults } from "@prism-shadow/ema-actor/cognition/trajectory-review.js";

const houseIds = hd0House.map(d => d.id), sharedIds = hd0Shared.map(d => d.id);
type View = {
  status: string; auth: boolean; activity: string; habitat: unknown; home: unknown;
  timing: { at: number; since: number; next: number; untilEnd: boolean; fault: string | null };
  refreshAt?: number; // Absolute milliseconds, local to the monitor.
};
type Frame = ReturnType<typeof readRoomFrame>;
type Revision = { key: string; seq: number; frame: Frame };

// Compare only the wire allowlist. The observation time dates a sample, not a change.
function revision(previous: Revision, frame: Frame): Revision {
  const timing = frame && "timing" in frame && typeof frame.timing === "object"
    ? { ...frame.timing, at: undefined } : undefined;
  const key = JSON.stringify(frame && { ...frame, timing });
  const seq = previous.seq + Number(key !== previous.key);
  return { key, seq, frame: frame && { ...frame, seq } };
}

export function roomWatch(read: (now: number) => View, clock: () => number, faults: typeof actorFaults) {
  const samples = new Subject<number>();
  const view = samples.pipe(map(read), share());
  function audience(monitor: boolean) {
    const project = ({ refreshAt, ...value }: View) => ({
      frame: readRoomFrame({ ...value, seq: 0, age: 0 }, monitor, houseIds, sharedIds, faults),
      refreshAt,
    });
    const current = view.pipe(map(project));
    const frames = monitor ? current.pipe(
      // Closing must cancel the pending timer, not wait for the inner stream to finish.
      endWith(null),
      switchMap(sample => sample ? of(sample).pipe(
        expand(({ frame, refreshAt }) => {
          if (!frame || !("home" in frame) || refreshAt === undefined || !Number.isFinite(refreshAt)) return EMPTY;
          const delay = Math.max(1, refreshAt - Math.trunc(clock() * 1000));
          return timer(delay).pipe(map(() => project(read(clock()))));
        }),
      ) : EMPTY),
    ) : current;
    return frames.pipe(
      map(sample => sample.frame),
      scan(revision, { key: "", seq: 0, frame: null }),
      share(),
      // A new viewer sees the current sample even if others already know its revision.
      distinctUntilKeyChanged("seq"),
      map(value => value.frame),
      endWith(null),
    );
  }
  const ordinary = audience(false), monitored = audience(true);
  return {
    publish(now: number) { samples.next(now); },
    close() { samples.complete(); },
    watch(now: number, listener: (frame: Frame) => void, monitor = true) {
      const frames = monitor === true ? monitored : ordinary;
      // A broken display ends only its own subscription.
      const sub = frames.pipe(tap(listener)).subscribe({ error: noop });
      samples.next(now);
      return () => sub.unsubscribe();
    },
  };
}
