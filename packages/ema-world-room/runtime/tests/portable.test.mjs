import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  initial,
  step,
  perform,
  activeActivities,
  activityDefinitions,
  personalSnapshot,
  shelfSnapshot,
  sofaSnapshot,
} from "../scene/entry.mjs";
import { stack } from "../scene/book-layout.mjs";

const cfg = JSON.parse(readFileSync(new URL("../client/tuning.json", import.meta.url)));
const frame = (s, input = { x: 0, z: 0 }) => step(s, input, cfg, 1 / 30);
function act(s, key, d = 2) {
  perform(s, key);
  for (let n = 0; n < d * 30; n++) frame(s);
}
const who = (s, j = 0) => s.activities.actors[j];
const view = (s, j = 0) => personalSnapshot(s).people[j];
const reading = (s, j = 0) => act(s, "activity:task:" + j + ":read");
const go = (j, place) => "activity:go:" + j + ":" + place;
function seated() {
  const s = initial();
  act(s, "togetherSofa", 27);
  assert(sofaSnapshot(s).both);
  return s;
}
test("a single loan, current spread and independent ribbon survive every frame of sofa, mattress and desk", () => {
  const s = seated();
  reading(s);
  const book = who(s).book;
  act(s, "activity:next:0");
  act(s, "activity:pin:0");
  act(s, "activity:listen:0");
  act(s, "sofa:task:1:nap");
  act(s, "folio:select:" + book.id);
  for (const [dest, location] of [
    ["bed", "床上"],
    ["desk", "书桌前"],
    ["sofa", "沙发上"],
  ]) {
    perform(s, go(0, dest));
    let walking = 0;
    for (let n = 0; n < 27 * 30; n++) {
      frame(s);
      assert.equal(who(s).book, book);
      assert.equal(book.page, 1);
      assert.equal(s.library.marks[book.id].pin, 1);
      assert.equal(s.library.loans[0], book.id);
      assert(!stack(s.library, book.id).includes(book.id));
      assert(who(s).listening);
      assert.equal(who(s, 1).task, "nap");
      if (s.places.roles[0].phase === "walk") {
        assert.equal(book.phase, "carry");
        assert.equal(book.open, 0);
        walking++;
        if (walking === 2) {
          const a = activeActivities(s);
          assert.equal(a.locations[0], "moving");
          const carry = a.active.find((x) => x.id === "carry");
          assert.equal(carry.volume, book.id);
          assert.deepEqual(carry.resources.sort(), ["actor:0.outerHand", "book:" + book.id]);
          assert.equal(shelfSnapshot(s).place, "随身");
          perform(s, "activity:next:0");
        }
      }
    }
    assert(walking > 30);
    assert.equal(s.places.roles[0].seat, dest);
    assert.equal(book.open, 1);
    assert.equal(shelfSnapshot(s).place, location);
    assert(!shelfSnapshot(s).actions.includes("read"));
    assert.equal(view(s).place, dest);
    assert.equal(activeActivities(s).active.find((a) => a.id === "read").spread, 1);
  }
  act(s, "activity:prev:0");
  assert.deepEqual([book.page, view(s).pin], [0, 1]);
  act(s, "activity:ribbon:0");
  assert.equal(book.page, 1);
  act(s, "activity:task:0:idle");
  assert.equal(who(s).book, null);
  assert.equal(shelfSnapshot(s).place, "茶几");
  assert(who(s).listening);
});

test("a turn in progress completes once, then rerouting does not reopen mid-aisle", () => {
  const s = seated();
  reading(s);
  const book = who(s).book;
  act(s, "activity:next:0", 0.19);
  assert(book.newLines);
  act(s, "myBed", 0.45);
  assert.equal(book.open, 1);
  assert.equal(s.places.roles[0].phase, "idle");
  let rerouted = false;
  for (let n = 0; n < 900; n++) {
    frame(s);
    if (!rerouted && s.places.roles[0].phase === "walk") {
      rerouted = true;
      assert.equal(book.page, 1);
      perform(s, "myDesk");
    }
    assert.equal(who(s).book, book);
  }
  assert(rerouted);
  assert.equal(s.places.roles[0].seat, "desk");
  assert.deepEqual([book.page, s.library.marks[book.id].page, book.open], [1, 1, 1]);
});

test("two readers can travel independently without swapping their books or taking the other chair", () => {
  const s = seated();
  reading(s);
  reading(s, 1);
  act(s, "activity:next:1");
  act(s, "activity:listen:1");
  const books = [who(s).book, who(s, 1).book];
  assert.notEqual(books[0].id, books[1].id);
  for (const [a, b] of [
    ["desk", "bed"],
    ["bed", "bed"],
    ["bed", "sofa"],
    ["desk", "desk"],
  ]) {
    perform(s, go(0, a));
    act(s, go(1, b), 48);
    assert.deepEqual(activeActivities(s).locations, [a, b]);
    for (const j of [0, 1]) {
      assert.equal(who(s, j).book, books[j]);
      assert.equal(view(s, j).page, j);
      assert.equal(view(s, j).listening, j === 1);
      assert.equal(books[j].open, 1);
    }
  }
  const elapsed = s.atlas.elapsed;
  act(s, "activity:prev:1");
  assert.equal(s.atlas.elapsed, elapsed);
  assert.equal(view(s, 1).page, 0);
});

test("reading and listening start at the desk and bed with no sofa object, either actor", () => {
  for (const j of [0, 1])
    for (const dest of ["bed", "desk"]) {
      const s = initial();
      act(s, go(j, dest), 23);
      reading(s, j);
      act(s, "activity:listen:" + j);
      assert.equal(s.sofa, undefined);
      assert.equal(view(s, j).place, dest);
      assert.equal(who(s, j).book.open, 1);
      assert.equal(s.vinyl.phase, "idle");
      s.vinyl.phase = "playing";
      const a = activeActivities(s);
      assert(a.active.some((x) => x.id === "listen" && x.roles.actor === j && x.place === dest));
      assert(a.active.some((x) => x.id === "read" && x.roles.actor === j && x.place === dest));
      assert(!JSON.stringify(a).includes("lines"));
      assert(!("place" in activityDefinitions.read));
      assert(!("place" in activityDefinitions.listen));
    }
});

test("a floor reader keeps the loan during free movement and resumes when still", () => {
  const s = initial();
  reading(s);
  const b = who(s).book;
  for (let n = 0; n < 31; n++) frame(s, { x: -1, z: 0 });
  assert.equal(b.phase, "carry");
  assert.equal(b.open, 0);
  for (let n = 0; n < 55; n++) frame(s);
  assert.equal(who(s).book, b);
  assert.equal(b.open, 1);
  assert.equal(s.sofa, undefined);
});

test("a hot tab migrates sofa state in place without allocating or taking a second book", () => {
  const s = seated();
  reading(s);
  act(s, "sofa:listen:0");
  act(s, "sofa:next:0", 0.17);
  const book = who(s).book;
  for (const j of [0, 1]) Object.assign(s.sofa.people[j], who(s, j));
  delete s.activities;
  const changes = s.library.change;
  frame(s);
  assert(!("book" in s.sofa.people[0]));
  assert.equal(who(s).book, book);
  assert.equal(s.library.change, changes);
  act(s, "myBed", 28);
  assert.equal(who(s).book, book);
  assert.equal(view(s).page, 1);
  assert.equal(view(s).place, "bed");
  assert(who(s).listening);
});

test("the full-body sleep scene still uses its walkable rendezvous, not the new reading seats", () => {
  const s = seated();
  reading(s);
  act(s, "activity:listen:0");
  act(s, "life:sleep", 56);
  assert.equal(s.daily?.phase, "doing");
  assert.equal(s.places, null);
  assert.equal(who(s).book, null);
  assert.equal(s.library.loans[0], null);
});

test("taking a desk seat to listen does not start a game; playing is a separate request", () => {
  const s = seated();
  act(s, "activity:listen:0");
  act(s, "activity:go:0:desk", 28);
  assert.equal(view(s).task, "idle");
  assert(view(s).listening);
  const start = s.atlas.elapsed;
  act(s, "activity:task:0:game", 3);
  assert(s.atlas.elapsed > start);
  assert(activeActivities(s).active.some((a) => a.id === "game" && a.roles.actor === 0));
  reading(s);
  const stopped = s.atlas.elapsed;
  act(s, "activity:task:0:idle");
  assert.equal(s.atlas.elapsed, stopped);
  assert.equal(view(s).task, "idle");
  assert(view(s).listening);
  act(s, "myDesk");
  assert.equal(view(s).task, "game");
});

test("ordinary desk and bed moves preserve a listener even without an active book", () => {
  const s = seated();
  act(s, "activity:listen:0");
  act(s, "activity:go:0:bed", 31);
  assert.equal(view(s).place, "bed");
  assert.equal(view(s).listening, true);
  assert.equal(view(s).task, "idle");
  assert.equal(s.vinyl.phase, "idle");
  act(s, "activity:go:0:desk", 27);
  assert.equal(view(s).task, "idle");
  assert.equal(view(s).listening, true);
  assert.equal(s.vinyl.phase, "idle");
});
