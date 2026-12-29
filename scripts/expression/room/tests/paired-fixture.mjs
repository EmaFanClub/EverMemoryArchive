import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createEncounter } from "../../../../packages/ema/runtime/actor/encounter.mjs";
import { usage } from "../../../../packages/ema/runtime/tests/presence-fixture.mjs";
import { pageFor } from "../../../../packages/ema/runtime/tests/presence-page.mjs";
import { reduceFrame } from "../../../../packages/ema/runtime/hd0/frame.mjs";
import { residentSource } from "../server/resident.mjs";
import { pairedRoom } from "../server/paired.mjs";
import { dispatchStudio, studioBridge } from "../server/studio.mjs";

// A real page, server admission and resident encounter. Only the socket is
// in-process; each test supplies the home operation or the entire real actor.
export async function pair(t, { view, present, observer, ...options } = {}) {
  const events = [];
  const transport = options.transport ?? createEncounter({ record: event => events.push(event) });
  const service = pairedRoom({
    transport, noticeVisit: true, ambient: true, ...options,
  });
  async function connect() {
    const client = randomUUID();
    let grants;
    const connection = await pageFor({
      async open({ send, close }) {
        const session = await service.open({ client, send, close });
        grants = session.grants;
        function onEvent(frame) {
          if (!service.accept(frame)) return false;
          const admitted = service.admit(frame, observer?.read(), true);
          return admitted === true ? session.onEvent(frame) : admitted && send(admitted);
        }
        return { close: session.close, onEvent };
      },
    }, { client, view, present });
    const session = {
      client, grants,
      observer: { read: () => connection.page.online ? observer?.read() : undefined },
    };
    t.after(() => connection.disconnect());
    async function chat(room, exchange, words = "可以吗？") {
      assert.equal(typeof exchange, "function", "offline reply required");
      const studio = studioBridge("fixture", { exchange });
      try {
        const revision = session.observer.read().habitat.revision;
        return await dispatchStudio({ client, id: randomUUID(), revision, words, confirm: true, room },
          { ...session, studio, objects: options.objects, affection: options.affection });
      } finally {
        studio.close();
      }
    }
    return { ...connection, events, client, session, chat, actor: transport, replace: connect };
  }
  return connect();
}

// A full ActorRuntime owns both the writable World and this read-only feed.
export async function pairedActor(t, r, options = {}) {
  const actor = r.l;
  const source = residentSource(null, {
    monitor: true,
    subscribe: push => actor.watch(raw => push(reduceFrame(raw, true, actor.clock()))),
  });
  let current;
  // Replacing a private connection does not replace the public feed.
  t.after(source((_, read) => { current = read; }));
  const observer = { read: () => current?.() };
  return pair(t, { transport: actor, observer, view: r.view, ...options });
}

// Start a real task through the resident's available tools; only merge a
// subsequent observation when the test explicitly presents it to the scene.
export async function workingRoom(t, r, skill) {
  const p = await pairedActor(t, r, { objects: true, affection: true });
  r.l.respond = async view => {
    const ack = await view.room(skill, {}, () => {});
    assert.equal(ack.stage, "started");
    return { usage };
  };
  await r.l.decide(r.now, () => r.now);
  assert.equal(r.l.dwelling.current.id, skill);
  const ai = await import("../scene/entry.mjs");
  const s = ai.initial();
  ai.liveStage(s);
  ai.setWorldObjects(s, true);
  ai.setAffection(s, true);
  const sync = () => assert(ai.mergeHome(s, p.session.observer.read(), ai.residentPose));
  sync();
  return { p, s, sync };
}
