import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  initial,
  perform,
  step,
  activeActivities,
  personalSnapshot,
  sharedSnapshot,
  activitySnapshot,
} from "../scene/entry.mjs";
import { bookInput } from "../scene/reading.mjs";
import { sharedBookKey } from "../scene/shared-model.mjs";
const cfg = JSON.parse(readFileSync(new URL("../client/tuning.json", import.meta.url)));

function room() {
  const s = initial();
  const frame = (input = { x: 0, z: 0 }) => step(s, input, cfg, 1 / 30);
  const run = (cmd, seconds = 1.6) => {
    if (cmd) perform(s, cmd);
    for (let n = 0; n < 30 * seconds; n++) frame();
  };
  const until = (ok) => {
    for (let n = 0; n < 80 * 30; n++) {
      frame();
      if (ok()) return;
    }
    assert.fail(
      JSON.stringify([
        sharedSnapshot(s),
        s.places?.roles.map((r) => r.seat),
        s.activities.note,
        s.objects?.notice,
      ]),
    );
  };
  const actor = (j) => s.activities.actors[j];
  const together = () =>
    sharedSnapshot(s)?.phase === "together" &&
    (s.activities.shared.id !== "read" || s.activities.shared.blend === 1);
  const pages = () => personalSnapshot(s).people.map((p) => p.page);
  function read(h = 1, place = "sofa") {
    run("activity:go:" + h + ":" + place, 26);
    run("activity:task:" + h + ":read");
    const b = actor(h).book;
    assert.ok(b);
    run("activity:join:" + (1 - h) + ":read", 0);
    until(together);
    return b;
  }
  return { s, actor, frame, run, until, read, together, pages };
}

for (const h of [0, 1])
  test("a new destination cancels the guest's approach without moving reader " + h,()=>{
    for(const seat of ["desk","sofa"]){
      const {s,actor,run}=room(), guest=1-h;
      run("activity:go:"+h+":"+seat,22);
      run("activity:task:"+h+":read");
      const b=actor(h).book, host=h?s.a:s.p, anchor=[host.x,host.z];
      run("read",.8);
      if(seat==="sofa")assert.deepEqual(s.travel.lanes.map(r=>r.actor),[String(guest)]);
      else assert(!s.activities.shared && !s.reading && !s.wantBook);
      run("activity:next:"+h,.1);
      run("activity:go:"+guest+":bed",24);
      assert.equal(s.places.roles[guest].seat,"bed");
      assert.equal(s.places.roles[h].seat,seat);
      assert.deepEqual([host.x,host.z],anchor);
      assert.equal(actor(h).book,b);
      assert.equal(b.page,1);
      assert.equal(b.open,1);
      assert(!s.activities.shared?.job && !s.travel?.lanes.length);
    }
  });

for (const h of [0, 1])
  for (const place of ["sofa", "bed"]) {
    test(
      place +
        " reader " +
        h +
        ": visitor and holder each fetch water without duplicating or rewinding the book",
      () => {
        const { s, read, actor, run, until, together, pages } = room();
        const book = read(h, place),
          v = 1 - h,
          session = sharedSnapshot(s).serial;
        const pair = () => {
          const view = activeActivities(s);
          assert.deepEqual(view.shared.members, [0, 1]);
          assert.equal(view.shared.serial, session);
          assert.equal(view.shared.place, place);
          const res = view.active.flatMap((x) => x.resources);
          assert.deepEqual(
            res.filter((x) => x.startsWith("book:")),
            ["book:" + book.id],
          );
          assert.deepEqual(res.filter((x) => x.endsWith("Hand")).sort(), [
            "actor:0.innerHand",
            "actor:1.innerHand",
          ]);
          assert.equal(s.library.loans.filter((x) => x != null).length, 1);
          assert.equal(actor(view.shared.owner).book, book);
          assert.deepEqual(pages(), [book.page, book.page]);
        };
        pair();
        for (const j of [v, h]) {
          const other = 1 - j;
          run((j === v ? "activity:break:" : "prop:water:") + j, 0);
          until(() => s.objects.job?.phase === "pour");
          const away = sharedSnapshot(s);
          assert.deepEqual(away.members, [other]);
          assert.equal(away.owner, other);
          assert.equal(away.away, j);
          assert.equal(actor(other).book, book);
          assert.equal(pages()[j], undefined);
          assert.equal(actor(j).book, null);
          assert.equal(s.objects.owner, j);
          assert.equal(s.library.loans[other], book.id);
          assert.equal(s.library.loans[j], null);
          assert.equal(
            actor(j).paused.some((x) => x.id === "read"),
            false,
          );
          run("activity:next:" + j);
          assert.equal(book.page, j === v ? 0 : 1);
          run("activity:" + (j === v ? "next" : "prev") + ":" + other);
          if (j === v) run("activity:pin:" + other);
          until(together);
          pair();
          assert.equal(book.page, j === v ? 1 : 0);
          assert.equal(s.objects.owner, -1);
          assert.equal(s.objects.waterDone, j === v ? 1 : 2);
          assert.equal(sharedSnapshot(s).owner, other);
          assert.deepEqual(
            personalSnapshot(s).people.map((x) => x.pin),
            [1, 1],
          );
        }
        run("activity:ribbon:" + h);
        assert.deepEqual(pages(), [1, 1]);
      },
    );
  }
test("holder can stand during a visitor's page turn, visitor keeps the turn, B resumes at the latest page", () => {
  const { s, run, actor, read, until, together, pages } = room();
  const book = read(0);
  run("activity:next:1", 0.2);
  assert(book.newLines);
  assert.equal(sharedBookKey(s).cmd, "activity:leave:0");
  bookInput.value = "toggleBook";
  until(() => sharedSnapshot(s)?.phase === "solo");
  assert.equal(actor(1).book, book);
  assert.equal(book.page, 1);
  assert.deepEqual(activitySnapshot(s).participants, ["astra"]);
  assert.equal(sharedBookKey(s).cmd, "activity:rejoin:0");
  bookInput.value = "prevPage";
  run(null);
  assert.equal(book.page, 0);
  bookInput.value = "toggleBook";
  until(together);
  assert.deepEqual(pages(), [0, 0]);
  assert.equal(sharedSnapshot(s).owner, 1);
});
test("leaving is not an exit; a separate trip or cancelled pour never triggers an implicit rejoin", () => {
  const { s, run, read, together, until, pages } = room();
  read();
  run("activity:break:1", 0);
  until(() => s.objects.job?.phase === "pour");
  run("activity:cancel:1", 4);
  assert.equal(s.objects.owner, 1);
  assert.equal(sharedSnapshot(s).phase, "solo");
  run("activity:rejoin:1");
  assert.equal(sharedSnapshot(s).phase, "solo");
  run("activity:next:0");
  run("prop:put", 25);
  assert.equal(s.objects.owner, -1);
  assert.deepEqual(sharedSnapshot(s).members, [0]);
  run("activity:rejoin:1", 0);
  until(together);
  assert.deepEqual(pages(), [1, 1]);
  run("activity:exit:1", 6);
  assert.equal(sharedSnapshot(s), null);
  run("activity:rejoin:1", 8);
  assert.deepEqual(pages(), [1, undefined]);
});
test("last reader stops; an old invitation cannot resurrect an ended activity", () => {
  const { s, read, run, until, pages } = room();
  read();
  run("activity:leave:0", 0);
  until(() => sharedSnapshot(s)?.phase === "solo");
  run("activity:task:1:idle", 4);
  run("activity:rejoin:0", 12);
  assert.equal(sharedSnapshot(s), null);
  assert.deepEqual(pages(), [undefined, undefined]);
  assert.deepEqual(s.library.loans, [null, null]);
});
test("ending the activity mid-errand detaches the trip even with the cup in hand", () => {
  const { s, run, until } = room();
  run("life:read", 55);
  run("activity:break:0", 0);
  until(() => s.objects.job?.phase === "pour");
  run("life:end", 9);
  assert.equal(sharedSnapshot(s), null);
  assert(!s.daily);
  assert.equal(s.objects.owner, 0);
  run("prop:put", 26);
  assert.equal(s.objects.owner, -1);
  assert.equal(sharedSnapshot(s), null);
});
test("accepting an invitation cannot silently replace an already borrowed volume", () => {
  const { s, run, actor } = room();
  run("activity:go:1:sofa", 25);
  run("activity:task:1:read");
  run("activity:task:0:read");
  const before = [actor(0).book, actor(1).book];
  assert(before.every(Boolean));
  run("activity:join:0:read", 25);
  assert.equal(sharedSnapshot(s), null);
  for (const j of [0, 1]) assert.equal(actor(j).book, before[j]);
});
test("walk away from a co-read, then return on request; replacing a seat does not replace the session", () => {
  const { s, read, run, frame, together, until, pages } = room();
  read(0);
  frame({ x: 1, z: 0 });
  until(() => sharedSnapshot(s)?.phase === "solo");
  const serial = sharedSnapshot(s).serial;
  run("activity:go:0:bed", 26);
  run("activity:next:1");
  assert.equal(sharedSnapshot(s).serial, serial);
  assert.equal(s.places.roles[0].seat, "bed");
  run("activity:rejoin:0", 0);
  until(together);
  assert.equal(sharedSnapshot(s).serial, serial);
  assert.deepEqual(pages(), [1, 1]);
});
for (const id of ["game", "listen", "window"]) {
  test(id + ": independent attention, a persisting world and repeatable visits", () => {
    for (const h of [0, 1]) {
      const { s, run, actor, together, until } = room();
      run("activity:go:" + h + ":" + (id === "game" ? "desk" : "sofa"), 26);
      run(id === "listen" ? "activity:listen:" + h : "activity:task:" + h + ":" + id);
      run("activity:join:" + (1 - h) + ":" + id, 0);
      until(together);
      const first = sharedSnapshot(s);
      run("activity:break:" + h, 0);
      until(() => s.objects.job?.phase === "pour");
      if (id === "game") run("nextWorld");
      if (id === "listen") assert.equal(actor(1 - h).listening, true);
      else assert.equal(actor(1 - h).task, id);
      until(together);
      run("activity:leave:" + (1 - h), 16);
      assert.deepEqual(sharedSnapshot(s).members, [h]);
      run("activity:resume:" + (1 - h), 0);
      until(together);
      const last = sharedSnapshot(s);
      assert.equal(first.serial, last.serial);
      if (id === "game") assert.notEqual(first.world, last.world);
      if (id === "listen") assert(!s.vinyl?.request);
      assert.equal(s.objects.waterDone, 1);
    }
  });
}
for (const id of ["tv", "web", "game", "read"]) {
  test(
    "together menu: " +
      id +
      " keeps its session while either participant steps away, without starting a stream",
    () => {
      for (const j of [0, 1]) {
        const { s, run, together, until } = room();
        run("life:" + id, 50);
        const day = s.daily;
        assert(together());
        const serial = sharedSnapshot(s).serial;
        run("activity:break:" + j, 0);
        until(() => s.objects.job?.phase === "pour");
        assert.deepEqual(activitySnapshot(s).participants, [j ? "you" : "astra"]);
        const previous = day.time;
        if (id === "read") run("activity:next:" + (1 - j));
        until(together);
        assert.equal(s.daily, day);
        if (["tv", "web"].includes(id)) {
          assert.equal(day.phase, "waiting");
          assert.equal(activitySnapshot(s).projecting, false);
        } else assert(day.time > previous);
        if (id === "read") assert.equal(sharedSnapshot(s).spread, 1);
        assert.equal(s.objects.waterDone, 1);
        assert.equal(sharedSnapshot(s).serial, serial);
        run("life:end", 12);
        assert.equal(sharedSnapshot(s), null);
        assert(!s.daily);
      }
    },
  );
}

test("reader can move the open session to the bed before the visitor returns", () => {
  const { s, run, until, read, together, pages } = room();
  read();
  const serial = sharedSnapshot(s).serial;
  run("activity:leave:0", 12);
  run("activity:go:1:bed", 26);
  assert.equal(s.places.roles[1].seat, "bed");
  assert.equal(sharedSnapshot(s)?.place, "bed");
  run("activity:next:1");
  run("activity:rejoin:0", 0);
  until(together);
  assert.equal(s.places.roles[0].seat, "bed");
  assert.equal(sharedSnapshot(s).serial, serial);
  assert.deepEqual(pages(), [1, 1]);
});
test("a manually started errand never brings a visitor back unless requested", () => {
  const { s, run, read, until, together, pages } = room();
  read();
  run("activity:leave:0", 12);
  run("prop:water:0", 0);
  until(() => s.objects.job?.phase === "pour");
  run("activity:next:1");
  run(null, 50);
  assert.equal(s.objects.waterDone, 1);
  assert.equal(sharedSnapshot(s).phase, "solo");
  assert.deepEqual(pages(), [undefined, 1]);
  run("activity:rejoin:0", 0);
  until(together);
  assert.deepEqual(pages(), [1, 1]);
});

test("invalid interruption is atomic; final exit removes the invitation and returns the only loan", () => {
  const { s, run, read, pages } = room();
  read();
  run("activity:break:1:table:unknown");
  assert.deepEqual(pages(), [0, 0]);
  assert.equal(sharedSnapshot(s).phase, "together");
  run("activity:leave:0", 12);
  run("activity:exit:1", 5);
  assert.equal(sharedSnapshot(s), null);
  assert.deepEqual(s.library.loans, [null, null]);
  run("activity:rejoin:0", 9);
  assert.deepEqual(pages(), [undefined, undefined]);
});
