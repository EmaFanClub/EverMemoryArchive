import assert from "node:assert/strict";
import test from "node:test";
import { Vector3 } from "three";
import * as ai from "../scene/entry.mjs";
import { editions } from "../scene/editions.mjs";
import { dispatchStudio } from "../server/studio.mjs";
import { cleanView } from "../scene/room-policy.mjs";
import { assignLeg, legReady, retireJourney } from "../scene/places.mjs";
import { paint, reply as choose, stageFor, tick, until } from "./room-fixture.mjs";

function displayedBook(s, flat = false) {
  const volume = stageFor(s).stage.getObjectByName("personal.book.1");
  assert(volume?.visible);
  if (flat) assert(volume.getWorldDirection(new Vector3()).y > .99, "cover lies flat on the support");
  return volume.position.clone();
}
function reading(hand = null, at = "sofaWindow") {
  const s = ai.initial(), now = 1797696200;
  const frame = {
    status: "ready", activity: "reading", seq: 1, age: 0,
    timing: { at: now, since: now - 15, next: now + 120, untilEnd: false },
    habitat: {
      v: 1, at, hand, revision: 8, layout: 0, vase: false,
      bins: { table: [10, 9, 8], tray: [], night: [2], sofa: [] },
      version: editions[hand]?.version ?? null, page: hand == null ? null : 1,
    },
    home: {
      v: 1, rev: 3, active: null, available: [],
      state: [0, 0, 0, 0, 2, 0], plants: [[0, 87], [5, 3], [80, 50], [15, 31]],
    },
  };
  ai.liveStage(s);
  ai.setAffection(s, true);
  ai.setWorldObjects(s, true);
  assert(ai.mergeHome(s, frame, ai.residentPose));
  tick(s, 36);
  return { s, frame, her: s.activities.actors[1] };
}
test("reading: the same Studio menu offers a hug independent of text, without silently converting a nod", async () => {
  const { s, frame, her } = reading();
  const book = her.book;
  const seen = [];
  for (const [words, skill] of [["抱抱", "nod"], ["今天天气如何", "look"]]) {
    ai.commitVisitor(s, words);
    const t = ai.offerTurn(s);
    const result = await dispatchStudio({ room: t.view, revision: 8 }, {
      observer: { read: () => frame }, affection: true, objects: true,
      studio: { send: async ({ room }) => { seen.push(room.actions); return { ok: true, motion: { skill } }; } },
    });
    assert(choose(s, t, result.motion.skill));
    tick(s, 15);
    assert.equal(paint(s).gesture?.kind, skill);
    until(s, () => !s.house.beat);
    assert.equal(t.port.receipt.stage, "completed");
    assert(!s.house.affection && !s.wantHug && !s.hug);
    assert.equal(her.book, book);
    assert.equal(book.open, 1);
  }
  assert.deepEqual(seen[0], seen[1]);
  assert(seen[0].includes("hug") && !seen[0].includes("wave") && seen[0].includes("pat") && seen[0].includes("kiss"));
});
for (const hand of [null, 0]) {
  for (const seated of [true, false]) {
    test("reading interlude, hand=" + hand + " seated=" + seated, () => {
      const { s, frame, her } = reading(hand, hand == null ? "sofaWindow" : "sofaInner");
      if (seated) {
        ai.perform(s, "mySofa");
        until(s, () => s.places.roles[0].down === 1 && s.places.active === -1);
      }
      const { x, z } = s.p;
      if (hand != null) assert(!ai.residentActions(s).includes("hug"), "an occupied hand needs the book-rest step");
      const t = ai.offerTurn(s), b = her.book, bins = structuredClone(s.library.bins);
      const reports=[];
      t.trace.onEnd=stage=>reports.push(stage);
      assert(cleanView(t.view).actions.includes("hug"));
      assert(choose(s, t, "hug"));
      assert.equal(s.house.affection.phase, "folding");
      tick(s);
      assert(b.open < 1 && b.open > 0 && !s.hug);
      until(s, () => t.port.receipt.stage === "contact");
      assert.deepEqual(reports,[]);
      const a = s.house.affection;
      assert.equal(!!a.side, seated);
      assert((seated ? a.response : s.hug.response) > .9);
      assert.equal(paint(s).touch, a);
      assert.equal(b.open, 0);
      assert.equal(s.library.loans[1], hand);
      if (hand != null) {
        frame.habitat.page = 3;
        assert(ai.mergeHome(s, frame, ai.residentPose));
        assert.equal(her.book.open, 0);
      }
      until(s, () => !s.house.affection && her.book?.open === 1 && !s.sofa.near);
      assert.equal(t.port.receipt.stage, "completed");
      assert.deepEqual(reports,["completed"]);
      assert.equal(her.task, "read");
      assert.equal(her.book.page, hand == null ? 0 : 1);
      assert.equal(s.library.loans[1], hand);
      assert.deepEqual(s.library.bins, bins);
      assert(Math.hypot(s.p.x - x, s.p.z - z) < .001);
      assert(ai.offerTurn(s).view.actions.includes("hug"), "the resumed book can yield again");
      assert(!choose(s, t, "hug"), "resuming does not renew the old choice");
    });
  }
}
test("reading is not a general unlock: stop, disabled contact, a stale loan and an unfinished page turn still block", () => {
  for (const block of [
    s => ai.setAffection(s, false), s => ai.commitVisitor(s, "停"),
    s => { s.library.loans[1] = 4; }, s => { s.activities.actors[1].book.newLines = [[], []]; },
    s => { s.house.dwelling.active = ["cook", 1797696200, 1797696260]; },
    s => { s.house.foreground = "resting"; },
  ]) {
    const { s } = reading(3);
    const t = ai.offerTurn(s);
    block(s);
    assert(!ai.offerTurn(s).view.actions.includes("hug"));
    assert(!choose(s, t, "hug") && !s.house.affection);
  }
});
test("stop while folding, move on approach or change the room during contact: never lose the volume or replay", () => {
  for (const phase of ["folding", "walking", "contact"]) {
    const { s, frame, her } = reading(3);
    const b = her.book, t = ai.offerTurn(s), reports=[];
    t.trace.onEnd=stage=>reports.push(stage);
    assert(choose(s, t, "hug"));
    if (phase === "folding") {
      tick(s);
      ai.commitVisitor(s, "停");
    } else if (phase === "walking") {
      until(s, () => s.house.affection?.phase === "walking");
      tick(s, 1, { x: 1, z: 0 });
    } else {
      until(s, () => s.house.affection?.contact);
      assert.equal(paint(s).touch, s.house.affection);
      frame.habitat.revision++;
      frame.activity="resting"; // A real replacement, not an equivalent heartbeat.
      assert(!ai.mergeHome(s, frame, ai.residentPose));
    }
    until(s, () => !s.house.affection && her.book?.open === 1);
    assert.equal(t.port.receipt.stage, "cancelled");
    assert.deepEqual(reports,["cancelled"]);
    assert(!s.wantHug && !s.hug);
    assert.equal(s.library.loans[1], 3);
    assert.equal(her.book, b);
    assert(!choose(s, t, "hug"));
  }
});

for(const at of ["desk","sofaWindow","sofaInner","bed"])for(const kind of ["hug","pat","kiss"])
test("temporary support, route, pickup and resume: "+at+" "+kind,()=>{
  const {s,frame,her}=reading(0,at);
  const original=s.places.roles[1],home=[original.seat,original.slot],user=[s.p.x,s.p.z];
  const t=ai.offerTurn(s),reports=[];t.trace.onEnd=v=>reports.push(v);
  paint(s);
  const held = displayedBook(s), book = her.book;
  const hands = () => {
    const { leftHand, rightHand } = stageFor(s).rig.motionStatus()[1].channels;
    return [leftHand, rightHand];
  };
  assert.deepEqual(hands(), ["personal", "personal"]);
  assert(choose(s,t,kind));
  until(s,()=>s.house.affection.rest.k===1);
  const x=s.house.affection;
  assert(!paint(s).touch);
  const resting = displayedBook(s, true);
  assert(!hands().includes("personal"), "both hands have released the volume");
  assert.equal(her.book.open,0);
  frame.habitat.revision++;frame.home.rev++;
  assert(ai.mergeHome(s,frame,ai.residentPose));
  until(s,()=>t.port.receipt.stage==="contact");
  assert.equal(paint(s).touch, x);
  assert(displayedBook(s, true).distanceTo(resting) < .001, "the support did not follow her across the room");
  for (const wrist of ["HandL", "HandR"])
    assert(stageFor(s).rig.rigs[1].pos(wrist).distanceTo(resting) > .5);
  assert.equal(s.library.loans[1],0);assert.equal(her.book.open,0);
  assert.equal(x.rest.k,1);
  until(s,()=>x.phase==="retrieving");
  assert.deepEqual([s.places.roles[1].seat,s.places.roles[1].slot],home);
  assert(!paint(s).touch);
  assert(displayedBook(s, true).distanceTo(resting) < .001);
  until(s,()=>her.book.open===1);
  paint(s);
  assert.equal(her.book, book);
  assert.deepEqual(hands(), ["personal", "personal"]);
  assert(displayedBook(s).distanceTo(held) < .03, "the same volume returned to reading position");
  assert(!her.bookRest && !s.house.affection && !ai.activeActivities(s).suspended.length);
  assert(ai.activeActivities(s).active.some(a => a.id === "read" && a.roles.actor === 1 && a.volume === 0));
  assert.equal(her.book.page,0);
  assert.equal(s.library.loans[1],0);
  assert.deepEqual(reports,["completed"]);
  assert.deepEqual([s.p.x,s.p.z],user);
});

for (const phase of ["parking", "walking", "contact", "returning", "retrieving"])
test("withdrawal preserves the real support, not a second loan: " + phase, () => {
  const {s,her}=reading(3), book=her.book, t=ai.offerTurn(s), reports=[];
  t.trace.onEnd=value=>reports.push(value);
  assert(choose(s,t,"hug"));
  const x=s.house.affection, rest=x.rest;
  if (phase === "returning" || phase === "retrieving") {
    until(s, () => x.contact);
    assert.equal(paint(s).touch, x);
  }
  until(s,()=>phase==="contact" ? x.contact : x.phase===phase);
  tick(s, 12);
  if (phase === "contact") assert.equal(paint(s).touch, x);
  const distance=()=>Math.hypot(s.a.x-rest.x,s.a.z-rest.z);
  if(phase==="contact" || phase==="returning") assert(distance()>1);
  const k=rest.k;
  ai.commitVisitor(s,"停");
  ai.cancelAffection(s);
  assert.equal(rest.k,k);
  let previous=k;
  until(s,()=>{
    const snapshot=ai.activeActivities(s);
    assert.equal(her.book,book);
    assert.equal(s.library.loans[1],3);
    assert.equal(her.paused.length,0);
    if (rest.k===1) {
      assert.equal(book.open,0);
      assert(!snapshot.active.some(a=>a.resources.some(r=>/^actor:1\..*Hand$/.test(r))));
      assert.equal(snapshot.suspended.filter(a=>a.actor===1 && a.volume===3).length,1);
    } else {
      assert(distance()<.04);
      assert.equal(snapshot.suspended.length,0);
    }
    assert(rest.k<=previous && previous-rest.k<.03);
    previous=rest.k;
    return !s.house.affection && book.open===1;
  });
  assert.equal(rest.k,0);
  assert.deepEqual(reports,["cancelled"]);
  assert(!s.wantHug && !s.hug && !s.travel?.lanes.length);
});

test("a visitor's new seat wins without occupying a parked book",()=>{
  const {s,her}=reading(3), t=ai.offerTurn(s);
  assert(choose(s,t,"hug"));
  const x=s.house.affection;
  until(s,()=>x.contact);
  ai.perform(s,"mySofa0");
  until(s,()=>!s.house.affection && her.book?.open===1 && s.places?.active===-1);
  assert.equal(t.port.receipt.stage,"cancelled");
  assert.deepEqual(s.places.roles.map(r=>[r.seat,r.slot]),[["sofa",1],["sofa",0]]);
  assert.equal(x.rest.k,0);
  assert(!s.travel.lanes.length);
});

test("superseding a return leaves the support behind until an independent revisit",()=>{
  const {s,her}=reading(3), t=ai.offerTurn(s), book=her.book;
  assert(choose(s,t,"hug"));
  const x=s.house.affection;
  until(s,()=>x.phase==="returning" && s.places?.roles[1]?.phase==="walk");
  const next={};
  assert(assignLeg(s,next,"herDeskSeat"));
  until(s,()=>legReady(s,next,1));
  assert(!s.house.affection && !s.hug && !s.wantHug);
  assert.equal(t.port.receipt.stage,"cancelled");
  assert.equal(her.bookRest,x.rest);
  assert.equal(x.rest.k,1);
  assert.equal(book.open,0);
  assert.equal(ai.activeActivities(s).suspended.length,1);
  retireJourney(s,next);
  assert(assignLeg(s,next,"herSofa0"));
  until(s,()=>legReady(s,next,1) && book.open===1);
  assert.equal(her.book,book);
  assert(!her.bookRest && !ai.activeActivities(s).suspended.length);
  assert.equal(s.library.loans[1],3);
  retireJourney(s,next);
});
