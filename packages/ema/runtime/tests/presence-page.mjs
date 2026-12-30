import { createRoomPage } from "../../src/worlds/room.ts";

export const visitorView = () => ({
  place: { kind: "near" }, sharing: true, listening: true, busy: false, actions: [],
});

// The page decides which offers may start. Tests supply only what was shown.
export function pageFor(actor, { client, view = visitorView(), present = () => true } = {}) {
  const page = createRoomPage();
  const offers = [], receipts = [], replies = new Map();
  let next = 0, peer;
  const send = frame => peer.onEvent(frame);
  const opened = actor.open({
    client, close: page.leave,
    send(frame) {
      if (frame.type === "used") replies.set(frame.id, frame);
      else {
        const allowed = page.allows(frame);
        if (allowed) offers.push(frame);
        const shown = allowed && present(frame);
        const report = ok => send({ type: "result", ...page.report(frame, ok) });
        receipts.push(shown?.then ? shown.then(report) : report(shown));
      }
      return true;
    },
  });

  async function request(fields) {
    const id = String(++next);
    await send({ ...fields, id });
    const reply = replies.get(id);
    replies.delete(id);
    return reply;
  }

  function ready(link) {
    peer = link;
    return {
      peer, view, offers, send,
      update() {
        return send({ type: "view", ...page.update(view, view.place), place: view.place });
      },
      leave() { page.leave(); return send({ type: "leave" }); },
      call(text) {
        const call = { id: String(++next), text };
        page.call(call);
        return send({ type: "call", ...call });
      },
      use: input => request({ type: "use", ...input }),
      seat: input => request({ type: "seat", request: input }),
      disconnect() { page.leave(); return peer.close(); },
      flush: () => Promise.all(receipts.splice(0)),
    };
  }
  return opened.then ? opened.then(ready) : ready(opened);
}
