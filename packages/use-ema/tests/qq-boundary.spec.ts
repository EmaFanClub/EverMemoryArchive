import type { WorldClient } from "../src/world-client.js";
import {appendFileSync,mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {it,expect,vi} from "vitest";
import {EmaMediaScratchpad,ensureEmaGlobalConfig,loadEmaGlobalConfig,SimpleEmaRouter,
  updateEmaWorldConfig} from "@prism-shadow/EverMemoryArchive";
import {registerHubCognitiveRoutes} from "../src/routes/hub-cognitive-routes.js";
import type {SenseRuntime} from "../src/services/sense-runtime.js";
import {createUseEmaRoutes} from "../src/routes.js";
import {createPersona} from "../src/module.js";
import {createCompanionRuntime} from "../src/services/companion-runtime.js";
import {postOnce,canContact} from "../src/services/qq-delivery.mjs";

// No adapter calls, real HTTP boundary, ledger, actor selection and scheduler.
it.each([true,false])("uses the pinned actor's actual quiet policy; owned clock=%s", async owned=>{
  const dataRoot=mkdtempSync(join(tmpdir(),"ema-boundary-"));
  const actor="reader", channelId="qqbot:group:testroom";
  const time=Date.parse("2026-06-18T01:15:00+08:00");
  vi.useFakeTimers({now:time});
  const cfg=ensureEmaGlobalConfig({dataRoot});
  createPersona({id:actor,name:"Reader",summary:"testing",owner:"Test"},cfg.personasDir,cfg);
  updateEmaWorldConfig(cfg.configPath,w=>{w.bindings={qqbot:actor};w.qqbot={default_persona:actor};});
  appendFileSync(cfg.configPath,`
[activities.personas.reader]
world="qqbot"
channel_id="qqbot:group:testroom"
scope="private"
allow_route_drift=false
[activities.personas.reader.quiet_policy]
mode="enforce"
time_zone="Asia/Shanghai"
quiet_hours_start_minute=${owned?0:1410}
quiet_hours_end_minute=${owned?0:450}
recent_user_grace_minutes=0
daily_proactive_cap=1
`);
  const router=new SimpleEmaRouter(),hub={router} as unknown as WorldClient;
  let posts=0;
  router.serve("/world/qqbot/actions/message.post",ctx=>{
    posts++;
    return {ok:true,channelId:(ctx.body as any).channelId,result:{id:"fixture-ack"}};
  });
  const mediaScratchpad=new EmaMediaScratchpad({dir:join(dataRoot,"scratchpad")});
  let claimed=owned;
  const runtime=createCompanionRuntime({dataRoot,emaConfig:loadEmaGlobalConfig(cfg.configPath),
    worldClient:hub,actors:{ownsClock:id=>claimed&&id===actor,
      port:()=>undefined,space:()=>undefined,status:()=>({state:"unmanaged"})},
    mediaScratchpad});
  try {
    runtime.start();
    const scheduler=runtime.activitySchedulers.get(actor)!;
    const snapshot={state:"online" as const, activity:"reading", attention:"ready", nextAt:time/1000+180};
    registerHubCognitiveRoutes({router},{companion:runtime,senses:{} as SenseRuntime,
      actors:{status:id=>owned&&id===actor?snapshot:{state:"unmanaged"}}});
    const status=async()=>{
      const response=await router.app.request("/world/activity/status?persona="+actor);
      expect(response.status).toBe(200);
      return (await response.json() as any).status;
    };
    expect((await status()).actor).toEqual(owned?snapshot:undefined);
    expect(posts).toBe(0);
    expect(scheduler.getStatus().timerActive).toBe(!owned);
    if(owned)expect(await scheduler.runTick({dryRun:false})).toMatchObject({skipped:true,reason:"actor_owned"});
    const app=createUseEmaRoutes({worldClient:hub,checkProactiveOutboundBrake:runtime.checkProactiveOutboundBrake});
    const results:string[]=[];
    const send=async(body:object)=>{
      const response=await app.fetch(new Request("http://localhost/api/plugins/@penguinharness/use-ema/world/qqbot/actions/message.post",
        {method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)}));
      const reply=await response.json() as any;
      results.push(reply.error||"ok");
      return reply;
    };
    const now=time/1000;
    expect(canContact(now,"unknown",0,true)).toBe(true);
    const attempt=()=>postOnce({channel:channelId,pin:"pin"},{pin:"pin",anytime:true},"一起聊天吗？",now,now,send);
    expect(await attempt()).toEqual(owned?{status:"sent",id:"fixture-ack"}:{status:"cancelled"});
    expect(results[0]).toBe(owned?"ok":"quiet_policy_blocked:quiet_hours");
    expect(await attempt()).toEqual({status:"cancelled"});
    if(owned)expect(results[1]).toContain("daily_cap_reached");
    await send({channelId:channelId+"other",proactive:true,content:"test"});
    expect(results[2]).toContain("route_mismatch");
    expect(posts).toBe(owned?1:0);
    expect(scheduler.getStatus().timerActive).toBe(!owned);
    if (!owned) {
      const dispose=vi.spyOn(scheduler,"dispose");
      claimed=true;
      const delivery=runtime.getOrCreateActivityScheduler(actor,cfg,{startTimer:true})!;
      expect(delivery).not.toBe(scheduler);
      expect(dispose).toHaveBeenCalledOnce();
      expect(delivery.deliveryOnly).toBe(true);
      expect(delivery.getStatus().timerActive).toBe(false);
    }
  } finally { runtime.dispose();mediaScratchpad.dispose();vi.useRealTimers();rmSync(dataRoot,{recursive:true,force:true}); }
});
