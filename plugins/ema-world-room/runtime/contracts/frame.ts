import type { FrameState } from "./world.ts";
export type FaultReporter = (stage: string, count: number) => void;
export interface FrameShot {
  attention?: number | null;
}

// The transaction is synchronous. No effect or receipt can run inside a
// replayed simulation, and a missing projection must never count as seen.
export interface FrameOps<State extends FrameState, View, Shot extends FrameShot> {
  sync(): boolean | void;
  hud(): void;
  advance(): undefined; // unlike void this rejects async callbacks
  project(): View | null;
  pose(view: View | State): Shot | null;
  scenery(shot: Shot): void;
  weather(): void;
  camera(): void;
  paint(): boolean;
  receipt(id: number): void;
  ui(): void;
  fallback(): void;
}
