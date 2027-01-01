import type { RoomPeer, RoomSession } from "@prism-shadow/ema-world/scene";
import type { RoomCall, RoomPage, RoomPart, RoomPlace } from "./room.ts";
import type { ResidentInput, ResidentFrame } from "./room-wire.ts";

type OnShown = (shown: boolean, outcomes?: boolean) => void;
type Operation = Extract<ResidentInput, { type: "use" | "activate" | "seat" }>;
type Receipt<Fact> =
  | { ok: false; reason: string }
  | { ok: true; layout: number }
  | { ok: true; serial?: number; fact?: Fact };
type Resident<Fact> = {
  active(): boolean;
  at(): string;
  perform(request: ReturnType<typeof command>): Promise<Receipt<Fact>>;
  witness(fact?: Fact): void;
  changed(frame?: ResidentInput): void;
};

function command(frame: Operation) {
  if (frame.type === "seat") return { op: frame.type, ...frame.request };
  const { type: op, id, ...input } = frame;
  return { op, ...input };
}

function position(place: RoomPlace, at: string): RoomPlace {
  if (place.kind !== "adjacent" ||
      at === "sofaInner" && place.seat === "sofaWindow" ||
      at === "sofaWindow" && place.seat === "sofaInner") return place;
  return { kind: "same" };
}

// The resident owns one interactive page. Replacing that page also retires
// its unanswered offers; no renderer can acknowledge another page's work.
export function residentRoom<Fact extends object>(resident: Resident<Fact>) {
  let owner: { port: RoomPeer; offered: number } | undefined;
  let pending = new Map<string, OnShown>();
  let page: RoomPage | undefined;
  let place: RoomPlace | undefined;
  let shared: symbol | undefined;
  let nearby: symbol | undefined;
  let call: RoomCall | undefined;
  let arrival: { attempted: boolean } | undefined;

  function update(next?: RoomPage, at?: RoomPlace) {
    const arriving = !page && !call, before = nearby;
    page = next && (next.sharing || next.listening || at?.kind !== "same" && next.actions.length)
      ? next : undefined;
    if (at?.kind !== place?.kind || at?.kind === "adjacent" &&
        (place?.kind !== "adjacent" || at.seat !== place.seat)) place = at && { ...at };

    // Typing can block a performance without erasing a witnessed change.
    shared = page?.sharing ? shared ?? Symbol() : undefined;
    nearby = shared && at?.kind !== "same" ? nearby ?? Symbol() : undefined;
    if (!page && !call) arrival = undefined;
    else if (arriving && page && !page.busy) arrival = { attempted: false };
    if (before && !nearby) resident.witness();
  }

  function leave() {
    call = undefined;
    pending.clear();
    pending = new Map();
    update();
  }

  function close(reason?: string) {
    if (!owner) return;
    const { port } = owner;
    owner = undefined;
    leave();
    resident.changed();
    if (reason) port.close?.(reason);
  }

  function send(frame: ResidentFrame) {
    const target = owner;
    if (target && (!resident.active() || target.port.send(frame) === false) && owner === target) close("disconnected");
  }

  function capture() {
    if (!page && !call) return;
    const visit = pending, view = page, here = place, request = call, entry = arrival;
    // A room-wide view can survive coming closer, never the reverse.
    const observed = nearby ?? shared;
    const busy = view?.busy ?? false;
    const event = request ? "call" : entry && !busy ? "arrival" : "presence";
    const addressed = !!(request || view?.listening && !busy);
    const visitor = observed && here ? {
      at: here.kind === "same" ? "room" : here.kind === "near" ? "near" : "seat",
      ...(here.kind === "adjacent" && { seat: here.seat }),
      ...(view?.activity && { activity: view.activity }),
      ...(busy && { busy }),
      ...(nearby && view?.weather && { weather: view.weather }),
    } : undefined;

    function actions(): readonly string[] {
      if (here !== place || here?.kind === "same" || !view || !page || busy || page.busy) return [];
      const current = page.actions;
      return view.actions === current ? current : view.actions.filter(action => current.includes(action));
    }

    function endCall() {
      if (request === call) call = undefined;
    }

    return {
      ...(visitor && { visitor }),
      ...(request && { call: request.text }),
      // One invitation per visit. A missed admission can still accompany the next regular turn.
      event, invitation: event === "arrival" && entry?.attempted ? "presence" : event,
      observed() { if (entry) entry.attempted = true; },
      submitted() { if (entry === arrival) arrival = undefined; },
      busy, addressed,
      get actions() { return actions(); },
      valid() {
        if (observed && observed !== nearby && observed !== shared) return false;
        return visit === pending && (request ? request === call : !!page);
      },
      endCall,
      // Withdrawing sight does not also withdraw permission to speak.
      offer(part: RoomPart, done: OnShown) {
        if (!owner || visit !== pending) return false;
        if (part.kind === "say") {
          if (request ? request !== call : !addressed || !page?.listening || page.busy) return false;
        } else if (!actions().includes(part.action)) return false;
        const id = String(++owner.offered);
        const revision = view?.revision ?? 0;
        const replyTo = part.kind === "say" ? request?.id : undefined;
        if (replyTo !== undefined) endCall();
        pending.set(id, done);
        send({ type: "offer", ...part, id, revision, ...(replyTo && { replyTo }) });
        return true;
      },
    };
  }

  function open(port: RoomPeer): RoomSession {
    if (!resident.active()) throw Error("disconnected");
    close("replaced");
    const link = owner = { port, offered: 0 };

    function failed() {
      if (owner !== link) return;
      try { close(); } finally { port.close(); }
    }

    async function dispatch(frame: ResidentInput) {
      if (!resident.active()) return close("disconnected");
      switch (frame.type) {
        case "result": {
          const done = pending.get(frame.id);
          pending.delete(frame.id);
          return done?.(frame.shown, frame.outcomes);
        }
        case "record": return resident.changed(frame);
        case "leave": leave(); return resident.changed(frame);
        case "call": call = frame; return resident.changed(frame);
        case "view":
          update(frame, position(frame.place, resident.at()));
          return resident.changed(page ? frame : undefined);
        case "weather":
          if (nearby && page?.revision === frame.revision) page = { ...page, weather: frame.weather };
          return;
        case "seat":
        case "activate":
        case "use": {
          const before = nearby, visit = pending;
          const result = await resident.perform(command(frame));
          if (pending !== visit) return;
          const { id } = frame;
          if (!result.ok) return send({ type: "used", id, ok: false, reason: result.reason });
          if ("layout" in result) return send({ type: "used", id, ok: true, layout: result.layout });
          const fact = before && before === nearby && result.fact;
          if (fact) resident.witness(fact);
          send({ type: "used", id, ok: true, ...("serial" in result && { serial: result.serial }) });
          if (fact) resident.changed();
          return;
        }
      }
    }
    return {
      onEvent(frame: ResidentInput) {
        if (owner !== link) return;
        if (!frame || typeof frame !== "object" || Array.isArray(frame) || typeof frame.type !== "string" ||
            Object.hasOwn(frame, "op") || Object.hasOwn(frame, "client")) return failed();
        // Start in order without blocking a withdrawal behind a slow action.
        return dispatch(frame).catch(failed);
      },
      close() { if (owner === link) close(); },
    };
  }

  return {
    open, capture,
    moved() { if (page) update(page, { kind: "same" }); },
    close: () => close("disconnected"),
  };
}
