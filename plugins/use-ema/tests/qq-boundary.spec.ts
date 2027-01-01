import {WorldProcess} from "@prism-shadow/EverMemoryArchive/world/world-client";
import {mkdtempDisposableSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {DatabaseSync} from "node:sqlite";
import {it,expect,vi} from "vitest";
import { EmaMediaScratchpad } from "@prism-shadow/ema-cognition/media-scratchpad.js";
import { ensureEmaGlobalConfig, loadEmaGlobalConfig } from "@prism-shadow/ema-penguin/project.js";
import { updateEmaActivitiesPersonaSection, updateEmaWorldConfig } from "@prism-shadow/ema-penguin/project-write.js";
import {registerHubCognitiveRoutes} from "@prism-shadow/EverMemoryArchive/world/hub-cognitive-routes";
import type {SenseRuntime} from "@prism-shadow/EverMemoryArchive/sense-runtime";
import {createUseEmaRoutes} from "../src/routes.js";
import {createPersona} from "../src/module.js";
import {openInbox} from "@prism-shadow/EverMemoryArchive/inbox/inbox";
import {postOnce,canContact} from "../../ema-world-qqbot/src/delivery.ts";

// Real HTTP, configuration and ledger. The adapter never leaves this process.
it("keeps the actor's clock and applies the current QQ policy only to actual deliveries", async ()=>{
  using root=mkdtempDisposableSync(join(tmpdir(),"ema-boundary-"));
  const dataRoot=root.path;
  const actor="reader", channelId="qqbot:group:testroom";
  const time=Date.parse("2026-06-18T01:15:00+08:00");
  vi.useFakeTimers({now:time});
  const cfg=ensureEmaGlobalConfig({dataRoot});
  createPersona({id:actor,name:"Reader",summary:"testing",owner:"Test"},cfg.personasDir,cfg);
  updateEmaWorldConfig(cfg.configPath,w=>{w.bindings={qqbot:actor};w.qqbot={default_persona:actor};});
  const quietHours=(enabled:boolean)=>updateEmaActivitiesPersonaSection(cfg.configPath,actor,()=>({
    world:"qqbot",channel_id:channelId,scope:"private",allow_route_drift:false,
    quiet_policy:{
      mode:"enforce",time_zone:"Asia/Shanghai",
      quiet_hours_start_minute:enabled?1410:0,quiet_hours_end_minute:enabled?450:0,
      recent_user_grace_minutes:0,daily_proactive_cap:1,
    },
  }));
  quietHours(true);
  // A due row from an old installation remains inspectable, but cannot start a clock.
  {
    using db=new DatabaseSync(join(cfg.personasDir,actor,"activities.sqlite"));
    db.prepare(`CREATE TABLE self_schedules AS SELECT
      'past' id, ? persona_id, 'qqbot' world, ? channel_id, 'private' scope, 'commitment' kind,
      ? fire_at_ms, 'old note' note, 1 cancel_on_user_reply, 'pending' status, ? created_at_ms, ? updated_at_ms`)
      .run(actor,channelId,time-1000,time-2000,time-2000);
  }
  const hub=new WorldProcess();
  const postPath="/world/qqbot/actions/message.post";
  const acknowledgements=[undefined,"  ","fixture-ack"];
  hub.router.serve(postPath,ctx=>{
    return {ok:true,channelId:(ctx.body as {channelId:string}).channelId,result:{id:acknowledgements.shift()}};
  });
  const mediaScratchpad=new EmaMediaScratchpad({dir:join(dataRoot,"scratchpad")});
  const snapshot={state:"online" as const,activity:"reading",attention:"ready",nextAt:time/1000+180};
  const actors={port:()=>undefined,managed:()=>undefined,
    status:(id:string)=>id===actor?snapshot:{state:"unmanaged" as const}};
  const timers=vi.getTimerCount();
  const runtime=openInbox({dataRoot,emaConfig:loadEmaGlobalConfig(cfg.configPath),
    worldClient:hub,actors,mediaScratchpad});
  try {
    runtime.start();
    registerHubCognitiveRoutes(hub,{inbox:runtime,loadLatestConfig:()=>loadEmaGlobalConfig(cfg.configPath),senses:{} as SenseRuntime,actors});
    const response=await hub.router.app.request("/world/activity/status?persona="+actor);
    expect(await response.json()).toEqual({ok:true,personaId:actor,status:snapshot});
    const archive="/world/schedule?persona="+actor;
    expect(await (await hub.router.app.request(archive)).json()).toMatchObject({
      schedules:[{id:"past",status:"pending",note:"old note"}],
    });
    expect((await hub.router.app.request(archive,{method:"POST"})).status).toBe(405);
    expect(vi.getTimerCount()).toBe(timers);
    hub.checkProactiveOutboundBrake=runtime.checkProactiveOutboundBrake;
    const app=createUseEmaRoutes({worldClient:hub});
    const results:string[]=[];
    const send=async(body:object)=>{
      const response=await app.request("/api/plugins/@penguinharness/use-ema"+postPath,
        {method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)});
      const reply=await response.json() as {error?:string};
      results.push(reply.error||"ok");
      return reply;
    };
    const now=time/1000;
    expect(canContact(now,"unknown",0,true)).toBe(true);
    const attempt=()=>postOnce({channel:channelId,pin:"pin"},{pin:"pin",anytime:true},"一起聊天吗？",now,now,send);
    expect(await attempt()).toEqual({status:"cancelled"});
    expect(acknowledgements).toHaveLength(3);
    quietHours(false);
    using receipts=new DatabaseSync(join(cfg.personasDir,actor,"activities.sqlite"),{readOnly:true});
    const rows=receipts.prepare("SELECT channel_id AS channelId,adapter_message_id AS adapterMessageId FROM proactive_deliveries");
    expect(await attempt()).toEqual({status:"uncertain"});
    expect(await attempt()).toEqual({status:"uncertain"});
    expect(rows.all()).toEqual([]);
    expect(await attempt()).toEqual({status:"sent",id:"fixture-ack"});
    expect(await attempt()).toEqual({status:"cancelled"});
    await send({channelId:channelId+"other",proactive:true,content:"test"});
    expect(results).toEqual(["quiet_policy_blocked:quiet_hours","ok","ok","ok",
      "quiet_policy_blocked:daily_cap_reached:1/1","quiet_policy_blocked:route_mismatch"]);
    expect(rows.all()).toMatchObject([{channelId,adapterMessageId:"fixture-ack"}]);
    expect(vi.getTimerCount()).toBe(timers);
  } finally { await runtime.dispose();mediaScratchpad.dispose();vi.useRealTimers(); }
});
