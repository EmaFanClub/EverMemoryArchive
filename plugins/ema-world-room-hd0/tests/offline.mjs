// Test transport only. This uses the very same Scene as the World child,
// with the fixture clock, in-process fixture books and no real-time timer.
import { lingering } from "../resident/reading-awareness.mjs";
import { digest } from "../resident/io.ts";
import { FixtureEnergy } from "./energy.ts";
import { midnight } from "../resident/energy.ts";
import { ActorRuntime } from "../resident/service.mjs";
import { Scene } from "../runtime/scene.mjs";
import { loadLibrary } from "../runtime/reading.mjs";
export { Book } from "../runtime/reading.mjs";

export async function openActor(home,now,opts) {
  loadLibrary();
  let body;
  let prior=now;
  const openScene=async (root,saved,publish) => {
    body=await Scene.open(root,now,saved,opts);
    return {frame:body.frame(now),async send(input,at) {
      // HD0 advances before every request, including a visitor's write while
      // the actor is thinking. A repeat tick at this instant owes no time.
      const changed=body.advance(at,Math.max(0,at-prior));
      prior=at;
      try {
        const value=await body.execute(input,at);
        return {value,frame:body.frame(at)};
      } catch (error) {
        if (changed) publish(body.frame(at));
        throw error;
      }
    },async close(){}};
  };
  // Meter the fake transport here. A real actor only uses the host ledger.
  async function observe(view) {
    if (!view.valid()) throw Error("expired");
    const at=actor.turn.start, meter=actor.energy, id=meter.hold(at);
    if (id==null) throw Object.assign(Error("budget_limit"),{renew:midnight(at)});
    view.submitted();
    const {speech,...answer}=await actor.respond(view)??{};
    if (!answer.error || answer.usage) meter.settle(id,answer.usage);
    if (answer.error) throw Error(answer.cause??answer.error);
    if (speech) view.speech?.post([speech],()=>{});
    return answer;
  }
  const actor=await ActorRuntime.open(home,now,{scope:digest(home),idleUntil:at=>at+600,...opts,openScene,observe});
  actor.respond=opts.observe;
  try { actor.energy=new FixtureEnergy(home); } catch (e) { await actor.close(); throw e; }
  const close=actor.close.bind(actor);
  let closing;
  actor.close=()=>closing??=close().finally(()=>actor.energy.close());
  // Expose the actual simulation for tests which place objects, turn a page
  // or inject a filesystem fault directly rather than going through Room.
  actor.tick=(now,elapsed,clock=()=>now)=>actor.step(now,clock);
  actor.decide=(now,clock=()=>now)=>{actor.next=now;return actor.step(now,clock);};
  actor.body=body;
  // Invoke a World operation without a session or clock loop. Memory fixtures
  // can arrange a prior observation independently of the foreground task.
  actor.perform=async (step,now)=>{
    const {revision=actor.habitat.revision}=step;
    // Placing a book or an earlier experience is setup, not elapsed reading.
    prior=now;
    const current=actor.turn;
    const memory=step.wish && lingering.before(actor,step.wish,now);
    actor.turn={q:actor.question(now),serial:actor.dwelling.rev,revision};
    try {
      const result=await actor.performWorld(step,()=>now);
      if (result.stage==="failed") throw Error("action");
      if (result.stage==="rejected") throw Error(result.reason);
      lingering.impress(actor,actor.turn.memory,step.os,now);
      if(memory) lingering.commit(actor,memory,now);
    } finally { actor.turn=current; }
  };
  for (const key of ["habitat","dwelling","r","activity","since","history","bili","lost","world"])
    Object.defineProperty(actor,key,{get:()=>body[key], set:v=>{body[key]=v;}});
  const persist=actor.persist.bind(actor);
  actor.persist=(...args)=>{actor.view.state=body.checkpoint();persist(...args);};
  const question=actor.question.bind(actor);
  actor.question=(at,turn)=>{actor.view.question=body.question(at);return question(at,turn);};
  actor.advance_world=(at,elapsed)=>{
    const changed=body.advance(at,elapsed);
    prior=at;
    actor.receive(body.frame(at),at,changed);
    actor.emit(at);
    return changed;
  };
  return actor;
}
