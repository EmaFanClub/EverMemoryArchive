export type Slot = 0 | 1;
export type Pair<T> = [T, T];
export interface GroundPoint {
  x: number;
  z: number;
}

// Identity only: never a pose, slot number, projected body or network token.
// Only pose-frame can mint this from the original simulation object.
declare const ownerKey: unique symbol;
export type MotionOwner = { readonly [ownerKey]: true };

export interface BodySample extends GroundPoint {
  speed: number;
  yaw: number;
  lift?: (GroundPoint & { low: number; high: number; up: boolean; u: number }) | null;
}

export interface MotionSample {
  readonly slot: Slot;
  readonly owner: MotionOwner;
  readonly body: Readonly<BodySample>;
  readonly now: number;
  readonly seated: boolean;
  readonly feetLocked: boolean;
}
