import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { speaker, conversation } from "../client/duplex.mjs";
import { voiceBridge } from "../server/voice.mjs";
import { studioBridge } from "../server/studio.mjs";
import { pair } from "./paired-fixture.mjs";
const flush = () => new Promise(r => setImmediate(r));
function gate() {
  let release;
  const promise = new Promise(r => { release = r; });
  return { promise, release };
}
const packet = () => ({ id: randomUUID(), client: randomUUID(), confirm: true });
test("neither a draft nor another client can select or replay a paid Studio bubble", async () => {
  const calls = [], x = packet();
  const voice = voiceBridge("offline", { exchange: async src => { calls.push(src); return Buffer.of(7); } });
  const bridge = studioBridge("offline", { register: voice.register,
    exchange: async () => ({ say: "回话", voiceId: "opaque", other: "private" }) });
  const r = await bridge.send({ ...x, words: "测试" });
  assert.deepEqual(r, { ok: true, id: x.id, say: "回话", voice: true });
  for (const q of [{ ...x, words: "测试" }, { ...x, confirm: false }, { ...x, client: randomUUID() },
    { ...x, id: "opaque" }, { ...x, messageId: "opaque" }]) assert.equal(await voice.take(q), null);
  assert.equal(calls.length, 0);
  const jobs = await Promise.all([voice.take(x), voice.take(x)]);
  assert.deepEqual(jobs, [Buffer.of(7), null]);
  assert.deepEqual(calls, [{ messageId: "opaque" }]);
  bridge.close(); voice.close();
});
test("a silent nod reaches Room once, without audio, an empty bubble or a replay",async()=>{
  const x=packet(), room={v:2,activity:"free",seat:"away",fish:"desk",phase:"solo",actions:["nod"]};
  const bridge=studioBridge("offline",{
    exchange:async()=>({state:"done",say:"",motion:{skill:"nod"},voiceId:"not-a-voice"}),
    register:()=>assert.fail("no voice registration"),
  });
  const received=[];
  const talk=conversation({
    send:(words,id)=>{x.id=id;return bridge.send({...x,room,words})},
    reply:line=>received.push(line),interrupt(){},pending(){},failed:assert.fail,
    speak:()=>assert.fail("no bubble"),play:()=>assert.fail("no audio"),
  });
  try {
    talk.submit("听见就点点头吧");
    await flush();
    assert.equal(talk.busy,false);
    assert.deepEqual(received,[{ok:true,id:x.id,say:"",motion:{skill:"nod"}}]);
    assert.deepEqual(await bridge.lookup({id:x.id,client:x.client}),
      {ok:true,id:x.id,say:"",recovered:true,sceneChanged:true});
  } finally {bridge.close()}
});
test("a lost synthesis response cannot be retried; no text input in the audio route", async () => {
  let count = 0;
  const voice = voiceBridge("offline", { exchange: async () => { count++; throw Error(); } });
  const x = { ...packet(), id: "encounter:29" };
  assert(!voice.register(x.client, x.id, { remark: "<tag>" }));
  assert(voice.register(x.client, x.id, { remark: "公开的短句" }));
  assert.equal(await voice.take(x), null);
  assert.equal(await voice.take(x), null);
  assert.equal(count, 1);
  voice.close();
});
test("an unplayed line belongs to the open connection, not to its successor", async t => {
  const calls = [];
  const voice = voiceBridge("offline", { exchange: async src => { calls.push(src); return Buffer.of(9); } });
  t.after(() => voice.close());
  async function aside(p, text) {
    p.page.enter();
    assert.equal(p.actor.observe().offer("turn", "say", text), true);
    await p.flush();
    const [line] = p.offers;
    assert.equal(line.voice, true);
    return { client: p.client, id: "encounter:" + line.id, confirm: true };
  }
  const p = await pair(t, { voice });
  const old = await aside(p, "刚才那句。");
  const next = await p.replace();
  assert.equal(await voice.take(old), null);
  const ticket = await aside(next, "新一句。");
  assert.equal(ticket.id, old.id);
  assert.notEqual(ticket.client, old.client);
  assert.equal(await voice.take(old), null);
  assert.equal(await voice.take({ ...ticket, text: "草稿" }), null);
  assert.deepEqual(await voice.take(ticket), Buffer.of(9));
  assert.equal(await voice.take(ticket), null);
  assert.deepEqual(calls, [{ remark: "新一句。" }]);
});
function chat(send) {
  const calls = [], seen = [], heard = [], errors = [];
  const machine = conversation({ clock: () => 10,
    send: async (words, id) => { calls.push(words); return send(words, id); },
    reply: x => seen.push(x.say), play: x => heard.push(x.say),
    interrupt() {}, pending() {}, failed: (...args) => errors.push(args),
  });
  return { machine, calls, seen, heard, errors };
}
test("burst is one follow-up; preserve both answers, voice only the latest", async () => {
  const g = gate();
  const { machine, calls, seen, heard } = chat(async (w, id) => {
    await g.promise; return { ok: true, id, say: "答" + w, voice: true };
  });
  machine.submit("甲");
  machine.submit("乙");
  machine.submit("丙");
  assert(!machine.submit("丁".repeat(478)));
  assert.deepEqual(calls, ["甲"]);
  g.release(); await flush();
  assert.deepEqual(calls, ["甲", "乙\n丙"]);
  assert.deepEqual(seen, ["答甲", "答乙\n丙"]);
  assert.deepEqual(heard, ["答乙\n丙"]);
  machine.remark({ say: "迟到", started: 7, voice: true });
  machine.remark({ say: "近旁", started: 20, voice: true });
  assert.deepEqual(heard, ["答乙\n丙", "近旁"]);
});
test("an uncertain turn blocks automatic follow-up; no lost draft", async () => {
  const { machine, calls, heard, errors } = chat(async () => { throw Error(); });
  machine.submit("前一句"); machine.submit("下一句");
  await flush();
  assert.deepEqual(calls, ["前一句"]);
  assert.equal(errors[0][2].words, "下一句");
  assert(!machine.busy); assert.equal(heard.length, 0);
});
function sound() {
  const events = [], ramps = [], nodes = [], loads = [], decodes = [];
  const stub = () => ({ disconnect() {}, connect() {} });
  const ctx = {
    currentTime: 0, state: "running", resume: async () => {},
    decodeAudioData: () => { const g = gate(); decodes.push(g); return g.promise; },
    createGain: () => ({ ...stub(), gain: { cancelAndHoldAtTime() {},
      linearRampToValueAtTime(v,t) { ramps.push([v,t]); } } }),
    createAnalyser: () => ({ ...stub(), getFloatTimeDomainData(a) { a.fill(0.12); } }),
    createBufferSource: () => ({ ...stub(), start() { nodes.push(this); }, stop(t) { this.end = t; } }),
  };
  const device = speaker({ visible: () => true, context: () => ctx, clock: () => 3,
    update: e => events.push(e), fetchAudio: (id, signal) => {
      const g = gate(); loads.push({ ...g, signal }); return g.promise;
    } });
  return { device, loads, decodes, nodes, events, ramps };
}
test("off by default, enabling does not replay; late network and decode never start after interruption", async () => {
  const { device, loads, decodes, nodes } = sound();
  const line = { id: "t", voice: true };
  await device.play(line);
  await device.toggle();
  await device.play({ ...line, started: 2 });
  assert.equal(loads.length, 0);
  const first = device.play(line);
  device.stop();
  assert(loads[0].signal.aborted);
  loads[0].release(); await first;
  assert.equal(decodes.length, 0);
  const second = device.play(line);
  loads[1].release(); await flush();
  await device.toggle();
  decodes[0].release(); await second;
  assert.equal(nodes.length, 0);
  assert(!device.busy && !device.enabled);
});
test("typing ducks, send fades, stale onended cannot cut the next line, mouth follows audio", async () => {
  const { device, loads, decodes, nodes, ramps } = sound();
  await device.toggle();
  async function speak(i) {
    const job = device.play({ id: "turn" + i, voice: true });
    loads[i].release(); await flush(); decodes[i].release(); await job;
  }
  await speak(0);
  assert(device.mouth() > 0);
  device.typing();
  assert.deepEqual(ramps.at(-1), [0.18, 0.12]);
  device.stop();
  assert.deepEqual(ramps.at(-1), [0, 0.18]);
  assert.equal(nodes[0].end, 0.19);
  assert.equal(device.mouth(), 0);
  await speak(1);
  nodes[0].onended(); assert(device.busy);
  nodes[1].onended(); assert(!device.busy);
});
