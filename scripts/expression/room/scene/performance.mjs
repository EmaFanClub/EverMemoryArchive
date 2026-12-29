// One live performance per scene and channel. Keep callbacks and evidence
// outside the cloneable scene. A released owner cannot finish a later take.
const painted = new WeakSet();
export const wasShown = port => painted.has(port);

export function createPerformance() {
  const current = new WeakMap();
  const active = scene => current.get(scene);
  function start(scene, action, perform) {
    if (current.has(scene) || !perform()) return false;
    current.set(scene, action);
    return true;
  }
  function presented(scene, action) {
    if (active(scene) === action) painted.add(action.port);
  }
  // A real state change can finish without being seen. A purely expressive
  // action has no other effect: its own rendered pose must have been seen.
  function finish(scene, action, applied = wasShown(action.port)) {
    if (active(scene) !== action) return;
    current.delete(scene);
    if (applied) action.port.report("completed");
    else action.port.report("failed", "unconfirmed");
  }
  function interrupt(scene, reason, port) {
    const action = active(scene);
    if (!action || (port && action.port !== port)) return;
    current.delete(scene);
    action.cancel?.();
    action.port.report("cancelled", reason);
  }
  return { active, start, presented, finish, interrupt };
}
