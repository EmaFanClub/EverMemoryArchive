// Test transport only. This uses the very same Scene as the World child,
// with the fixture clock, in-process fixture books and no real-time timer.
import { ActorRuntime } from "../life/service.mjs";
import { Scene } from "../hd0/scene.mjs";
import { loadLibrary } from "../hd0/reading.mjs";
export { Book } from "../hd0/reading.mjs";

export async function openActor(home,now,opts) {
  loadLibrary();
  let body;
  let prior=now;
  const openScene=async (root,saved) => {
    body=await Scene.open(root,now,saved,opts);
    const frame=at=>{
      const snapshot=body.frame(at);
      snapshot.reader=body.r;
      return snapshot;
    };
    return {frame:frame(now),async send(input,at) {
      if (input.op==="sense") body.advance(at,Math.max(0,at-prior));
      prior=at;
      const value=await body.execute(input,at);
      return {value,frame:frame(at)};
    },async close(){body.r.mark();}};
  };
  const actor=await ActorRuntime.open(home,now,{...opts,openScene});
  // Expose the actual simulation for tests which place objects, turn a page
  // or inject a filesystem fault directly rather than going through Room.
  actor.tick=(now,elapsed,clock=()=>now)=>actor.step(now,clock);
  actor.decide=(now,clock=()=>now)=>actor.step(now,clock,true);
  actor.body=body;
  for (const key of ["habitat","dwelling","r","activity","since","history","bili","lost","memo","world"])
    Object.defineProperty(actor,key,{get:()=>body[key], set:v=>{body[key]=v;}});
  const persist=actor.persist.bind(actor);
  actor.persist=()=>{actor.view.state=body.checkpoint();persist();};
  const question=actor.question.bind(actor);
  actor.actions=at=>body.actions(at);
  actor.question=(at,turn)=>{actor.view.question=body.question(at);return question(at,turn);};
  actor.advance_world=(at,elapsed)=>{
    const changed=body.advance(at,elapsed);
    prior=at;
    actor.receive(body.frame(at),at);
    if (changed) actor.persist();
    actor.emit(at);
    return changed;
  };
  return actor;
}
