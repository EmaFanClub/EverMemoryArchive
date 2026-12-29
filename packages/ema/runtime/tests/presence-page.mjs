// Only the wire is in process. The browser code chooses what to send and
// confirms presentation; the actual resident and World handle every event.
import { setImmediate } from "node:timers/promises";
import { createEncounter } from "../../../../scripts/expression/room/client/encounter.mjs";

export const CLIENT = "a".repeat(36);
export const visitorView = () => ({at:"near",busy:false,share:true,chat:true,actions:[]});

export function pageFor(actor, {
  client = CLIENT, present = () => true,
  view = visitorView(),
} = {}) {
  const offers = [], pending = [];
  let link;
  const page = createEncounter({
    read: () => ({ ...view }),
    close: () => link.close(),
    send(frame) {
      const writing = link.onEvent(structuredClone(frame));
      if (writing?.then) pending.push(writing);
      return writing !== false;
    },
    present(offer, control) {
      offers.push(offer);
      return present(offer, control);
    },
  });
  const connection = actor.open({
    client,
    send(frame) { page.receive(structuredClone(frame)); return true; },
    close: reason => page.disconnected(reason),
  });
  function connected(session) {
    link = session;
    page.connected();
    return {
      page, link, view, offers,
      disconnect() { page.disconnected(); return link.close(); },
      async flush() {
        // Allow a presentation promise to post its receipt before draining.
        await setImmediate();
        while (pending.length) await Promise.all(pending.splice(0));
      },
    };
  }
  return connection?.then ? connection.then(connected) : connected(connection);
}
