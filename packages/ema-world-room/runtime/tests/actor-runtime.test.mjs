import test from "node:test";
import assert from "node:assert/strict";
import { createMotionComposer } from "../rig/actor-runtime.mjs";
import { V, Q, yaw, arm, leg } from "../rig/math.mjs";
import { attend } from "../rig/attention.mjs";
import { roomGesture } from "../rig/room-gesture.mjs";
import { poseView } from "../scene/pose-frame.mjs";

const make = () => ({ p: {}, a: {}, now: 3, house: { revision: 1 } });
function base({ slot }) {
  const q = Q();
  return {
    hip: V(slot, 0.45, 0),
    q,
    head: Q(),
    spine: Q(),
    arms: [1, -1].map((sign) => arm(q, sign, V(sign * 0.2, 0.32, 0))),
    feet: [1, -1].map((sign) => leg(q, sign, V(sign * 0.05, 0.06, 0))),
  };
}
test("independent hand ownership; head and voice can blend without borrowing a prop or a foot", () => {
  const m = createMotionComposer(),
    s = make();
  const [visitor, fish] = m.begin(s, base);
  m.layer("tea", () => {
    fish.arms[0].p.x = 0.41;
    visitor.arms[1].p.z = 0.4;
  });
  m.layer("gesture", () => {
    fish.arms[0].p.x = 9;
    fish.head = yaw(1);
    visitor.arms[0].p.x = 0.7;
  });
  m.layer("speech", () => {
    fish.voice = 0.8;
    fish.feet[0].p.x = 77;
    fish.arms[1].p.x = 92;
    fish.hip.y = 54;
  });
  m.layer(
    "attention",
    () => {
      fish.eye = 0.24;
    },
    0.5,
  );
  m.validate();
  assert.equal(fish.voice, 0.8);
  assert.equal(fish.eye, 0.12);
  assert(fish.head.angleTo(yaw(1)) < 1e-6);
  assert.equal(fish.hip.y, 0.45);
  assert.equal(fish.feet[0].p.x, 0.05);
  assert.equal(fish.arms[0].p.x, 0.41);
  assert.equal(fish.arms[1].p.x, -0.2);
  assert.equal(visitor.arms[1].p.z, 0.4);
  assert.equal(visitor.arms[0].p.x, 0.7);
  const [v, r] = m.status();
  assert.equal(v.channels.rightHand, "tea");
  assert.equal(r.channels.leftHand, "tea");
  assert.equal(r.channels.mouth, "speech");
  assert.equal(r.channels.gaze, "attention");
  assert.equal(r.blocked.length, 4);
  r.channels.mouth = "untrusted";
  assert.equal(m.status()[1].channels.mouth, "speech");
  m.begin(s, base);
  m.layer("gesture", (p) => {
    p[1].arms[0].p.y = 0.68;
  });
  assert.equal(m.status()[1].channels.leftHand, "gesture");
  assert.deepEqual(m.status()[1].blocked, []);
});
test("a free hand may wave, a book keeps its grip, listening does not reset legs", () => {
  const m = createMotionComposer(),
    s = { ...make(), tea: { phase: "served" } };
  s.house.beat = { kind: "wave", start: 2.2 };
  s.house.attention = { id: 18, start: 2, kind: "listen", duration: 4 };
  for (const carrying of [false, true]) {
    const [v, r] = m.begin(poseView(s), base);
    m.layer("seat", () => {
      r.feet[0].p.x = 0.1;
    });
    if (carrying)
      m.layer("personal", () => {
        r.arms[0].p.z = 0.39;
      });
    const id = m.layer("attention", () => attend(s, v, r, m.bodies[1].focus));
    m.layer("gesture", () => roomGesture(s, v, r));
    assert.equal(id, 18);
    assert.equal(r.feet[0].p.x, 0.1);
    assert.equal(m.status()[1].channels.leftHand, carrying ? "personal" : "gesture");
    if (carrying) assert.equal(r.arms[0].p.z, 0.39);
    assert.equal(r.smile ?? 0, 0);
  }
});
test("actor-local memory survives snapshots and hot swap, not a new body, time jump or rewind", () => {
  const old = createMotionComposer(),
    s = make();
  old.begin(s, base);
  old.bodies[0].stride = { owner: s.p, feet: [{ point: V(1, 0, 0) }] };
  old.bodies[1].focus.last = { head: yaw(0.2), id: 11 };
  const m = createMotionComposer();
  m.resume(old.checkpoint());
  const view = poseView(s);
  view.now += 0.04;
  view.a = {};
  m.begin(view, base);
  assert.equal(m.bodies[1].focus.last.id, 11);
  assert.equal(m.bodies[0].stride.owner, s.p);
  m.bodies[0].stride.feet[0].point.x++;
  assert.equal(old.bodies[0].stride.feet[0].point.x, 1);
  s.now += 0.06;
  s.p = {};
  m.begin(s, base);
  assert.equal(m.bodies[0].stride, null);
  assert.equal(m.bodies[1].focus.last.id, 11);
  s.now--;
  m.begin(s, base);
  assert.equal(m.bodies[1].focus.last, undefined);
  m.bodies[1].focus.last = { id: 7 };
  s.now += 1;
  m.begin(s, base);
  assert.equal(m.bodies[1].focus.last, undefined);
  assert.deepEqual(Object.keys(s).sort(), ["a", "house", "now", "p"]);
});
test("the contact pass redraws a rejected intermediate IK edit; unknown layers fail closed", () => {
  const calls = [],
    m = createMotionComposer({ redraw: (slot, pose) => calls.push([slot, pose.hip.y]) });
  const [v] = m.begin(make(), base);
  m.startIK();
  m.layer("objectGrip", () => {
    v.hip.y = 0;
    v.arms[0].p.y = 0.51;
  });
  assert.deepEqual(calls, [[0, 0.45]]);
  assert.equal(v.arms[0].p.y, 0.51);
  assert.throws(() =>
    m.layer("newThing", () => {
      v.hip.y = 1;
    }),
  );
  assert.equal(v.hip.y, 0.45);
  assert.throws(() => m.layer("personal", () => {}, NaN));
  v.spine.y = NaN;
  assert.throws(m.validate);
});

test("throwing prop restores both bodies in place, skips stale grip and does not cancel speech", () => {
  const faults = [],
    m = createMotionComposer({ onFault: (key) => faults.push(key) });
  const s = make(),
    [me, fish] = m.begin(s, base);
  m.layer("personal", () => {
    me.arms[0].p.y = 0.5;
  });
  m.layer("tea", (p) => {
    me.arms[0].p.y = 1;
    fish.head.x = 1;
    fish.artifact = "leak";
    p[1] = null;
    throw Error("synthetic prop failure");
  });
  let stale = false;
  m.layer("teaGrip", () => {
    stale = true;
  });
  m.layer("speech", (p) => {
    assert.equal(p[1], fish);
    fish.voice = 0.63;
  });
  assert(!m.healthy());
  assert(!stale);
  assert.deepEqual(faults, ["motion.tea"]);
  assert.equal(me.arms[0].p.y, 0.5);
  assert.equal(fish.head.x, 0);
  assert(!("artifact" in fish));
  assert.equal(fish.voice, 0.63);
  m.begin(s, base);
  assert(m.healthy());
  assert.throws(() =>
    m.layer("seat", () => {
      throw Error("bad support");
    }),
  );
});
