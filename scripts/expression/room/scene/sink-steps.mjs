import {washTimes} from "./dish-layout.mjs";
import {newStool,stairTime,support} from "./stool.mjs";

// Local task timing from simulation time only. Do not poll the renderer for
// readiness. One trip may contain a single dirty bowl, not necessarily both.
const drawerTime=1.08, climb=2*stairTime, dock=2.15, rack=1.87;
const cycle=washTimes.scrub+washTimes.drain+rack;
export const sinkDuration=count=>2*(drawerTime+climb)+dock+count*cycle;
export function sinkStep(slots,elapsed){
  const q=newStool();
  let t=Math.max(0,elapsed);
  const state={slot:slots[0],stool:q,drawer:1,flow:false,racked:0};
  function stage(phase){
    q.height=support(q).height;
    return {...state,phase,t};
  }
  if(t<drawerTime){state.drawer=t/drawerTime;return stage("deploy")}
  t-=drawerTime;
  if(t<dock)return stage("dock");
  t-=dock;
  if(t<climb){q.stage="up";q.u=t/stairTime;return stage("ascend")}
  t-=climb;q.stage="stand";q.u=2;
  for(const slot of slots){
    state.slot=slot;
    if(t<washTimes.scrub)return stage("scrub");
    t-=washTimes.scrub;
    if(t<washTimes.drain){
      state.flow=t>=washTimes.start && t<washTimes.stop;
      return stage("rinse");
    }
    t-=washTimes.drain;
    if(t<rack)return stage("rack");
    t-=rack;
    state.racked++;
  }
  if(t<climb){q.stage="down";q.u=2-t/stairTime;return stage("down")}
  t=Math.min(drawerTime,t-climb);q.stage="floor";q.u=0;state.drawer=Math.max(0,1-t/drawerTime);
  return stage("stow");
}
