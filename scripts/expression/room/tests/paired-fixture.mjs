import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { usage } from "../../../../packages/ema/runtime/tests/presence-fixture.mjs";
import { pageFor } from "../../../../packages/ema/runtime/tests/presence-page.mjs";
import { reduceFrame } from "../../../../packages/ema/runtime/hd0/frame.mjs";
import { touches } from "../scene/affection-policy.mjs";
import { residentLabel } from "../scene/label.mjs";
import { roomAccess } from "../server/access.ts";
import { residentSource } from "../server/resident.mjs";
import { dispatchStudio, studioBridge } from "../server/studio.mjs";

// Studio and the visitor act on the same resident whose projection the scene reads.
export function pairedActor(t, { l, view }, options = {}) {
  const access = roomAccess({
    transport: l, label: residentLabel, touches, noticeVisit: true, ambient: true, ...options,
  });
  const source = residentSource(null, {
    monitor: true,
    subscribe: push => l.watch(raw => push(reduceFrame(raw, true, l.clock()))),
  });
  let current;
  t.after(source((_, read) => { current = read; }));
  const read = () => current();

  async function connect() {
    const client = randomUUID();
    const { peer, ...page } = await pageFor(access, { client, view });
    t.after(page.disconnect);
    const observer = { read, peer };
    async function chat(room, exchange, words = "可以吗？") {
      assert.equal(typeof exchange, "function", "offline reply required");
      const studio = studioBridge("fixture", { exchange });
      try {
        const revision = read().habitat.revision;
        return await dispatchStudio({ client, id: randomUUID(), revision, words, confirm: true, room },
          { studio, observer, objects: options.objects, affection: options.affection });
      } finally {
        studio.close();
      }
    }
    return { ...page, read, chat, replace: connect };
  }
  return connect();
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
  const sync = () => assert(ai.mergeHome(s, p.read(), ai.residentPose));
  sync();
  return { p, s, sync };
}
