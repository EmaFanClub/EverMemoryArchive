import { Scene } from "./scene.mjs";
import { installedLibrary } from "./reading-habitat.mjs";

const clock=()=>Date.now()/1000;

// Mounted once in WorldHub. Each opened archive has one simulation. The
// host checkpoint is the commit point; losing IPC discards unacknowledged
// frames. No file watching, model calls, conversation or role clocks here.
export class HD0World {
  #homes = new Map();
  #closed = false;

  constructor(publish) { this.publish = publish; }
  start() { return this; }
  setupStatus() { return {configured:true,connection:"ready"}; }
  interact() { throw Error("Use the bound HD0 port"); }

  async request(id, command) {
    if (this.#closed) throw Error("HD0 disconnected");
    const op = command.op;
    if (op === "open") {
      if (this.#homes.has(id) || [...this.#homes.values()].some(e=>e.home===command.home)) throw Error("busy");
      const now = clock();
      const entry = {home:command.home,busy:true,last:performance.now()};
      this.#homes.set(id,entry);
      try {
        const library=installedLibrary(command.home,command.saved);
        const body = await Scene.open(command.home,now,command.saved,
          library && {library,book:library.book,fetch:globalThis.fetch});
        if (this.#homes.get(id)!==entry) throw Error("HD0 disconnected");
        entry.body = body;
        entry.busy = false;
        this.#arm(id,entry);
        return {frame:body.frame(now)};
      } catch (e) {
        this.#remove(id);
        throw e;
      }
    }
    const entry = this.#homes.get(id);
    if (op==="close") { this.#remove(id); return {}; }
    if (!entry?.body) throw Error("HD0 disconnected");
    if (entry.busy) throw Error("busy");
    entry.busy = true;
    clearTimeout(entry.timer);
    const body=entry.body, now=clock();
    let changed;
    try {
      changed=this.#advance(entry,now);
      const value = await body.execute(command,now,clock);
      return {value,frame:body.frame(now)};
    } catch (error) {
      // A rejected choice cannot swallow a completion that preceded it.
      if (changed) await this.publish(id,body.frame(now));
      throw error;
    } finally {
      entry.busy = false;
      if (this.#homes.get(id)===entry) this.#arm(id,entry);
    }
  }

  #advance(entry,now) {
    const t=performance.now(), elapsed=(t-entry.last)/1000;
    entry.last=t;
    return entry.body.advance(now,elapsed);
  }

  // Only physical work needs a timer. Reading or brewing continues even if
  // the actor is reasoning, the model is offline, or no Room is connected.
  #arm(id,entry) {
    clearTimeout(entry.timer);
    const {dwelling,activity,r}=entry.body;
    const delay=dwelling.current ? dwelling.current.end*1000-Date.now()
      : activity==="reading"&&!r.end ? 1000 : null;
    if (delay===null) return;
    entry.timer=setTimeout(async () => {
      if (this.#homes.get(id)!==entry) return;
      const now=clock();
      try {
        if (this.#advance(entry,now))
          await this.publish(id,entry.body.frame(now));
        if (this.#homes.get(id)===entry && !entry.busy) this.#arm(id,entry);
      } catch {
        if (this.#homes.get(id)!==entry) return;
        this.#remove(id);
        // The rest of the Hub may still be live. Retire this actor only.
        try { await this.publish(id,null); } catch { /* IPC already closed */ }
      }
    },Math.max(1,delay));
    entry.timer.unref();
  }

  #remove(id) {
    const entry=this.#homes.get(id);
    this.#homes.delete(id);
    clearTimeout(entry?.timer);
  }

  dispose() {
    this.#closed = true;
    for (const id of this.#homes.keys()) this.#remove(id);
  }
}
