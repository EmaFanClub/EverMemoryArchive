import { Subject, distinctUntilKeyChanged, endWith, finalize, map, noop, scan, share, tap } from "rxjs";
import { hd0House, hd0Shared } from "./hd0-actions.js";
import { readRoomFrame } from "./hd0-view.js";

const houseIds = hd0House.map(d => d.id), sharedIds = hd0Shared.map(d => d.id);
type View = {
  status: string; auth: boolean; activity: string; habitat: unknown; home: unknown;
  timing: { at: number; since: number; next: number; untilEnd: boolean; fault: string | null };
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

export function roomWatch(read: (now: number) => View, rearm: () => void) {
  const samples = new Subject<number>();
  const view = samples.pipe(map(read), finalize(rearm), share());
  const audience = (monitor: boolean) => view.pipe(
    map(value => readRoomFrame({ ...value, seq: 0, age: 0 }, monitor, houseIds, sharedIds)),
    scan(revision, { key: "", seq: 0, frame: null }),
    share(),
    // Each new viewer sees the current sample, even if its revision is already known to others.
    distinctUntilKeyChanged("seq"),
    map(value => value.frame),
    endWith(null),
  );
  const ordinary = audience(false), monitored = audience(true);
  return {
    get observed() { return samples.observed; },
    publish(now: number) { samples.next(now); },
    close() { samples.complete(); },
    watch(now: number, listener: (frame: Frame) => void, monitor = true) {
      const frames = monitor === true ? monitored : ordinary;
      // A broken display ends only its own subscription.
      const sub = frames.pipe(tap(listener)).subscribe({ error: noop });
      samples.next(now);
      rearm();
      return () => sub.unsubscribe();
    },
  };
}
