import * as reflection from "./reflection.mjs";
import * as association from "./association.mjs";
import { readAssociations } from "../../src/cognition/semantic-memory.ts";
import { digest, record } from "../io.mjs";
import { eventsOf } from "./continuity.mjs";
import { lingering, perception } from "./reading-awareness.mjs";

export * from "./journal.mjs";
export * as continuity from "./continuity.mjs";
export { reflection };

// The host selects one implementation per resident. A replacement sees only
// local evidence; opting into the built-in notebook never lends it the actor.
export const autonomous = ({prior}) => prior();
export function bindMemory(l,make=autonomous) {
  return make?.({id:l.binding?.persona??"offline",prior:()=>notebook(l)})??null;
}

const notebook=l=>({
  restore(now,prior) {
    l.retrospect=reflection.clean(l.retrospect,now,l.library);
    l.sight=perception.clean(l.sight,l.library);
    if (l.binding && l.associations) {
      const {persona,project,space}=l.binding;
      const scope=digest(JSON.stringify(["personas/"+persona,project,space,"hd0"]));
      const graph=readAssociations({scope,now:Math.floor(now),graph:l.associations,cues:[]});
      l.associations=graph.links.length?graph:undefined;
    }
    if (prior && lingering.safe(prior.theme) && Number.isSafeInteger(prior.born) && prior.born<=now &&
        now-prior.born<86400 && record(l.lingering)) {
      const key="w"+prior.born.toString(16);
      l.lingering[key]??={kind:"wish",text:prior.theme,born:prior.born};
    }
    l.lingering=lingering.live(l.lingering,now,l.library);
  },
  events:now=>eventsOf(l,now),
  links:()=>association.evidence(l),
  concern:(key,now)=>Object.hasOwn(l.lingering,key) && lingering.present(l.lingering[key],now,l.library),
  record:event=>reflection.record(l,event),
  cue: association.cue,
  orient(q,now) {
    q.previous=q.book?l.memo:null;
    q.habitat.changes=perception.compare(l.sight,perception.visible(l),l.library);
    q.onMind=lingering.question(l,now);
  },
  observe({at,kind}) {
    if (kind!=="timer") return;
    const {q}=l.turn;
    reflection.offer(l,q,at);
    l.turn.recalled=association.recall(l,q,at);
    return q.memories;
  },
  capture:(step,now)=>lingering.capture(l,l.turn.q.onMind,now,step),
  remember(turn,at,answer) {
    if (!turn.receipt) perception.remember(l.sight,perception.visible(l));
    reflection.remember(l,turn,at,answer);
  },
});
