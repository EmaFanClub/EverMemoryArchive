import { residentFeed, residentNode } from "./identity.mjs";
import {household} from "../scene/household-state.mjs";
import {faults,transient} from "../../../../packages/ema/src/worlds/hd0-view.ts";
// A local operator's one-way view of the existing resident service. Not a chat session.
// Run the projection at the source: even the SSH pipe must never carry page text,
// URLs, history, model output, budget, or persona contents to the renderer.
import { readHabitat } from "../scene/resident-state.mjs";
import { spawn } from "node:child_process";
import { randomInt } from "node:crypto";

// The SSH alias is supplied only when starting this dedicated process. No HTTP
// request can supply a destination, remote command, file name or identity.
export function residentCommand(host,{monitor=false}={}) {
  if (typeof host !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,126}$/.test(host))
    throw Error("请指定本机已配置的 SSH 别名");
  return ["-T","-o","BatchMode=yes","-o","StrictHostKeyChecking=yes","-o","ClearAllForwardings=yes",
    "-o","ConnectTimeout=12","-o","ServerAliveInterval=12","-o","ServerAliveCountMax=2",host,
    residentFeed(monitor)];
}

const statuses = ["ready","deciding","deferred","blocked","stale"];
const actions = ["reading","browsing","resting"];
const stale = () => ({status:"stale"});
const freshness = 32_000;
const lease = 38_000;

// Do not renew timestamps on duplicate/reordered data, session loss or malformed input.
export function readFrame(x,monitor=false) {
  if (!x || !Number.isSafeInteger(x.seq) || x.seq < 0 || !Number.isSafeInteger(x.age) ||
    x.age < 0 || x.age >= freshness/1000 || !statuses.includes(x.status) ||
    typeof x.auth !== "boolean" || x.status==="stale") return null;
  if (x.status === "ready" && (!actions.includes(x.activity) || x.auth)) return null;
  const value = {status:x.status};
  if (x.status==="ready") value.activity=x.activity;
  if (x.status==="ready" && x.habitat!==undefined){
    const h=readHabitat(x.habitat);
    if(!h)return null;
    value.habitat=h;
    if(monitor&&x.home!==undefined){
      const w=household(x.home);
      if(!w||w.active&&h.hand!=null)return null;
      value.home=w;
    }
  }
  if (x.status==="deferred" && x.auth) value.reason="auth";
  if(monitor){
    const t=x.timing, epoch=n=>Number.isSafeInteger(n)&&n>=946684800&&n<4102444800;
    if(t && [t.at,t.since,t.next].every(epoch)&&t.since<=t.at){
      value.timing={at:t.at,since:t.since,next:t.next,untilEnd:t.untilEnd===true,seq:x.seq};
      if(["deferred","blocked"].includes(x.status)&&faults.includes(t.fault))value.timing.fault=t.fault;
    }
    if(x.status!=="ready" && actions.includes(x.reference?.activity)){
      const habitat=readHabitat(x.reference.habitat);
      if(habitat)value.reference={activity:x.reference.activity,habitat};
      if(habitat && Number.isSafeInteger(habitat.layout) && value.timing && !x.auth &&
          ((x.status==="deciding" && (!t.fault||transient.includes(t.fault))) ||
           (x.status==="deferred" && transient.includes(value.timing.fault)))){
        const home=household(x.home);
        if(home && !(home.active&&habitat.hand!=null))value.room={...value.reference,home};
      }
    }
  }
  return {seq:x.seq,age:x.age,value};
}

// Only decode the physical projection for the renderer or a transient
// interaction. This is NOT a grant to contact the actor or write to the home.
export function physicalFrame(f){
  if(f?.status==="ready")return f;
  if(f?.room && f.timing && !f.reason && (f.status==="deciding" ||
      (f.status==="deferred" && transient.includes(f.timing.fault))) &&
      (f.age===undefined || Number.isSafeInteger(f.age) && f.age>=0 && f.age<freshness/1000)){
    return {status:"ready",...f.room,timing:f.timing,age:f.age,physicalOnly:true};
  }
}
export function residentReader(host,{monitor=false,launch=spawn,clock=()=>performance.now(),subscribe}={}) {
  const args=subscribe?null:residentCommand(host,{monitor});
  let process=null,latest=null,observed=0,sequence=-1, retryAt=0,closed=false,started=0;
  const viewers=new Map();
  // Short, bounded wait on the one read-only stream. Never hold the action
  // channel, open a second SSH session, or renew a disconnected viewer.
  const waits=new Map();
  function wake(){
    for(const done of [...waits.values()])done();
  }
  function stop(delay=0) {
    const prev=process;process=null;latest=null;retryAt=clock()+delay;
    if (prev && !prev.killed) prev.kill();
    wake();
  }
  function receive(raw) {
    let frame;
    try {frame=readFrame(raw,monitor);} catch {}
    if (!frame) {latest=stale();observed=clock();wake();return;}
    if (frame.seq<=sequence) return;
    sequence=frame.seq;
    observed=clock()-frame.age*1000;
    latest=frame.value;
    wake();
  }
  const unsubscribe=subscribe?.(receive);
  function connect() {
    started=clock();sequence=-1;
    let child;
    try {
      child=launch("ssh",args,{stdio:["ignore","pipe","ignore"],shell:false,windowsHide:true});
    } catch {retryAt=clock()+20000;return;}
    process=child;
    const ended=()=>{if(process===child)stop(20000);};
    child.once("error",ended);
    child.once("close",ended);
    child.stdout.once("end",ended).on("error", ended);
    child.stdout.setEncoding("utf8");
    let partial="";
    child.stdout.on("data", chunk=>{
      if(process!==child)return;
      partial+=chunk;
      if(partial.length>8192)return ended();
      const lines=partial.split("\n");partial=lines.pop();
      for(const line of lines) {
        // The monitor also carries bounded household identifiers, never arbitrary text.
        if(line.length>(monitor?2048:768))return ended();
        try { receive(JSON.parse(line)); } catch { receive(null); }
      }
    });
  }
  function expire(){
    const now=clock();
    for(const [key,v] of viewers)if(now-v.at>=lease)viewers.delete(key);
    if(!viewers.size){if(process)stop();return;}
    if(process && now-(latest?observed:started)>freshness+10000)stop(10000);
  }
  const timer=setInterval(expire,2000);
  timer.unref();
  function currentFrame(){
    if(!process&&!subscribe)return {status:"offline"};
    if(!latest)return !subscribe&&clock()-started>=freshness ? stale() : {status:"connecting"};
    const age=clock()-observed;
    if(age<0||age>=freshness||latest.status==="stale")return stale();
    return {...latest,age:Math.floor(age/1000)};
  }
  return {
    // A declaration can consume a live read lease, never open or renew it.
    // A final withdrawal can arrive after the read-side disconnect.
    contact({client,viewer,order,op}){
      if(closed||!Number.isSafeInteger(viewer)||viewer<1||!Number.isSafeInteger(order)||order<1)return;
      expire();
      const v=viewers.get(client);
      if(!v)return op==="gone"?{}:undefined;
      if(v.id!==viewer||order<=v.order)return;
      const gap=v.gap||order!==v.order+1;
      v.order=order;
      v.gap=gap||op==="gone";
      const live=()=>{expire();return viewers.get(client)===v;};
      return {
        gap,live,
        // A newer report must not inherit an unconfirmed withdrawal.
        cleared(){if(v.order===order)v.gap=false;},
        frame:()=>live()&&v.order===order ? currentFrame() : stale(),
      };
    },
    async follow(client,after){
      const first=this.read(client,"read");
      if(!monitor||!first.home||!Number.isSafeInteger(first.timing?.seq))return first;
      if(waits.has(client)||waits.size>=16)return first;
      if(first.timing.seq!==after)return {...first,watch:true};
      await new Promise(resolve=>{
        const done=()=>{clearTimeout(timer);waits.delete(client);resolve();};
        const timer=setTimeout(done,1800);
        waits.set(client,done);
      });
      if(viewers.get(client)?.id!==first.viewer)return {status:"off"};
      if(!process&&!subscribe)return {status:"offline"};
      const next=this.read(client,"read");
      return next.home?{...next,watch:true}:next;
    },
    read(client, op, closing) {
      if(closed)return {status:"offline"};
      expire();
      let v=viewers.get(client);
      // Consumers only inspect the page's existing feed. Only an explicit
      // resident read or follow can open a subscription or extend its lease.
      if(op===undefined)return v ? currentFrame() : stale();
      if(op==="disconnect") {
        if(v&&closing&&(closing.viewer!==v.id||!Number.isSafeInteger(closing.order)||closing.order<v.order))
          return stale();
        viewers.delete(client);waits.get(client)?.();expire();return {status:"off"};
      }
      if(op!=="read")throw Error("只支持读取当前活动");
      if(!v)viewers.set(client,v={id:randomInt(1,2**48),order:0});
      v.at=clock();
      if(!subscribe && !process && clock()>=retryAt)connect();
      const value=currentFrame();
      if(monitor&&value.age!==undefined)value.viewer=v.id;
      return value;
    },
    close(){closed=true;unsubscribe?.();clearInterval(timer);viewers.clear();stop();}
  };
}

// This capability is constructed only by the explicit local --together process.
// Static remote command and user-selected book coordinates on stdin, no account data.
export function bookWriter(host,{launch=spawn,exchange}={}) {
  const args=exchange?[]:residentCommand(host).slice(0,-1);
  if (!exchange) args.push(residentNode(true)+"owner.mjs");
  let busy=false;
  return async (m,f)=>{
    const h=f?.habitat;
    if(busy)return {ok:false,reason:"busy"};
    if(f?.status!=="ready"||!h||!Number.isSafeInteger(h.layout)||h.layout!==m?.layout||h.revision!==m?.revision)
      return {ok:false,reason:"stale"};
    const {book,source,dest,layout,revision}=m;
    const sites=["night","sofa","shelf","tray","table"];
    if(!Number.isInteger(book)||book<0||book>10||h.hand===book||!sites.includes(source)||!sites.includes(dest)||source===dest)
      return {ok:false,reason:"invalid"};
    const actual=sites.find(k=>h.bins[k]?.includes(book))??"shelf";
    if(source!==actual)return {ok:false,reason:"moved"};
    busy=true;
    try {
      if (exchange) return await exchange({book,source,dest,layout,revision});
      return await new Promise(resolve=>{
        const fail=()=>resolve({ok:false,reason:"unconfirmed"});
        const child=launch("ssh",args,{stdio:["pipe","pipe","ignore"],shell:false,windowsHide:true,timeout:13500});
        let out="";
        child.on("error",fail);
        child.stdout.on("error",fail).on("data",buf=>{out+=buf;if(out.length>256){child.kill();fail();}});
        child.stdin.on("error",fail);
        child.on("close",code=>{
          try{
            if(code!==0)return fail();
            const v=JSON.parse(out);
            if(v.ok===true && v.layout===layout+1)return resolve({ok:true,layout:v.layout});
            if(["busy","moved","stale","full","covered","surface","invalid"].includes(v.reason))
              return resolve({ok:false,reason:v.reason});
          }catch{}
          fail();
        });
        child.stdin.end(JSON.stringify({book,source,dest,revision,layout}));
      });
    } catch {return {ok:false,reason:"unconfirmed"};}
    finally{busy=false;}
  };
}
