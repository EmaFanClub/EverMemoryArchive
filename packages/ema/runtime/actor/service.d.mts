import type { ActorBinding } from "../../dist/cognition/actor-turn.js";
import type { WorldObservation } from "./managed.mjs";
import type { AutonomousMemory, Notebook } from "./memory.mjs";

type Clock = () => number;
export type ActorReport = {
  activity?: string;
  activityLabel?: string;
  nextAt: number;
  attention: "ready" | "deciding" | "deferred";
  reason?: string;
};
export type ActorAnswer = { speech?: string; note?: string };
export interface ActorOptions {
  binding?: ActorBinding & { resident?: boolean };
  residence?: string | null;
  active?(): boolean;
  report?(status: ActorReport): void;
  observe(view: WorldObservation): Promise<ActorAnswer | void>;
  idleUntil?(now: number): number;
  clock?: Clock;
  memory?: AutonomousMemory | null;
}
export interface ActorChannel {
  audience: NonNullable<WorldObservation["recipient"]>["current"];
  offers(owner: ActorLoop, now: number): readonly { via: string; label: string }[];
  accepts(text: string): boolean;
  start(owner: ActorLoop, via: string, text: string, revision: number | undefined, now: number): Promise<boolean | undefined>;
}

export function restorableClock(saved: {next?: unknown; pending?: unknown; errors?: unknown}): boolean;

/** Local host boundary. Times and deadlines are Unix seconds. */
export class ActorLoop {
  static open(home: string, now: number | undefined, options: ActorOptions): Promise<ActorLoop>;
  protected constructor(home: string, now: number, options: ActorOptions,
    lease: ReturnType<typeof import("../../dist/archive-writer.js").acquireArchiveWriter>);
  readonly home: string;
  readonly binding?: ActorOptions["binding"];
  readonly clock: Clock;
  readonly working: boolean;
  readonly pause: boolean;
  readonly backoff: boolean;
  readonly alarm?: number;
  next: number;
  lineAttempt: number;
  channel: ActorChannel | null;
  live(): boolean;
  start(fail: (reason: string) => void): void;
  input(ref: string, stage: string): void;
  hear(world: string, valid: () => boolean): () => boolean;
  record(receipt: Parameters<Notebook["record"]>[0]): void;
  emit(now: number, activity?: string, activityLabel?: string): void;
  persist(): void;
  step(now: number, clock?: Clock): Promise<void>;
  close(): Promise<void>;
}
