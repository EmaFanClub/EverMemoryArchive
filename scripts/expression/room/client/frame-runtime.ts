import type { FrameOps, FrameShot, FaultReporter } from "../contracts/frame.ts";
import type { FrameState } from "../contracts/world.ts";

// No imports from the simulator, renderer, DOM or network. A bad observer
// must not rewind a simulation, retry an effect or synthesize a receipt.
export function createFrameRuntime(notify: FaultReporter = () => {}) {
  const faults = new Map<string, number>();
  let stepFailures = 0,
    poseFailures = 0;
  function note(name: string) {
    const count = (faults.get(name) ?? 0) + 1;
    faults.set(name, count);
    // Never log frame payloads, coordinates, text, URLs or exception bodies.
    if (count === 1 || count % 300 === 0) {
      try {
        notify(name, count);
      } catch {
        /* even diagnostics are optional */
      }
    }
  }
  function optional<T>(name: string, work: () => T): T | undefined;
  function optional<T, F>(name: string, work: () => T, fallback: F): T | F;
  function optional<T, F>(name: string, work: () => T, fallback?: F): T | F | undefined {
    try {
      return work();
    } catch {
      note(name);
      return fallback;
    }
  }
  function restore<T extends object>(s: T, saved: T) {
    for (const k of Object.keys(s)) if (!Object.hasOwn(saved, k)) Reflect.deleteProperty(s, k);
    Object.assign(s, saved);
  }
  // Use only around synchronous state mutators, never network calls.
  function transaction<S extends FrameState>(name: string, s: S, work: () => undefined) {
    let before;
    const p = s.p,
      a = s.a;
    try {
      before = structuredClone(s);
      work();
      if (![s.now, s.p.x, s.p.z, s.a.x, s.a.z].every(Number.isFinite))
        throw Error("Invalid positions");
      return true;
    } catch {
      if (before) {
        // Preserve locomotion ownership on a rejected update.
        if (p && before.p) {
          restore(p, before.p);
          before.p = p;
        }
        if (a && before.a) {
          restore(a, before.a);
          before.a = a;
        }
        restore(s, before);
      }
      note(name);
      return false;
    }
  }
  function run<S extends FrameState, V, T extends FrameShot>(
    s: S,
    ops: FrameOps<S, V, T>,
  ): boolean {
    const synced = optional("sync", ops.sync, false) !== false;
    optional("hud", ops.hud);
    const stepped = transaction("simulation", s, ops.advance);
    stepFailures = stepped ? 0 : stepFailures + 1;
    const frame = optional("projection", ops.project, null);
    // Re-use the unprojected local simulation, not last frame's projected
    // interaction; a stale projection cannot confirm attention.
    const shot = optional("pose", () => ops.pose(frame ?? s), null);
    poseFailures = shot ? 0 : poseFailures + 1;
    if (shot) optional("scenery", () => ops.scenery(shot));
    optional("weather", ops.weather);
    optional("camera", ops.camera);
    const visible = optional("render", ops.paint, false);
    const receipt = shot?.attention;
    if (synced && stepped && frame && receipt && visible)
      optional("receipt", () => ops.receipt(receipt));
    optional("ui", ops.ui);
    // A broken optional module or WebGL context never replaces the rig.
    if (poseFailures === 3 || stepFailures === 3) optional("fallback", ops.fallback);
    return !!(stepped && frame && shot && visible);
  }
  return { run, note, optional, transaction, status: () => Object.fromEntries(faults) };
}
