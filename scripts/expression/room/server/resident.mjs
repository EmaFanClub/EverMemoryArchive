import { residentIdentity } from "./identity.mjs";
import {household,houseIds,sharedIds,pulseObjects,pulsePhases} from "../scene/household-state.mjs";
// A local operator's one-way view of the existing Sakana service. Not a chat session.
// Run the projection at the source: even the SSH pipe must never carry page text,
// URLs, history, model output, budget, or persona contents to the renderer.
import { readHabitat } from "../scene/resident-state.mjs";
import { spawn } from "node:child_process";

// The SSH alias is supplied only when starting this dedicated process. No HTTP
// request can supply a destination, remote command, file name or identity.
// Only the pinned room can show this clock. No raw error messages or decision text.
const faults = ['setup','stream','format','auth','quota','rate','upstream','request','timeout','connection','usage','action','transport'];
// A model timeout is not loss of the room feed. Never infer a room
// from the last pose alone or from a hard stop / permission failure.
const transient = ["timeout","connection","transport","upstream","stream"];
export function residentCommand(host,{monitor=false}={}) {
  if (typeof host !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,126}$/.test(host))
    throw Error("请指定本机已配置的 SSH 别名");
  const reduce = `import json, sys, time
for line in sys.stdin:
    try:
        s = json.loads(line)
        if s.get("schema") != 1: raise ValueError()
        plan = s["planner"]
        mode = plan["mode"]
        healthy = s["status"] == "active"
        idle = s["status"] == "deferred"
        activity = s["activity"]
        if activity not in ("reading","browsing","resting"): raise ValueError()
        if s["status"] == "stale":
            mode = "stale"
        elif not ((healthy and mode == "ready" and not plan.get("fault")) or
                  ((healthy or idle) and mode == "deciding") or
                  (idle and mode in ("deferred","blocked"))):
            raise ValueError()
        frame = {"status":mode,"activity":activity if mode=="ready" else None,
                 "auth":mode=="deferred" and plan.get("fault")=="auth",
                 "age":int(time.time())-int(s["at"]),"seq":int(s["seq"])}
        monitor=${monitor?"True":"False"}
        if monitor and mode!="stale":
            if all(type(s.get(k)) is int for k in ("at","since","next_at")):
                timing={"at":s["at"],"since":s["since"],"next":s["next_at"],"untilEnd":s.get("untilEnd")==True}
                if mode in ("deferred","blocked") and plan.get("fault") in ${JSON.stringify(faults)}:
                    timing["fault"]=plan["fault"]
                frame["timing"]=timing
        if (mode=="ready" or (monitor and mode in ("deferred","blocked","deciding"))) and "habitat" in s:
            h=s["habitat"]
            if h["at"] not in ("sofaWindow","sofaInner","shelf","bed","desk","night","table"):raise ValueError()
            if type(h["vase"]) is not bool:raise ValueError()
            out={"at":h["at"],"vase":h["vase"],"bins":{}}
            for k in ("v","revision","hand","page","version"):
                if h[k] is not None and type(h[k]) is not int:raise ValueError()
                out[k]=h[k]
            if "layout" in h:
                if type(h["layout"]) is not int:raise ValueError()
                out["layout"]=h["layout"]
            for k,n in (("table",11),("tray",3),("night",1),("sofa",1)):
                if k=="sofa" and "layout" not in h:continue
                b=h["bins"][k]
                if type(b) is not list or len(b)>n or not all(type(i) is int and 0<=i<=10 for i in b):raise ValueError()
                out["bins"][k]=b
            if mode=="ready":frame["habitat"]=out
            else:frame["reference"]={"activity":activity,"habitat":out}
        physical = (mode=="deciding" and (not plan.get("fault") or plan.get("fault") in ${JSON.stringify(transient)})) or (mode=="deferred" and plan.get("fault") in ${JSON.stringify(transient)})
        if monitor and (mode=="ready" or physical) and "home" in s:
            w=s["home"]
            ids=${JSON.stringify(houseIds)}
            def bounded(v,n):
                if type(v) is not int or not 0<=v<=n:raise ValueError()
                return v
            if w["v"]!=1:raise ValueError()
            job=w["active"]
            if job is not None and (len(job)!=3 or job[0] not in ids):raise ValueError()
            if len(w["plants"])!=4 or len(w["state"])!=6:raise ValueError()
            frame["home"]=dict(v=1,night=w.get("night") is True,rev=bounded(w["rev"],9007199254740991),
              active=[job[0],bounded(job[1],4102444800),bounded(job[2],4102444800)] if job else None,
              state=[bounded(x,2) for x in w["state"]],
              plants=[[bounded(p[0],100),bounded(p[1],100)] for p in w["plants"]],
              available=[i for i in ids if i in w["available"]])
            g=w.get("glance")
            if (job and job[0]=="sleep" and type(g) is list and len(g)==3 and
                all(type(x) is int and 0<=x<4102444800000 for x in g) and
                job[1]*1000<=g[0] and g[0]<g[1]<=job[2]*1000 and g[1]-g[0]<=120000):
                frame["home"]["glance"]=g
            d=w.get("device")
            if (type(d) is dict and set(d)=={"world","via","phase","begin","until"} and
                d["world"]=="qqbot" and d["via"] in ("phone","computer") and
                d["phase"] in ("opening","active","posted") and
                type(d["begin"]) is int and type(d["until"]) is int and
                946684800000<=d["begin"]<d["until"]<4102444800000 and d["until"]-d["begin"]<=120000):
                frame["home"]["device"]=d
            if "cups" in w and "visitor" in w:
                if len(w["cups"])!=2 or type(w["visitor"]) is not list:raise ValueError()
                frame["home"]["cups"]=[bounded(x,150) for x in w["cups"]]
                if "plates" in w:
                    if type(w["plates"]) is not list or len(w["plates"])!=2:raise ValueError()
                    frame["home"]["plates"]=[bounded(n,2) for n in w["plates"]]
                    if "bites" in w:frame["home"]["bites"]=bounded(w["bites"],3)
                frame["home"]["visitor"]=[i for i in ${JSON.stringify(sharedIds)} if i in w["visitor"]]
            v=w.get("pulse")
            if (type(v) is dict and v.get("phase") in ${JSON.stringify(pulsePhases)}
                and type(v.get("count")) is int and 0<=v["count"]<=60 and type(v.get("objects")) is list):
                frame["home"]["pulse"]=dict(phase=v["phase"],count=v["count"],
                    objects=[k for k in v["objects"][:4] if k in ${JSON.stringify(pulseObjects)}])
    except (KeyError,IndexError,ValueError,TypeError,OverflowError):
        frame = {}
    print(json.dumps(frame,separators=(",",":")),flush=True)`;
  return ["-T","-o","BatchMode=yes","-o","StrictHostKeyChecking=yes","-o","ClearAllForwardings=yes",
    "-o","ConnectTimeout=12","-o","ServerAliveInterval=12","-o","ServerAliveCountMax=2",host,
    `cd "$HOME/.local/share/${residentIdentity.service}/current" && systemctl --user is-active --quiet ${residentIdentity.service}.service && python3 -B -u life/feed.py | python3 -B -u -c ` + "'" + reduce + "'"];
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
export function residentReader(host,{monitor=false,launch=spawn,clock=()=>performance.now()}={}) {
  const args=residentCommand(host,{monitor});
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
    child.stdout.on("error", ended);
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
        let frame;
        try {frame=readFrame(JSON.parse(line),monitor);} catch {}
        if (!frame) {latest=stale();observed=clock();wake(); continue;}
        if (frame.seq<=sequence)continue;
        sequence=frame.seq;
        observed=clock()-frame.age*1000;
        latest=frame.value;
        wake();
      }
    });
  }
  function expire(){
    const now=clock();
    for(const [key,t] of viewers)if(now-t>=lease)viewers.delete(key);
    if(!viewers.size){if(process)stop();return;}
    if(process && now-(latest?observed:started)>freshness+10000)stop(10000);
  }
  const timer=setInterval(expire,2000);
  timer.unref();
  return {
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
      if(closed||!viewers.has(client))return {status:"off"};
      if(!process)return {status:"offline"};
      const next=this.read(client,"read");
      return next.home?{...next,watch:true}:next;
    },
    read(client, op) {
      if(closed)return {status:"offline"};
      expire();
      if(op==="disconnect") {
        viewers.delete(client);waits.get(client)?.();expire();return {status:"off"};
      }
      if(op!=="read")throw Error("只支持读取当前活动");
      viewers.set(client,clock());
      if(!process && clock()>=retryAt)connect();
      if(!process)return {status:"offline"};
      if(!latest)return clock()-started>=freshness ? stale() : {status:"connecting"};
      const age=clock()-observed;
      if(age<0||age>=freshness||latest.status==="stale")return stale();
      return {...latest,age:Math.floor(age/1000)};
    },
    close(){closed=true;clearInterval(timer);viewers.clear();stop();}
  };
}

// This capability is constructed only by the explicit local --together process.
// Static remote command and user-selected book coordinates on stdin, no account data.
export function bookWriter(host,{launch=spawn}={}) {
  const args=residentCommand(host).slice(0,-1);
  args.push(`cd "$HOME/.local/share/${residentIdentity.service}/current" && systemctl --user is-active --quiet ${residentIdentity.service}.service && python3 -B life/owner.py`);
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
