import type { Perception, VisibleChange } from "../cognition/world-attention.js";
import type { RoomCall, RoomChoices, RoomPage, RoomPart, RoomPlace } from "./room.js";
import type { ActorFrame, ResidentFrame } from "./room-wire.js";

type OnShown = (shown: boolean, outcomes?: boolean) => void;
type RoomMoment = Omit<RoomChoices, "sharing"> & {
  readonly place?: RoomPlace;
  readonly call?: RoomCall;
  valid(part?: RoomPart): boolean;
  endCall(): void;
  witnessed(): boolean;
  offer(part: RoomPart, done: OnShown): boolean;
};

type Operation = Extract<ActorFrame, { type: "use" | "activate" | "seat" }>;
type Receipt =
  | { ok: false; reason: string }
  | { ok: true; layout: number }
  | { ok: true; serial?: number; fact?: { changes: VisibleChange[]; serial: number } };
type Actor = {
  active(): boolean;
  at(): string;
  perform(request: ReturnType<typeof command>): Promise<Receipt>;
  attention: { arrival: boolean; perception: Pick<Perception, "add" | "clear"> };
  changed(frame?: ActorFrame): void;
};
type Port = { send(frame: ResidentFrame): boolean | void; close?(reason: string): void };
const quiet: RoomPage = { revision: 0, sharing: false, listening: false, busy: false, actions: [] };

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

// An invitation can permit a reply without supplying a location to HD0.
export function addressed(scene?: RoomMoment) {
  return !!(scene?.call || scene?.listening && !scene.busy);
}

export function visitorFact(scene?: RoomMoment) {
  if (!scene?.place) return;
  const { place, activity, weather, busy } = scene;
  const at = place.kind === "same" ? "room" : place.kind === "near" ? "near" : "seat";
  return { at, ...(place.kind === "adjacent" && { seat: place.seat }),
    ...(activity && { activity }), ...(busy && { busy }), ...(weather && { weather }) };
}

// The resident owns one interactive page. Replacing that page also retires
// its unanswered offers; no renderer can acknowledge another page's work.
export function residentRoom(actor: Actor) {
  const { attention } = actor;
  let owner: { port: Port; offered: number } | undefined;
  let pending = new Map<string, OnShown>();
  let page: RoomPage | undefined;
  let place: RoomPlace | undefined;
  let shared: symbol | undefined;
  let nearby: symbol | undefined;
  let call: RoomCall | undefined;

  function update(next = quiet, at?: RoomPlace) {
    const arriving = !page && !call;
    const { revision, sharing, listening, busy, activity } = next;
    const actions = at?.kind === "same" ? [] : [...next.actions];
    page = sharing || listening || actions.length
      ? { revision, sharing, listening, busy, actions, ...(sharing && activity && { activity }) }
      : undefined;
    if (at?.kind !== place?.kind || at?.kind === "adjacent" &&
        (place?.kind !== "adjacent" || at.seat !== place.seat)) place = at && { ...at };

    // Typing can block a performance without erasing a witnessed change.
    shared = page?.sharing ? shared ?? Symbol() : undefined;
    nearby = shared && at?.kind !== "same" ? nearby ?? Symbol() : undefined;
    if (!nearby) attention.perception.clear();
    if (!page && !call) attention.arrival = false;
    else if (arriving && page && !page.busy) attention.arrival = true;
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
    actor.changed();
    if (reason) port.close?.(reason);
  }

  function send(frame: ResidentFrame) {
    const target = owner;
    if (target && (!actor.active() || target.port.send(frame) === false) && owner === target) close("disconnected");
  }

  function capture(): RoomMoment | undefined {
    if (!page && !call) return;
    const visit = pending, view = page, here = place, request = call;
    const observed = shared, start = nearby;

    function valid(part?: RoomPart) {
      if (visit !== pending) return false;
      if (!part) {
        if (observed && observed !== shared) return false;
        return request ? request === call : page !== undefined;
      }
      if (request && part.kind === "say") return request === call;
      if (!view || !page || view.busy || page.busy) return false;
      if (part.kind === "say") return view.listening && page.listening;
      return here === place && view.actions.includes(part.action) && page.actions.includes(part.action);
    }

    function endCall() {
      if (request === call) call = undefined;
    }

    const { revision, sharing, ...choices } = view ?? quiet;
    return {
      ...choices,
      ...(sharing && here && { place: here }),
      ...(request && { call: request }),
      valid, endCall,
      witnessed: () => start !== undefined && start === nearby,
      offer(part, done) {
        if (!owner || !valid(part)) return false;
        const id = String(++owner.offered);
        const replyTo = part.kind === "say" ? request?.id : undefined;
        if (replyTo !== undefined) endCall();
        pending.set(id, done);
        send({ type: "offer", ...part, id, revision, ...(replyTo && { replyTo }) });
        return true;
      },
    };
  }

  function open(port: Port) {
    if (!actor.active()) throw Error("disconnected");
    close("replaced");
    const link = owner = { port, offered: 0 };

    async function onEvent(frame: ActorFrame) {
      if (owner !== link) return;
      if (!actor.active()) return close("disconnected");
      switch (frame.type) {
        case "result": {
          const done = pending.get(frame.id);
          pending.delete(frame.id);
          return done?.(frame.shown, frame.outcomes);
        }
        case "record": return actor.changed(frame);
        case "leave": leave(); return actor.changed(frame);
        case "call": call = { id: frame.id, text: frame.text }; return actor.changed(frame);
        case "view":
          update(frame, position(frame.place, actor.at()));
          return actor.changed(page ? frame : undefined);
        case "weather":
          if (nearby && page?.revision === frame.revision) page = { ...page, weather: frame.weather };
          return;
        case "seat":
        case "activate":
        case "use": {
          const before = capture(), visit = pending;
          const result = await actor.perform(command(frame));
          if (pending !== visit) return;
          const { id } = frame;
          if (!result.ok) return send({ type: "used", id, ok: false, reason: result.reason });
          if ("layout" in result) return send({ type: "used", id, ok: true, layout: result.layout });
          const fact = before?.witnessed() && result.fact;
          if (fact) attention.perception.add(fact.changes, fact.serial);
          send({ type: "used", id, ok: true, ...("serial" in result && { serial: result.serial }) });
          if (fact) actor.changed();
          return;
        }
      }
    }
    return { onEvent, close() { if (owner === link) close(); } };
  }

  return {
    open, capture,
    moved() { if (page) update(page, { kind: "same" }); },
    close: () => close("disconnected"),
  };
}
