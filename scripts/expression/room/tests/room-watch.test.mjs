import test from 'node:test';
import assert from 'node:assert/strict';
import {setImmediate as flush} from 'node:timers/promises';
import {readFrame,residentCommand,residentSource} from '../server/resident.mjs';
import {studioGrants} from '../server/studio-grants.mjs';
import {createTrace,stamp} from '../client/room-log.mjs';
import {together} from '../client/together.mjs';
import * as ai from '../scene/entry.mjs';
import {randomUUID} from 'node:crypto';
import {browser, channel} from './page-fixture.mjs';
import {tick, until, send, reply} from './room-fixture.mjs';

const habitat=()=>({v:1,at:'sofaWindow',hand:null,version:null,page:null,revision:1,layout:0,spines:11,
  bins:{tray:[],table:[10,9,8],night:[2],sofa:[]},vase:false});
const home=()=>({v:1,rev:9,active:null,available:[],
  state:[0,0,0,0,2,0],plants:[[0,87],[5,3],[80,50],[15,31]]});
const idle=()=>({status:'ready',activity:'resting',age:0,seq:20,auth:false,habitat:habitat(),home:home(),
  timing:{at:1797581950,since:1797573934,next:1797581956,untilEnd:false}});
const failure=()=>({status:'deferred',activity:'resting',habitat:habitat(),age:3,
  seq:22,auth:false,timing:{at:1797582000,since:1797573934,next:1797582300,untilEnd:false,fault:'timeout'}});
const project=x=>({...readFrame(x,true).value,age:x.age});
test('a bounded clock only for the operator, never a raw error, budget, model text or private thought',()=>{
  const f=failure();
  const ordinary=readFrame(f).value;
  assert.deepEqual(ordinary,{status:'deferred'});
  const cmd=residentCommand('test',{monitor:true}).at(-1);
  assert(!/resume\.json|memo|history|lingering|onMind|budget|sight|last_call/.test(cmd));
  f.timing.fault='private';f.timing.memo='private';f.habitat.txt='private';
  f.history=['private'];f.sight={note:'private'};f.budget='private';
  const p=project(f);
  assert(!JSON.stringify(p).includes('private'));
  assert.equal(p.status,'deferred');
  assert.equal(p.activity,'resting');
  assert.equal(p.habitat.at,'sofaWindow');
  assert.equal(p.habitat.spines,undefined);
  assert(!p.home);
  assert.equal(p.timing.seq,22);
  f.timing.next=NaN;assert(!project(f).timing);
  f.habitat.bins.sofa=[2];assert.equal(readFrame(f,true),null);
  assert.equal(stamp(1797582300),'16:25:00');
});
test('observed timeout is not an extra rest decision; countdown uses producer time and snapshot age',t=>{
  let clock=90000,push;
  const trace=createTrace(()=>clock);
  const watch=residentSource('@actor',{monitor:true,subscribe(send){push=send;return ()=>{};}});
  t.after(watch(trace.receive));
  push(idle());
  push({...idle(),seq:21,status:'deciding',timing:null});
  trace.receive({status:'stale'});
  assert(!trace.facts().schedule);
  const f=failure();
  push(f);
  clock+=5000;
  assert.match(trace.facts().health,/超时.*timeout/);
  assert.match(trace.facts().formal,/上次状态.*靠窗/);
  assert.match(trace.facts().schedule,/重试 16:25:00.*4分52秒/);
  assert(!trace.events().some(e=>e.type==='revision'));
  const fresh=idle();fresh.seq=23;fresh.habitat.revision=2;
  push(fresh);push(fresh);push(f);
  assert.equal(trace.events().filter(e=>e.type==='revision').length,1);
  assert.equal(trace.facts().code,'ready');
});
test('shelf and reader: compare official vs staged, not a claim of awareness; stale masks positions',()=>{
  const trace=createTrace(), frame=idle(), player={house:{layout:0,revision:1},library:{bins:habitat().bins,loans:[null,null]}};
  trace.receive(project(frame));
  assert.deepEqual(trace.book(player,2),['床头柜','床头柜','不在可见范围']);
  frame.habitat.bins.night=[];frame.habitat.bins.sofa=[2];frame.habitat.layout++;
  trace.receive(project(frame));
  assert.deepEqual(trace.book(player,2),['沙发','床头柜','在可见范围']);
  player.library.loans=[2,null];assert.match(trace.facts(player).sync,/暂缓/);
  assert.equal(trace.book(player,2)[1],'你手里');
  trace.receive({status:'stale'});assert.equal(trace.book(player,2),null);
  for(let i=0;i<55;i++)trace.move('blocked',2,'night','sofa','held');
  assert.equal(trace.events().length,40);
  trace.clear();assert.equal(trace.events().length,0);
  assert(!trace.report(player,2).includes('床头柜'));
});
function openWatch(t, frame, interactive = false, share = false) {
  const flags = ['data-together'];
  if (interactive) flags.push('data-studio-chat', 'data-visit');
  if (share) flags.push('data-attune', 'data-life-link');
  const tab = browser(t, flags);
  const {links, wire, connect} = channel();
  const books = Symbol.for('HD0.shared.books'), original = globalThis[books];
  const label = {}, button = {}, notes = [], lines = [];
  const find = tab.document.querySelector;
  tab.document.querySelector = q => q === 'header .id small' ? label : q === '#call' ? button : find(q) ?? {};
  const s = ai.initial(), live = {s, ai};
  ai.liveStage(s);
  const view = together(assert.fail, text => notes.push(text), () => live,
    line => { lines.push(line.say); return true; }, {client: randomUUID(), connect, busy: () => !!live.draft});
  const close = () => tab.window.dispatchEvent(new Event('pagehide'));
  t.after(() => {
    if (original === undefined) delete globalThis[books];
    else globalThis[books] = original;
  });
  assert.equal(links.length, 1);
  links[0].connected();
  links[0].observe(frame);
  view.tick();
  async function checkReadOnly() {
    assert.equal(s.places.roles[1].seat, 'sofa');
    await globalThis[books](2, 'night', 'sofa');
    assert(!s.itemTrip);
    assert.match(notes.at(-1), /暂时没动书/);
  }
  return {s, live, view, notes, lines, label, button, tab, checkReadOnly, place:globalThis[books], links, wire, close};
}

test('a last reported pose helps the visitor find her but is not a live scene to call or write into', async t => {
  const {s, view, notes, wire, checkReadOnly, close} = openWatch(t, project(failure()), true);
  view.info();
  assert.match(notes[0], /timeout.*16:25/);
  assert(!view.synced(s));
  view.frame();
  view.contact.call();
  await checkReadOnly();
  assert.deepEqual(wire, []);
  close();
});

test('without Studio, sitting beside a reader does not call her or open a visit', t => {
  const reader = project({...idle(), activity: 'reading'});
  const {s, view, links, wire, button, close} = openWatch(t, reader);
  assert(view.synced(s));
  view.info();
  view.frame();
  const pose = [s.a.x, s.a.z, s.a.yaw];
  ai.perform(s, 'mySofa');
  tick(s, 22 * 30);
  view.tick();
  view.frame();
  assert.equal(s.places.roles[0].seat, 'sofa');
  assert.equal(s.activities.actors[1].task, 'read');
  assert.deepEqual([s.a.x, s.a.z, s.a.yaw], pose);
  assert(!button.hidden && view.contact);
  assert(view.writable(s));
  assert.equal(links.length, 1);
  assert.deepEqual(wire, []);
  close();
});

test('a page replaced by another visitor keeps the public picture, not private speech or the right to reclaim it', t => {
  const {s, view, tab, links, wire, lines, close} = openWatch(t, project(idle()), true);
  view.frame();
  assert.deepEqual(wire, []);
  tab.button("开始来访").onclick();
  const [visit] = wire;
  assert(visit.chat);
  const [original] = links;
  original.replaced();
  assert(!view.contact.stream);
  assert.match(tab.status.textContent, /另一页.*仅观察/);
  original.receive({type: 'offer', kind: 'say', id: '1', text: '另一页的私语。', chat: visit.chat});
  const next = idle();
  next.habitat.at = 'desk';
  next.habitat.revision++;
  next.seq++;
  original.observe(project(next));
  view.tick();
  view.frame();
  view.info();
  assert(view.synced(s) && !view.writable(s));
  assert.equal(s.house.revision, next.habitat.revision);
  assert(!original.closed);
  assert.equal(links.length, 1);
  assert.deepEqual(wire, [visit]);
  assert.deepEqual(lines, []);
  tab.button("开始来访").onclick();
  assert(original.closed);
  assert.equal(links.length, 2);
  links[1].connected();
  links[1].observe(project(next));
  view.tick();
  view.frame();
  assert(view.writable(s));
  assert(wire[1].chat && wire[1].chat !== visit.chat);
  close();
});

const monitored=()=>({...failure(),home:home()});
const thinking=()=>({...idle(),status:'deciding'});
test('a fresh observed room survives a transient planner failure without upgrading the planner',()=>{
  const raw=monitored();
  raw.home.memo='private';
  assert.deepEqual(readFrame(raw).value,{status:'deferred'});
  for(const fault of ['timeout','transport','connection','stream','upstream']){
    raw.timing.fault=fault;
    const f=project(raw);
    assert.equal(f.status,'deferred');assert.equal(f.activity,'resting');
    assert.deepEqual(f.habitat,habitat());
    assert.equal(f.home.rev,9);assert.equal(f.timing.fault,fault);
    assert(!JSON.stringify(f).includes('private'));
  }
  const t=thinking();delete t.timing;
  assert.equal(project(t).status,'deciding');
  assert.deepEqual(project(t).home,home());
  assert(!readFrame(idle()).value.home,'ordinary viewers do not receive object permissions');
});
test('a pose, incomplete state, blocked planner or denied account cannot authorize use of the room',()=>{
  for(const alter of [f=>delete f.home,f=>delete f.habitat,f=>delete f.timing,f=>f.status='blocked',
    f=>f.auth=true,
    ...['auth','quota','usage','action','request','setup','format'].map(k=>f=>f.timing.fault=k)]){
    const raw=monitored();alter(raw);
    assert(!project(raw).home);
  }
  for(const alter of [f=>f.home.state[0]=9,f=>f.habitat.bins.sofa=[2],f=>f.habitat.spines=1]){
    const raw=monitored();alter(raw);
    assert.equal(readFrame(raw,true),null);
  }
  assert(!readFrame({...monitored(),status:'stale'},true));
});
test('a cached, staged or already occupied seat cannot authorize a shared reading', () => {
  const id = randomUUID(), revision = 1;
  const invite = {id, revision, room: {actions: ['read_with']}};
  const reply = {id, ok: true, motion: {skill: 'read_with'}};
  const request = {type: 'seat', id: '1', request: {id, revision, seat: 'sofaInner', kind: 'read'}};
  const ready = project(idle());
  const occupied = project({...idle(), habitat: {...habitat(), hand: 3, version: 1, page: 1}});
  for (const frame of [project(monitored()), project(thinking()), readFrame(idle()).value, occupied]) {
    const grants = studioGrants();
    grants.remember(invite, reply, frame);
    assert(!grants.consume(request));
  }
  const grants = studioGrants();
  grants.remember(invite, {...reply, recovered: true}, ready);
  assert(!grants.consume(request));
  grants.remember(invite, reply, ready);
  for (const change of [{kind: 'tea'}, {id: randomUUID()}, {revision: 2}])
    assert(!grants.consume({...request, request: {...request.request, ...change}}));
  assert(!studioGrants().consume(request), 'a different page has no invitation');
  assert.deepEqual(grants.consume(request), request);
  assert(!grants.consume(request));
});

test('a delayed planner does not stop a deliberate call or turn viewing into a visit', async t => {
  const f = project(monitored());
  const {s, view, label, wire, checkReadOnly, close} = openWatch(t, f, true);
  assert(view.synced(s) && !view.writable(s));
  assert.equal(s.house.dwelling.rev, 9);
  assert.match(label.textContent, /房间已同步.*自主决定超时/);
  const trace = createTrace();
  trace.receive(f);
  const facts = trace.facts(s);
  assert.match(facts.sync, /已同步/);
  assert.match(facts.health, /timeout/);
  assert.doesNotMatch(facts.formal, /上次状态/);
  await checkReadOnly();
  view.frame();
  assert(view.writable(s));
  assert.deepEqual(wire, []);
  view.contact.call();
  assert.deepEqual(wire.map(frame => frame.type), ['call']);
  assert(view.writable(s));
  close();
  assert(!view.synced(s));
});

test('while she is deciding, placing a book needs neither tea access nor activity sharing', async t => {
  const f = thinking();
  const {s, view, tab, links, wire, place, close} = openWatch(t, project(f), true, true);
  view.frame();
  tab.toggle('共享现场');
  tab.button('开始来访').onclick();
  assert.equal(wire[0].type, 'view');
  assert(view.writable(s));
  assert(!s.house.objectsGranted);
  place(2, 'night', 'sofa');
  const uses = () => wire.filter(frame => frame.type === 'use');
  until(s, () => uses().length, 60, view.frame);
  const [{id}] = uses();
  const move = {book:2, source:'night', dest:'sofa', layout:0, revision:1};
  assert.deepEqual(uses(), [{type:'use', id, move}]);
  assert.deepEqual(s.library.bins.night, [2]);
  links[0].receive({type:'used', id, ok:true, layout:1});
  await flush();
  f.habitat.bins.sofa.push(f.habitat.bins.night.pop());
  f.habitat.layout++;
  f.seq++;
  links[0].observe(project(f));
  view.tick();
  until(s, () => !s.itemTrip, 10, view.frame);
  assert.deepEqual(s.library.bins.sofa, [2]);
  assert.equal(s.house.dwelling.rev, f.home.rev);
  assert.equal(uses().length, 1);
  assert(!wire.some(frame => frame.share || frame.activity));
  close();
});

for (const [change, outcome] of [
  ['none', 'a sip can finish without a confirmed book count'],
  ['scene', 'a reset room cannot inherit the old sip'],
  ['stream', 'a reconnected visitor cannot inherit the old sip'],
]) {
  test('while she is deciding, ' + outcome, async t => {
    const f = thinking();
    if (change === 'scene') delete f.habitat.layout;
    else delete f.habitat.spines;
    if (change === 'none') delete f.timing;
    Object.assign(f.home, {cups: [150, 0], visitor: ['drink']});
    const {s, live, view, tab, links, wire, notes, checkReadOnly, close} = openWatch(t, project(f), true, true);
    ai.setWorldObjects(s, true);
    tick(s, 20);
    view.frame();
    const stream = view.contact.stream;
    assert(stream && view.synced(s) && !view.writable(s));
    await checkReadOnly();
    const request = {skill: 'drink', serial: f.home.rev, revision: f.habitat.revision};
    const uses = () => wire.filter(frame => frame.type === 'use');
    tab.toggle('共享现场');
    view.useHouse(request);
    until(s, () => s.itemTrip?.claim.phase === 'use', 60, view.frame);
    assert.equal(s.places.roles[0].seat, 'sofa');
    assert.equal(ai.surroundings(s).activity, 'drink');
    assert.deepEqual(uses(), [], 'walking up to the cup has not taken a sip');

    // Even an identical layout, revision and full cup cannot transfer the old gesture.
    if (change === 'scene') {
      live.s = ai.initial();
      ai.liveStage(live.s);
      ai.setWorldObjects(live.s, true);
    } else if (change === 'stream') {
      links[0].replaced();
      tab.button('开始来访').onclick();
      links[1].connected();
      links[1].observe(project(f));
    }
    view.tick();
    view.frame();
    assert(view.synced(live.s) && view.contact.stream);
    assert.equal(view.contact.stream === stream, change !== 'stream');
    assert.equal(live.s.house.dwelling.cups[0], 150);
    until(s, () => s.itemTrip?.claim.phase === 'commit');
    assert.notEqual(ai.surroundings(s).activity, 'drink');
    await flush();
    if (change !== 'none') {
      assert.deepEqual(uses(), []);
      assert(!s.itemTrip);
      assert.notEqual(ai.surroundings(live.s).activity, 'drink');
      assert.match(notes.at(-1), /实况已变化.*重新选择/);
    } else {
      const [use] = uses();
      assert(use?.id);
      assert.deepEqual(uses(), [{type: 'use', id: use.id, ...request}]);
      live.draft = '只在输入框里';
      view.contact.sample();
      assert(wire.at(-1).busy);
      links[0].receive({type: 'used', id: use.id, ok: true, serial: ++f.home.rev});
      await flush();
      assert.notEqual(ai.surroundings(s).activity, 'drink');
      f.home.cups[0] = 100;
      f.seq++;
      links[0].observe(project(f));
      // Esc clears this busy flag between the world event and the next draw.
      live.draft = '';
      view.contact.sample();
      assert.equal(view.contact.stream, stream, 'a cup update is not a loss of access');
      assert.equal(links.length, 1);
      assert.equal(wire.at(-1).type, 'view');
      assert(!wire.at(-1).busy);
      assert(!JSON.stringify(wire).includes('只在输入框里'));
      view.tick();
      until(s, () => !s.itemTrip);
      assert.equal(s.house.dwelling.cups[0], 100);
      assert.equal(uses().length, 1);
      assert(!wire.some(frame => frame.share || frame.activity));
      tab.toggle('共享现场');
      const latest = wire.findLast(frame => frame.type === 'view');
      assert(latest.share);
      assert.equal(latest.activity, ai.surroundings(s).activity);
      assert(!wire.some(frame => frame.activity === 'drink'), 'later sharing cannot reveal a private sip');
    }
    close();
  });
}

for (const leave of [false, true]) {
  test('an accepted reading seat is confirmed only for the same finished approach, leave=' + leave, async t => {
    const {s, view, links, wire, close} = openWatch(t, project(idle()), true);
    view.frame();
    ai.perform(s, 'mySofa');
    tick(s, 22 * 30);
    ai.perform(s, 'activity:task:0:read');
    tick(s, 25 * 30);
    const book = s.activities.actors[0].book;
    assert(book);
    reply(s, send(s, '和我一起看吗？'), 'read_with');
    view.frame();
    assert(!wire.some(frame => frame.type === 'seat'));
    assert(ai.confirmCompany(s, true));
    until(s, () => s.house.pair?.phase === 'joined');
    const {pair, arrival} = s.house;
    assert(arrival && !pair.confirmed);
    view.frame();
    view.frame();
    const seating = wire.filter(frame => frame.type === 'seat');
    assert.equal(seating.length, 1);
    const [request] = seating;
    assert.deepEqual(request.request, arrival);
    if (leave) ai.endCompany(s);
    links[0].receive({type: 'used', id: request.id, ok: true});
    await flush();
    assert.equal(!!pair.confirmed, !leave);
    assert.equal(s.activities.actors[0].book, book);
    close();
  });
}
