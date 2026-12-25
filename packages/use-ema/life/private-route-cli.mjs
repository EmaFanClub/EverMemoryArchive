// Only the standalone host resolves local configuration and the Penguin CLI.
import {readFileSync} from "node:fs";
import {createRequire} from "node:module";
import {join} from "node:path";
import {pathToFileURL} from "node:url";
import {privateChannel,captureOffer} from "./private-route.mjs";

const read=name=>JSON.parse(readFileSync(new URL(name,import.meta.url),"utf8"));
async function main(mode){
 const actor=readFileSync(new URL("./installed-resident",import.meta.url),"utf8").trim();
 if(!["check","once"].includes(mode))throw Error();
 const {HOME,EMA_SRC}=process.env;
 const {parse}=createRequire(join(EMA_SRC,"packages/use-ema/package.json"))("smol-toml");
 const root=join(HOME,".penguin/data/projects/default_project/agents/system_agent/app/data/ema");
 const file=join(root,"config.toml");
 const {resolveConnection,defaultMessages,ServerClient}=await import(pathToFileURL(join(HOME,
   ".penguin/lib/node_modules/@prismshadow/penguin-server/dist/cli/index.js")));
 const ui=defaultMessages(),conn=await resolveConnection({autoStart:false},ui);
 if(!conn.loopback||conn.autoStarted||!/^http:\/\/(127\.0\.0\.1|localhost|\[::1\]):\d+$/.test(conn.baseUrl))throw Error();
 const client=new ServerClient(conn,ui);
 const channel=privateChannel(actor,()=>read("./outside-grant.json"),()=>parse(readFileSync(file,"utf8")),
    (method,path,body)=>client.request(method,"/api/plugins/@penguinharness/use-ema/world/qqbot/"+path,body),
    async(cfg,target,invitation)=>{
      const {actorBinding,sharedWorldTurn}=await import(pathToFileURL(join(EMA_SRC,"packages/ema/dist/cognition/actor-turn.js")));
      const {prepareLifeDelivery}=await import(pathToFileURL(join(EMA_SRC,"packages/use-ema/dist/module.js")));
      const dir=join(root,"residents",actor,"personas",actor);
      const binding=actorBinding(dir,"default_project","studio:chat");
      if(!binding)throw Error("invalid_binding");
      return prepareLifeDelivery(dir,target.channel,
        captureOffer(sharedWorldTurn,binding,actor,cfg,target,Date.now(),invitation));
    });
 if(mode==="check"){
   if(!await channel?.open())throw Error();
   console.log("locked");return;
 }
 const {text,stamp,invitation,proof}=JSON.parse(readFileSync(0,"utf8"));
 const ack=channel?await channel(text,stamp,invitation,proof):"rejected";
 if(ack===true)console.log("confirmed");
 else if(ack==="rejected")console.log("rejected");
}
if(import.meta.main) await main(process.argv[2]).catch(()=>{process.exitCode=1;});
