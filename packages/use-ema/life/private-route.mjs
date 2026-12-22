// Neither actor nor browser supplies an address, handle, project or HTTP target.
// Only an operator-pinned route of the existing active plugin is eligible.
import {readFileSync} from "node:fs";
import {createRequire} from "node:module";
import {createHash} from "node:crypto";
import {resolve,join} from "node:path";
import {pathToFileURL,fileURLToPath} from "node:url";
const read=name=>JSON.parse(readFileSync(new URL(name,import.meta.url),"utf8"));
export function routeFor(actor,config,live){
 const qq=config?.world?.qqbot,t=config?.activities?.personas?.[actor];
 const ch=t?.channel_id,groups=qq?.observer_groups,map=qq?.observer_group_map;
 if(!actor||!qq?.app_id||config.world.bindings?.qqbot!==actor||qq.default_persona!==actor||
    !/^qqbot:group:[\w-]{5,160}$/.test(ch)||t?.world!=="qqbot"||t.allow_route_drift!==false||
    !Array.isArray(groups)||groups.length!==1||!groups[0]||!map||Object.keys(map).length!==1||
    String(map[ch]??map[ch.slice("qqbot:group:".length)])!==String(groups[0])||
    live?.configured!==true||live?.gatewayState!=="ready"||live.defaultPersona!==actor||
    String(live.appId)!==String(qq.app_id)||!Array.isArray(live.proactiveGroupPermissions)||
    live.proactiveGroupPermissions.some(x=>x.channelId===ch&&x.status!=="allowed"))return;
 const key=JSON.stringify([actor,String(qq.app_id),ch,String(groups[0])]);
 return {channel:ch,pin:createHash("sha256").update(key).digest("hex")};
}
export async function postOnce(target,grant,text,stamp,now,post){
 const hour=(Math.floor(now/3600)+8)%24;
 if(!target?.pin||grant?.pin!==target.pin||!Number.isSafeInteger(now)||!Number.isSafeInteger(stamp)||now-stamp<0||now-stamp>=30||
    (grant.anytime!==true&&(hour<9||hour>=22))||typeof text!=="string"||
    !/^[\p{L}，。！？、～~…,. !?]{2,56}$/u.test(text))return false;
 const res=await post({channelId:target.channel,content:text,proactive:true});
 return res?.ok===true&&res.channelId===target.channel&&!!res.result?.id;
}
// This links an ACK from the same World, never an extra post or a history scan.
export function captureOffer(ema,home,actor,cfg,target,at,invitation){
 if(!invitation||!target)return;
 const q=cfg.world.qqbot;
 const people=Object.entries(q.observer_user_map??{}).filter(([,id])=>String(id)!==String(q.observer_bot_user_id));
 if(people.length!==1)return;
 const [open,observer]=people[0];
 const route={world:"qqbot",channel:target.channel,account:JSON.stringify([String(q.app_id),String(q.observer_groups[0])]),people:[open,"obs:"+observer]};
 const dir=join(home,".penguin/data/projects/default_project/agents/system_agent/app/data/ema/residents",actor,"personas",actor);
 const b=ema.actorBinding(dir,"default_project","studio:chat");
 if(!b||b.persona!==actor)return;
 const t=ema.sharedWorldTurn(b,route,{at,inputs:[]});
 return t&&((confirmed,now)=>t.commit({move:"offer",activity:invitation.activity,when:invitation.when},confirmed,now));
}
async function main(mode){
 const actor=readFileSync(new URL("./installed-resident",import.meta.url),"utf8").trim();
 const grant=read("./outside-grant.json");
 if(!["check","once"].includes(mode)||grant.actor!==actor)throw Error();
 const {HOME,EMA_SRC}=process.env;
 const {parse}=createRequire(join(EMA_SRC,"packages/use-ema/package.json"))("smol-toml");
 const file=join(HOME,".penguin/data/projects/default_project/agents/system_agent/app/data/ema/config.toml");
 const cfg=parse(readFileSync(file,"utf8"));
 const {resolveConnection,defaultMessages,ServerClient}=await import(pathToFileURL(join(HOME,
   ".penguin/lib/node_modules/@prismshadow/penguin-server/dist/cli/index.js")));
 const ui=defaultMessages(),conn=await resolveConnection({autoStart:false},ui);
 if(!conn.loopback||conn.autoStarted||!/^http:\/\/(127\.0\.0\.1|localhost|\[::1\]):\d+$/.test(conn.baseUrl))throw Error();
 const client=new ServerClient(conn,ui);
 const prefix="/api/plugins/@penguinharness/use-ema/world/qqbot/";
 const target=routeFor(actor,cfg,await client.request("GET",prefix+"status"));
 if(!target||target.pin!==grant.pin)throw Error();
 if(mode==="check"){console.log("locked");return;}
 const {text,stamp,invitation,proof}=JSON.parse(readFileSync(0,"utf8"));
 const {accessReady}=await import("./life-continuity.ts");
 if(!accessReady(proof,"message",stamp,Math.floor(Date.now()/1000)))throw Error();
 let finish;
 if(invitation){
   try{
    const ema=await import(pathToFileURL(join(EMA_SRC,"packages/ema/dist/cognition/actor-turn.js")));
    finish=captureOffer(ema,HOME,actor,cfg,target,Date.now(),invitation);
   }catch{ /* optional recall never retries the original delivery */ }
 }
 const ok=await postOnce(target,grant,text,stamp,Math.floor(Date.now()/1000),
    body=>client.request("POST",prefix+"actions/message.post",body));
 if(ok){try{finish?.(true,Date.now());}catch{}console.log("confirmed");}
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))
  await main(process.argv[2]).catch(()=>{process.exitCode=1;});
