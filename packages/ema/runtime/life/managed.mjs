// A host supplies the grant, metered model and interruptible wait. The same
// owner that runs headless holds the lease, advances the world and commits.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { readEpisodeFeed } from "../../src/cognition/continuous-memory.ts";
import { Life } from "./service.mjs";
import { Book } from "./reading.mjs";
import { digest, read } from "./io.mjs";

function restore(l,s,now) {
  const {persona:actor,space,privateDir,source}=l.binding;
  const feed=join(privateDir,"continuous-life.json");
  if (!s) {
    if ([feed,join(privateDir,"experience.json"),l.store].some(existsSync)) throw Error("storage");
    return;
  }
  if (Number.isSafeInteger(s.legacy)) l.legacy=s.legacy;
  if (s.worldState) {
    if (s.source!==source) throw Error("invalid_binding");
    return;
  }
  // Import only existing, scoped receipts. Do not replay the previous clock.
  if (s.edition || s.link || s.activity!=="resting") throw Error("storage");
  const prior=readEpisodeFeed(read(feed),{actor,space,source},Math.trunc(now*1000)+999);
  if (existsSync(feed) && !prior) throw Error("storage");
  const old=prior?.events.filter(e=>e.world==="life" && /^life:\d{1,14}$/.test(e.id))??[];
  const job=l.dwelling.current;
  const high=Math.max(0,s.turn??0,l.habitat.revision,...old.map(e=>Number(e.id.slice(5))));
  if (!Number.isSafeInteger(high)) throw Error("storage");
  l.legacy=high;
  const memories=(s.reflections??[]).slice(-3).map((e,i)=>({id:i+1,at:e.at,feeling:e.text}));
  l.retrospect={memories,events:[],seq:memories.length};
  l.journal.adopt(high,job);
}

export async function startClock(home,binding,brain,active,report,fail,channel=null) {
  const {persona,project,space,source}=binding;
  if (digest(home)!==source || !active()) throw Error("invalid_binding");
  let l;
  try {
    l=await Life.open(home,Date.now()/1000,{
      binding,active,report,brain,restore,
      scope:digest(JSON.stringify(["personas/"+persona,project,space])),
      // An unstocked e-reader has a cursor but no readable edition.
      fetch:null,book:new Book("","","","","","\n"),
    });
    if (!active()) throw Error("invalid_binding");
    l.channel=channel;
    l.persist();
    l.emit(l.clock());
  } catch(e) {
    await l?.close();
    throw Error(e.message==="busy"?"busy":"storage");
  }
  let interrupt;
  const gate={
    wait(seconds) {
      return new Promise(resolve=>{
        const timer=setTimeout(resolve,Math.ceil(seconds*1000));
        timer.unref?.();
        interrupt=()=>{clearTimeout(timer); resolve();};
      });
    },
    interrupt(){interrupt?.();}
  };
  void l.serve(gate,()=>false).catch(err=>fail(err.message));
  return ()=>l.close();
}
