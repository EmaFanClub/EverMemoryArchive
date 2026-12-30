import { createRoomPage, type RoomPlace } from "../../../../packages/ema/src/worlds/room.ts";
import { isResidentFrame, type PageFrame, type ResidentFrame } from "../../../../packages/ema/src/worlds/room-wire.ts";
import type { HouseView, WorldFrame } from "../contracts/world.ts";
import { blocks, clear, hdZone } from "../scene/floor.mjs";
import { residentLabel } from "../scene/label.mjs";
import { openFeed } from "./http.ts";
import { visitSettings } from "./visit.mjs";

type View = Omit<Extract<PageFrame, { type: "view" }>, "type" | "revision">;
type Order = Extract<PageFrame, { type: "seat" | "use" }>;
type Use<T> = T extends { type: "use"; turn?: never } ? Omit<T, "type" | "id"> : never;
type Outcome = Extract<PageFrame, { type: "result"; turn: string }>;
type Used = Extract<ResidentFrame, { type: "used" }>;
type Offer = Extract<ResidentFrame, { type: "offer" }>;
type Near = "beside" | "near" | null;
type Scene = Pick<WorldFrame, "now" | "p" | "a" | "rehearsal"> & {
  house: HouseView & { visitorInput?: boolean; moving?: boolean; chatPending?: boolean; ask?: object };
  places?: { roles: readonly { seat?: string; slot?: number; want?: string; phase?: string; down: number }[] };
  night?: { slots?: readonly unknown[] };
};
type Actor = {
  surroundings(s: Scene): { activity?: string } | undefined;
  residentActions(s: Scene): readonly string[];
  residentSkill(s: Scene, action: string, id: string,
    end: (status: string, detail: unknown, shown: boolean) => void, signal: AbortSignal): boolean;
  endCompany(s: Scene): void;
};
type Page = {
  client: string;
  current(): { s?: Scene; ai?: Actor };
  synced(s: Scene): boolean;
  observe(frame: unknown): void;
  busy?(): boolean;
  closeStudio?(): void;
  toast(text: string): void;
  remark(line: {
    id: string; say: string; requested: boolean; voice: boolean; started: number;
    signal: AbortSignal; current(): boolean;
  }): boolean | Promise<boolean>;
};

const enabled = (name: string) => document.documentElement.hasAttribute("data-" + name);

// Replacement ends private interaction, not the public view. Only an
// explicit reconnect can replace a still-open read-only connection.
type Events = Pick<Parameters<typeof openFeed>[0], "connected" | "disconnected" | "receive" | "replaced">;
export function observeResident({ client, observe }: Pick<Page, "client" | "observe">, events?: Events) {
  let link: ReturnType<typeof openFeed> | undefined;
  let watching = false;
  function open() {
    if (!watching || document.hidden || link) return;
    observe({ status: "connecting" });
    link = openFeed({
      client, url: "encounter", observe,
      connected() { events?.connected(); },
      receive(frame) { events?.receive(frame); },
      replaced() { events?.replaced(); },
      disconnected(reason) {
        link = undefined;
        events?.disconnected(reason);
        observe({ status: "offline" });
      },
    });
  }
  function close() {
    if (!link) return;
    void link.close();
    link = undefined;
    events?.disconnected("closed");
    observe({ status: "off" });
  }
  function start() { watching = true; open(); }
  function stop() { watching = false; close(); }
  addEventListener("pagehide", close);
  addEventListener("pageshow", open);
  addEventListener("online", open);
  document.addEventListener("visibilitychange", () => document.hidden ? close() : open());
  return {
    start, stop,
    retry() { if (link?.stream === null) close(); start(); },
    restart() { close(); start(); },
    get stream() { return link?.stream; },
    send(frame: PageFrame) {
      if (link?.send(frame)) return true;
      if (link?.stream) stop();
      return false;
    },
  };
}

const occluders = blocks.filter(block => Number(block[6]) >= .77);
function proximity({ p, a, places }: Scene): Near {
  const [me, her] = places?.roles ?? [];
  const d = Math.hypot(p.x - a.x, p.z - a.z);
  if (!Number.isFinite(d) || d > 1.55) return null;
  if ([me, her].every(r => r?.seat === "sofa" && (r.slot === 0 || r.slot === 1) &&
    r.down > .93 && r.phase === "idle") && me.slot !== her.slot) return "beside";
  const u: [number, number] = [p.x, p.z], v: [number, number] = [a.x, a.z];
  if (hdZone(u) !== hdZone(v) || !clear(u, v, occluders)) return null;
  const front = Math.sin(a.yaw) * (p.x - a.x) - Math.cos(a.yaw) * (p.z - a.z);
  return front > -.15 * d ? "near" : null;
}

export function contactView(ui: Page) {
  if (!enabled("together")) return null;
  const studio = enabled("studio-chat");
  const prefs = { studio, visit: studio && enabled("visit"), share: studio, chat: true, actions: true, busy: false };
  const page = createRoomPage();
  const pending = new Map<string, (reply?: Used) => void>();
  const drawing = new Set<() => void>();
  let painted: Scene | undefined;
  let last: { view: string; visitor: string; near: Near; share: boolean; busy: boolean } | undefined;
  let serial = 0;
  const id = () => String(++serial);
  const live = (s?: Scene): s is Scene => !!s?.house && !s.house.local && !s.rehearsal &&
    !document.hidden && document.hasFocus() && ui.synced(s);
  const online = () => !!feed.stream && painted === ui.current().s && live(painted);

  const feed = observeResident(ui, {
    receive, connected: status,
    disconnected: release, replaced: () => release("replaced"),
  });
  const changed = visitSettings(document, prefs, {
    enter, leave, retry: feed.retry,
    sample(key: string) {
      if (key === "share" && !prefs.share) ui.closeStudio?.();
      if (key === "actions" && !prefs.actions) {
        stopLooking();
        checkDrawings();
      }
      sample();
    },
  });

  function status(reason?: string) {
    const at = last?.near === "beside" ? "seat" : last?.near ?? "room";
    changed({ online: online(), here: !!last, reading: { at, share: last?.share, busy: last?.busy } }, reason);
  }
  function checkDrawings() {
    for (const check of drawing) check();
  }

  function sample(entering = false) {
    const { s, ai } = ui.current();
    if ((!last && !entering) || !ai || !s || !online()) return;
    const near = proximity(s), me = s.places?.roles[0], h = s.house;
    const place: RoomPlace = near === "beside" ? { kind: "adjacent", seat: me?.slot === 0 ? "sofaWindow" : "sofaInner" }
      : { kind: near ?? "same" };
    const sharing = prefs.share && enabled(near ? "attune" : "life-link");
    const activity = ai.surroundings?.(s)?.activity;
    const busy = !!(prefs.busy || ui.busy?.() || h.chatPending || h.ask || s.night?.slots?.[0] ||
      activity && ["nap", "sleep", "wash", "groom"].includes(activity));
    const moving = h.moving || s.p.speed > .045;
    const visitor = [me?.seat, me?.slot, me?.want, me?.phase, moving].join("/");
    const observation: View = {
      place, sharing, listening: prefs.chat, busy,
      actions: prefs.actions && near && !moving ? ai.residentActions?.(s) ?? [] : [],
      ...(sharing && activity && { activity }),
      ...(sharing && near && enabled("sky-link") && { sky: true }),
    };
    const moved = last?.visitor !== visitor;
    const view = JSON.stringify(observation);
    if (!moved && last?.view === view) return;
    if (last?.view !== view || observation.actions.length) {
      const update = page.update(observation, place, moved);
      if (!feed.send({ type: "view", ...update, place, sky: observation.sky })) return;
    }
    last = { view, visitor, near, share: sharing, busy };
    checkDrawings();
    if (moved || busy) stopLooking();
    status();
  }

  function enter() {
    if (prefs.visit && !last) sample(true);
  }
  function release(reason?: string) {
    const s = painted;
    page.leave();
    last = undefined;
    if (reason !== undefined) painted = undefined;
    for (const finish of pending.values()) finish();
    pending.clear();
    checkDrawings();
    stopLooking();
    if (s?.house) {
      delete s.house.visitorInput;
      delete s.house.settling;
      if (s === ui.current().s) ui.current().ai?.endCompany?.(s);
    }
    status(reason);
  }
  function leave() {
    if (last) feed.send({ type: "leave" });
    release();
  }
  function call() {
    sample();
    if (!online()) return ui.toast("实况尚未同步 · 没有呼唤");
    const request = { id: id(), text: residentLabel + "？" };
    if (!feed.send({ type: "call", ...request })) return ui.toast("当前无法呼唤 · 没有自动重发");
    page.call(request);
    checkDrawings();
    ui.toast("已呼唤" + residentLabel);
    return request.id;
  }

  // The pose lives in the cloneable scene. Only a successful paint can
  // resolve this promise positively; elapsed animation time just retires it.
  let gaze: { s: Scene; pose: NonNullable<HouseView["attention"]>; finish(shown: boolean): void } | undefined;
  function stopLooking(relax = false) {
    if (!gaze) return;
    const { s, pose, finish } = gaze;
    gaze = undefined;
    if (s.house.attention === pose) {
      delete s.house.attention;
      if (relax && pose.kind === "listen") s.house.settling = { id: pose.id, at: s.now };
    }
    finish(false);
  }
  function rendered(id: number) {
    if (gaze && gaze.pose.id === id && gaze.s.house.attention === gaze.pose && online()) gaze.finish(true);
  }
  function present(offer: Offer, s: Scene, signal: AbortSignal, current: () => boolean): boolean | Promise<boolean> {
    if (offer.kind === "say") return ui.remark({
      id: "encounter:" + offer.id, say: offer.text, voice: offer.voice === true,
      requested: offer.replyTo !== undefined, started: performance.now(), signal, current,
    });
    const { action, id } = offer;
    if (action === "glance" || action === "listen") {
      stopLooking();
      const pose: HouseView["attention"] = { kind: action, id: Number(id), start: s.now, duration: action === "listen" ? 4 : 1.6 };
      delete s.house.settling;
      s.house.attention = pose;
      return new Promise(resolve => {
        const abort = () => stopLooking();
        signal.addEventListener("abort", abort, { once: true });
        gaze = { s, pose, finish(shown) { signal.removeEventListener("abort", abort); resolve(shown); } };
      });
    }
    return new Promise(resolve => {
      const end = (status: string, _: unknown, shown: boolean) => resolve(status === "completed" && shown === true);
      if (!ui.current().ai?.residentSkill?.(s, action, id, end, signal)) resolve(false);
    });
  }

  async function draw(offer: Offer) {
    sample();
    const s = painted, stream = feed.stream, visitor = last?.visitor;
    const controller = new AbortController();
    const { signal } = controller;
    // Once a skill owns the body its own motion can remove it from the menu.
    // Only the visitor can still withdraw that permission or leave their spot.
    const current = () => !signal.aborted && s === painted && online() &&
      (offer.kind === "say" ? page.allows(offer) :
        prefs.actions && !!last && !last.busy && last.visitor === visitor);
    const check = () => { if (!current()) controller.abort(); };
    let shown = false;
    if (s && online() && page.allows(offer)) {
      drawing.add(check);
      try { shown = await present(offer, s, signal, current); }
      catch { shown = false; }
      finally { drawing.delete(check); }
    }
    if (!stream || stream !== feed.stream) return;
    feed.send({ type: "result", ...page.report(offer, shown === true && current()) });
  }

  function receive(frame: unknown) {
    if (!isResidentFrame(frame)) return;
    if (frame.type === "offer") return void draw(frame);
    pending.get(frame.id)?.(frame);
    pending.delete(frame.id);
  }
  function order(frame: Order) {
    sample();
    return new Promise<Used | undefined>(resolve => {
      if (online() && feed.send(frame)) pending.set(frame.id, resolve);
      else resolve(undefined);
    });
  }
  function frame(visible = true) {
    const { s } = ui.current();
    const input = s?.house?.visitorInput;
    if (input && s) delete s.house.visitorInput;
    if (!visible || !live(s) || painted && s !== painted) {
      if (painted) feed.restart();
      return;
    }
    if (!feed.stream) return;
    if (!painted) { painted = s; status(); }
    if (input && !last) enter();
    else sample();
    if (gaze) {
      if (s.house.attention !== gaze.pose) stopLooking();
      else if (s.now >= gaze.pose.start + gaze.pose.duration) stopLooking(true);
    }
  }

  addEventListener("blur", () => { if (feed.stream) feed.stop(); });
  addEventListener("focus", feed.start);
  feed.start();

  return {
    feed, frame, rendered, sample, enter, call, reset: feed.restart,
    get near() { return last?.share && online() ? last.near : null; },
    get sharing() { return prefs.share; },
    get stream() { return online() ? feed.stream : undefined; },
    use: (request: Use<Order>) => order({ type: "use", id: id(), ...request }),
    seat: (request: Extract<Order, { type: "seat" }>["request"]) => order({ type: "seat", id: id(), request }),
    activate: (turn: string) => order({ type: "use", id: id(), turn }),
    outcome: (turn: string, status: string, detail?: Outcome["detail"]) => feed.send({ type: "result", turn, status, detail }),
  };
}
