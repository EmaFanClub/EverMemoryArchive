// Wall time and simulation time are deliberately unrelated. Keep at most
// one outstanding read, and drop cached projections after a stalled server.
export function roomFeed(api, changed, now = () => performance.now()) {
  let active = false,
    pending = false,
    queued,
    stamp = -Infinity,
    next = 0,
    frame = null,
    generation = 0;
  const clear = () => {
    frame = null;
    changed(null);
  };
  function sync() {
    const t = now();
    if (t - stamp > 8000 && frame) clear();
    if (!active || pending || t < next) return;
    const fields = queued;
    queued = null;
    pending = true;
    const id = ++generation;
    const started = t;
    const result = api("reality", fields ? { op: "request", fields } : { op: "read" });
    Promise.resolve(result)
      .then((r) => {
        if (id !== generation) return;
        if (now() - started > 8000 || !r?.connected) {
          clear();
          // Keep reading after reconnects/timeouts. Never repeat a permission request.
          next = now() + 5000;
          return;
        }
        stamp = now();
        frame = r;
        changed(r);
      })
      .catch(() => {
        if (id === generation) clear();
      })
      .finally(() => {
        if (id !== generation) return;
        pending = false;
        next = queued || fields ? 0 : Math.max(next,now() + 2000);
      });
  }
  return {
    tick: sync,
    start() {
      active = true;
      next = 0;
      sync();
    },
    request(fields) {
      active = true;
      queued = [...fields];
      next = 0;
      sync();
    },
    suspend() {
      active = false;
      generation++;
      pending = false;
      queued = null;
      next = 0;
      clear();
    },
    restore() {
      if (frame && now() - stamp <= 8000) changed(frame);
      else clear();
    },
  };
}
