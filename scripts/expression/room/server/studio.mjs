import {turnPerception} from "../../../../packages/ema/src/cognition/turn-perception.ts";
import {scanActorLogSource} from "../../../../packages/ema/src/actor-store.ts";
import {chooseView,createVision,visualPacket} from "../../../../packages/ema/src/cognition/vision.ts";
import {roomEntities,details} from "../../../../packages/ema/src/worlds/hd0-vision.ts";
import { residentIdentity } from "./identity.mjs";
import { cleanView, cleanMotion } from "../scene/room-policy.mjs";
import { readStudioReply } from "../client/duplex.mjs";
import {hd0Company,hd0DeviceBusy,hd0Gestures,hd0HandsFree,hd0Local,hd0Writes} from "../../../../packages/ema/src/worlds/hd0-actions.ts";
import {touches} from "../scene/affection-policy.mjs";
import { spawn } from "node:child_process";
import { residentCommand } from "./resident.mjs";

// A read projection, not another conversation. Bind the page to the
// resident and cut it at the earliest live turn still visible in this tab.
export function historyPage(scan,actor,exclude,cursor,hash){
  const omit=new Set(exclude.map(id=>"msg_u_"+hash(JSON.stringify(["studio:default_project",id]))));
  const rows=[];
  let cut=false,found=!cursor,more=false,size=0;
  const header=scan(m=>{
    if(cut)return;
    const room=m?.world==="hd0"&&m.channel==="hd0:room";
    const legacy=m?.world==="studio"&&m.channel==="studio:chat";
    if(!(room||legacy)||typeof m.id!=="string")return;
    if(m.role!=="user"&&!(m.role==="companion"&&m.speaker===actor))return;
    if(omit.has(m.id)){cut=true;return;}
    const text=typeof m.text==="string"?m.text.trim():"";
    if(!text)return;
    const key=hash(m.id);
    if(key===cursor){cut=found=true;return;}
    if(typeof m.at!=="string"||m.at.length>64)return;
    rows.push({role:m.role,text,at:m.at,key});
    size+=text.length;
    while(rows.length>48||size>80000){
      size-=rows.shift().text.length;
      more=true;
    }
  });
  if(header?.personaId!==actor||!found||more&&!rows.length)return {ok:false};
  return {ok:true,rows:rows.map(({key,...row})=>row),...(more?{cursor:rows[0].key}:{})};
}

// Sent verbatim to the configured host. No room input goes into the shell,
// the argv, the developer session, the resident feed or its evidence log.
async function postOnHost(residentId,service,readReply,projectHistory,scan) {
  let dispose=()=>{};
  const {createInterface}=await import("node:readline");
  const lines=createInterface({input:process.stdin,crlfDelay:Infinity});
  const next=lines[Symbol.asyncIterator]();
  try {
    const {words,room,turnId,op,lens,exclude,cursor,via,begin}=JSON.parse((await next.next()).value);
    // Only data from the paired installation. Never load its executable code.
    const {readFileSync,lstatSync}=await import("node:fs");
    const base=process.env.HOME+"/.local/share/"+service+"/current/life/";
    function read(p) {
      const file=lstatSync(p);
      if(!file.isFile() || file.size>1048576)throw Error();
      return readFileSync(p,"utf8");
    }
    function identity(){
      if(read(base+"installed-resident").trim()!==residentId)throw Error();
      const entry=JSON.parse(read(base+"identities.json"))[residentId];
      if(entry.service!==service||!/^[a-z0-9_/-]+$/.test(entry.root)||!entry.root.endsWith("/"+residentId))throw Error();
      return entry;
    }
    if(op==="history"){
      const {createHash}=await import("node:crypto");
      const entry=identity();
      const path=process.env.HOME+"/.penguin/data/projects/default_project/agents/system_agent/app/data/ema/"+entry.root;
      const page=projectHistory(visit=>scan(path,visit),residentId,exclude,cursor,
        x=>createHash("sha256").update(x).digest("hex"));
      process.stdout.write(JSON.stringify(page)+"\n");
      return;
    }
    // Only the live sender owns this short-lived pipe. No frame in HTTP,
    // process arguments, persistent conversation, delivery log or actor archive.
    let channel;
    if(lens===true&&op==="send"&&room){
      const fs=await import("node:fs");
      const net=await import("node:net");
      const crypto=await import("node:crypto");
      const dir="/tmp/ema-turn-"+crypto.randomBytes(16).toString("hex");
      fs.mkdirSync(dir,{mode:0o700});
      let peer;
      const server=net.createServer(socket=>{
        socket.on("error",()=>{});
        if(peer){socket.destroy();return}
        peer=socket;
        socket.setTimeout(13500,()=>socket.destroy());
        let raw="";
        socket.setEncoding("utf8").on("data",async part=>{
          raw+=part;
          if(raw.length>768)return socket.destroy();
          if(!raw.endsWith("\n"))return;
          socket.pause();
          try{
            const {turn,actor,choice}=JSON.parse(raw);
            if(turn!==turnId||actor!==residentId)throw Error();
            process.stdout.write(JSON.stringify({sight:choice})+"\n");
            const frame=(await next.next()).value;
            if(!frame||frame.length>192000)throw Error();
            socket.end(frame+"\n");
          }catch{socket.destroy()}
        });
      });
      dispose=()=>{peer?.destroy();server.close();try{fs.rmdirSync(dir)}catch{}};
      await new Promise((ok,fail)=>server.once("error",fail).listen(dir+"/frame",ok));
      channel={nonce:dir.slice(-32),service};
    }
    const { pathToFileURL } = await import("node:url");
    const { resolveConnection, defaultMessages, ServerClient } = await import(pathToFileURL(
      process.env.HOME + "/.penguin/lib/node_modules/@prismshadow/penguin-server/dist/cli/index.js",
    ));
    const ui = defaultMessages();
    const conn = await resolveConnection({ autoStart: false }, ui);
    if (!conn.loopback || conn.autoStarted ||
        !/^http:\/\/(127\.0\.0\.1|localhost|\[::1\]):\d+$/.test(conn.baseUrl)) throw Error();
    const client = new ServerClient(conn, ui);
    const id = residentId;
    if(op==="qq-screen"){
      function pairedPin() {
        identity();
        const grant=JSON.parse(read(base+"outside-grant.json"));
        if(grant.actor!==id||!/^[a-f0-9]{64}$/.test(grant.pin))throw Error();
        return grant.pin;
      }
      // A pin narrows this host-only read. It never grants access on its own.
      const pin=pairedPin();
      const page=await client.request("POST","/api/plugins/@penguinharness/use-ema/persona/qq-screen",{id,via,begin,pin});
      if(pairedPin()!==pin)throw Error();
      process.stdout.write(JSON.stringify(page)+"\n");
      return;
    }
    const path="/api/plugins/@penguinharness/use-ema/persona/chat/receipt";
    const body={
      id, projectId:"default_project", turnId, op, ...(channel?{channel}:{}),
      ...(op==="send"?{message:words,...(room?{room}:{})}:{}),
    };
    // Negotiate once, before writing: even a broken stream may have acted.
    const result = readReply && op==="send" && room && typeof client.raw==="function"
      ? await readReply(await client.raw("POST",path+"?stream=1",Buffer.from(JSON.stringify(body))),turnId,
          ({motion})=>process.stdout.write(JSON.stringify({ok:true,id:turnId,motion})+"\n"))
      : await client.request("POST",path,body);
    if(result?.version!==1 || result.turnId!==turnId)throw Error();
    const {state,say}=result;
    const replay=op!=="send"||result.recovered;
    const value=state==="done" && typeof say==="string" && say.length<=6000
      ? {state,say,...(replay?{recovered:true}:{eyes:result.eyes,motion:result.motion,voiceId:result.voiceId})}
      : {state:["missing","working","failed","invalid","retired","conflict","uncertain"].includes(state)?state:"unknown"};
    process.stdout.write(JSON.stringify(value)+"\n");
  } catch {
    process.exitCode = 1;
  } finally { dispose(); lines.close(); process.stdin.pause(); }
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
// A Studio turn may outlast its connection to the scene. Never discard the
// action silently or ask the model twice to repair a detached turn.
export async function dispatchStudio(x,{studio,observer,affection,objects,grants,onMotion,connected}) {
  const {revision,textIfStale,lens,...message}=x;
  const frame=x.room ? observer?.read() : null;
  const view=cleanView(message.room);
  // The page offers a single physical menu. It cannot expand installation
  // permissions, turn a read-only projection into a writer, or borrow a device.
  function authorized(id,live) {
    if(hd0DeviceBusy(live.home.device)&&!hd0HandsFree(id))return false;
    if(touches.includes(id))return !!affection;
    if(hd0Gestures.some(d=>d.id===id)||id==="invite")return true;
    if(live.status!=="ready")return false;
    if(hd0Company.some(d=>d.id===id))return !!objects;
    if(hd0Writes(id))
      return objects&&(id==="break_activity"?!!live.home.active:live.home.available.includes(id));
    if(hd0Local.some(d=>d.id===id))return objects&&id==="stand";
    return true;
  }
  if(x.room){
    if(!view)return {ok:false,reason:"invalid"};
    if(!frame?.home||revision!==frame.habitat?.revision||view.doing!==frame.home.active?.[0]||
        view.awareness&&view.awareness.activity!==(frame.home.active?"working":frame.activity)){
      // Explicit fallback is a text turn, never a silent retry or a new invitation.
      if(textIfStale!==true||!view.awareness)return {ok:false,reason:"unsynced"};
      const {room,...plain}=message;
      const {motion,...safe}=await studio.send(plain);
      return {...safe,sceneChanged:true};
    }
    view.actions=view.actions.filter(id=>authorized(id,frame));
    if(view.goals){
      view.goals=view.goals.filter(id=>authorized(id,frame));
      if(!view.actions.includes("break_activity")||!view.goals.length)delete view.goals;
    }
    if(view.pending&&!authorized(view.pending,frame))delete view.pending;
    message.room=view;
  }
  // A camera grant is narrower than an action. Never move it to a new scene.
  const beforeHome=frame?.home?.rev;
  const open=f=>!!(view?.awareness&&f?.status==="ready"&&
    f.habitat?.revision===revision&&f.home&&f.home.rev===beforeHome&&
    !["sleep","shower","wash"].includes(f.home.active?.[0])&&
    !["sleep","wash","groom"].includes(view.activity));
  function validate(result) {
    if(!view)return;
    const live=observer.read();
    const skill=result.motion?.answer?view.pending:result.motion?.skill;
    // Revoke if the connection or its authority vanished. Do not replay the
    // page's body here. The World checks the original revision/serial on use.
    if(!live?.home||skill&&!authorized(skill,live)){
      delete result.motion;
      result.sceneChanged=true;
    }
  }
  // Bind the same grants immediately before handing a choice to its page.
  // A later caption must neither clear a pending invitation nor renew it.
  function authorize(result) {
    validate(result);
    if(!result.ok||result.recovered)return;
    grants?.remember({id:x.id,room:message.room,revision},result,frame);
  }
  let early;
  const offer=onMotion&&message.room ? raw=>{
    if(early||connected?.()===false)return false;
    const motion=cleanMotion(message.room,raw);
    if(!motion?.skill&&!motion?.answer&&!motion?.cancelGoal)return false;
    early={ok:true,id:x.id,motion};
    authorize(early);
    if(!early.motion)return false;
    return onMotion(early)??true;
  } : undefined;
  const admit=observer?.activate && view ? async()=>{
    if(observer.client!==x.client||connected?.()===false)return false;
    const session=await observer.activate();
    if(!session||observer.peer!==session||connected?.()===false)return false;
    grants=session.grants;
    return true;
  } : undefined;
  const result=await studio.send(message,lens===true&&open(frame)
    ? ()=>open(observer.read()) : undefined,offer,admit);
  if(!early) {
    if(connected?.()!==false)authorize(result);
  }
  else {
    const focus=result.motion?.focus;
    delete result.motion;
    if(early.sceneChanged)result.sceneChanged=true;
    else if(focus && focus!==early.motion?.focus && result.ok&&!result.recovered){
      result.motion={focus};
      validate(result);
    }
  }
  return result;
}

// Optional two-frame reply on the original POST. Without an early choice,
// even a streaming client receives the ordinary JSON response.
export async function studioResponse(x,ports,req,res) {
  const connected=()=>!res.destroyed&&!res.writableEnded;
  let streaming=false;
  const onMotion=req.headers.accept==="application/x-ndjson" ? frame=>{
    res.writeHead(200,{"Content-Type":"application/x-ndjson; charset=utf-8"});
    streaming=true;
    res.write(JSON.stringify(frame)+"\n");
    return true;
  } : undefined;
  const result=await dispatchStudio(x,{...ports,connected,onMotion});
  if(!connected())return;
  if(!streaming)res.writeHead(200,{"Content-Type":"application/json; charset=utf-8"});
  res.end(JSON.stringify(result)+(streaming?"\n":""));
}

export function studioBridge(host, { launch = spawn, exchange, register } = {}) {
  const args = exchange ? [] : residentCommand(host).slice(0, -1);
  function command(op,onMotion){
    const reader=op==="history" ? ",null,"+historyPage.toString()+",("+scanActorLogSource()+")"
      : onMotion ? ","+readStudioReply.toString() : "";
    const code = "await (" + postOnHost.toString() + ")(" + JSON.stringify(residentIdentity.id) + "," + JSON.stringify(residentIdentity.service) + reader + ")";
    return "PATH=/opt/node/node-v24.5.0-linux-x64/bin:$HOME/.local/bin:$HOME/.penguin/data/bin:$PATH " +
      "node --input-type=module -e '" + code.replaceAll("'", "'\\''") + "'";
  }
  const sent = new Set();
  let busy = false, closed = false, active = null, exposure;

  let reading=null;
  function remote(request,see,onMotion) {
    const {op,turnId}=request;
    const history=op==="history"||op==="qq-screen";
    if(exchange){
      if(op==="status")return exchange(undefined,undefined,turnId,true);
      if(op==="send")return exchange(request.words,request.room,turnId,false,see,onMotion);
      return null;
    }
    return new Promise((resolve) => {
      const child = launch("ssh", [...args,command(op,onMotion)], {
        stdio: ["pipe", "pipe", "ignore"], shell: false, windowsHide: true, timeout: op==="send" ? 120000 : 18000,
      });
      if(history)reading=child;else active = child;
      let raw = "";
      const fail = () => { child.kill(); resolve(null); };
      child.on("error", fail);
      child.stdin.on("error", fail);
      child.stdout.setEncoding("utf8");
      child.stdout.on("error", fail);
      let asked=false;
      child.stdout.on("data", part => {
        raw += part;
        if (raw.length > (history?510000:40000)) return fail();
        // Sight and an optional motor can arrive in either order or one chunk.
        while (((see&&!asked)||onMotion)&&raw.includes("\n")){
          const end=raw.indexOf("\n");
          let first;
          try{first=JSON.parse(raw.slice(0,end))}catch{return fail()}
          if(see&&!asked&&first?.sight){
            asked=true;
            void Promise.resolve().then(()=>see(first.sight)).catch(()=>undefined).then(frame=>{
              if(active===child&&!child.stdin.destroyed)child.stdin.end(JSON.stringify(frame??{})+"\n");
            });
          } else if(onMotion&&first?.ok===true&&first.id===turnId&&first.motion&&!first.recovered){
            try{onMotion(first.motion)}catch{return fail()}
            onMotion=undefined;
          } else return;
          raw=raw.slice(end+1);
        }
      });
      child.on("close", code => {
        if (active === child) active = null;
        if (reading===child)reading=null;
        if (code === 0) {
          try { return resolve(JSON.parse(raw)); } catch { /* fail closed */ }
        }
        resolve(null);
      });
      const line=JSON.stringify(request)+"\n";
      if(see)child.stdin.write(line);else child.stdin.end(line);
    });
  }

  // Only the live call owns a room, an exposure and the early motion port.
  // A status lookup and a recovered send both end at the same text receipt.
  async function turn(x,lookup,current,onMotion,admit) {
    const {client,id}=x??{};
    const fields=lookup ? ["client","id"] : ["client","id","words","confirm","room"];
    if(closed || typeof client!=="string" || !uuid.test(client) || typeof id!=="string" || !uuid.test(id) ||
       Object.keys(x).some(k=>!fields.includes(k)))return {ok:false,reason:"invalid"};
    if(!lookup){
      if(x.confirm!==true || typeof x.words!=="string" || !x.words.trim() || x.words.length>480)
        return {ok:false,reason:"invalid"};
      if(sent.has(id))return {ok:false,reason:"duplicate"};
    }
    if(busy)return {ok:false,reason:"busy"};
    const view=lookup ? undefined : cleanView(x.room);
    if(!lookup && x.room!==undefined && !view)return {ok:false,reason:"invalid"};
    busy=true;
    try {
      if(view && admit && !await admit())return {ok:false,reason:"unsynced"};
      if(!lookup){
        // Retain only nonces, including ambiguous deliveries. Never retry.
        sent.add(id);
        if(sent.size>256)sent.delete(sent.values().next().value);
      }
      if(current&&view)exposure=turnPerception(client,id,{
        current,
        select(q){
          if(typeof q?.id!=="string"||!/^[a-f0-9]{24}$/.test(q.id))return;
          const aim=chooseView(createVision(),q,{actor:residentIdentity.id,world:"hd0",now:Date.now(),
            available:true,visible:details.filter(k=>roomEntities[k].kind!=="object"),details});
          if(!aim||aim.focus!==q.focus)return;
          return {id:q.id,action:aim.action,...(aim.target?{target:aim.target}:{}),...(aim.focus?{focus:aim.focus}:{})};
        },
        validate(aim,{image,marks}){
          const input=visualPacket({image,marks,focus:aim.focus},roomEntities);
          if(input)return {image:input.part.image_url,marks:input.marks};
        }
      });
      const emit=view&&onMotion ? motion=>!closed&&(onMotion?.(motion)??false) : undefined;
      const result=lookup ? await remote({op:"status",turnId:id}) :
        await remote({op:"send",turnId:id,words:x.words.trim(),room:view,...(exposure&&{lens:true})},exposure?.request,emit);
      if(closed)return {ok:false,reason:"unknown"};
      const state=result?.state;
      if(lookup && state==="missing")sent.delete(id);
      if((lookup || state) && state!=="done")return {ok:false,reason:state??"unknown"};
      const say=typeof result==="string" ? result : result?.say;
      if(typeof say!=="string" || say.length>6000 || (!say.trim() && state!=="done"))
        return {ok:false,reason:"unknown"};
      if(lookup || result.recovered)return {ok:true,id,say,recovered:true,sceneChanged:true};
      const eyes=exposure?.receipt(result.eyes);
      const voice=say && result.voiceId && register?.(client,id,{messageId:result.voiceId});
      const motion=cleanMotion(view,result.motion);
      return {ok:true,id,say,...(eyes&&{eyes}),...(voice&&{voice:true}),...(motion&&{motion})};
    } catch { return {ok:false,reason:"unknown"}; }
    finally { onMotion=undefined; exposure?.close(); exposure=undefined; busy=false; }
  }

  return {
    lookup:x=>turn(x,true),
    send:(x,current,onMotion,admit)=>turn(x,false,current,onMotion,admit),
    async screen(x){
      const {client,via,begin}=x;
      if(closed||reading||!uuid.test(client)||!["phone","computer"].includes(via)||!Number.isSafeInteger(begin)||
        Object.keys(x).some(k=>!["client","via","begin"].includes(k)))return {ok:false};
      try{
        const page=await remote({op:"qq-screen",via,begin});
        if(!closed&&page?.ok===true&&page.via===via&&page.begin===begin&&Array.isArray(page.rows)&&
          page.rows.length<=12&&page.rows.every(m=>["peer","self"].includes(m.side)&&
            Number.isSafeInteger(m.at)&&typeof m.text==="string"&&m.text.length<=1000))
          return {ok:true,via,begin,rows:page.rows.map(({side,text,at})=>({side,text,at}))};
      }catch{}
      return {ok:false};
    },
    async history(x){
      const {client,exclude,cursor}=x;
      if(closed||reading||!uuid.test(client)||!Array.isArray(exclude)||exclude.length>48||
        exclude.some(id=>typeof id!=="string"||!uuid.test(id))||
        (cursor!==undefined&&(typeof cursor!=="string"||!/^[a-f0-9]{64}$/.test(cursor)))||
        Object.keys(x).some(k=>!["client","exclude","cursor"].includes(k)))return {ok:false};
      try{
        const page=await remote({op:"history",exclude,cursor});
        if(page?.ok&&Array.isArray(page.rows)&&page.rows.length<=48&&page.rows.every(m=>
          ["user","companion"].includes(m.role)&&typeof m.text==="string"&&typeof m.at==="string"))
          return {ok:true,rows:page.rows.map(({role,text,at})=>({role,text,at})),...(page.cursor?{cursor:page.cursor}:{})};
      }catch{}
      return {ok:false};
    },
    view(x){return exposure?.exchange(x)??{ok:true}},
    close() {
      closed = true; exposure?.close();
      reading?.kill();active?.kill();
    },
  };
}
