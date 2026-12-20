import {createFrameRuntime} from "./frame-runtime.mjs";
import { setup } from "./set.mjs";
import { observeResident, describe } from "./resident-feed.mjs";
import { roomFeed } from "./reality.mjs";

const find = selector=> document.querySelector(selector);
const canvas=find("#room"), client=crypto.randomUUID();
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
async function request(endpoint,{op}) {
  const r=await fetch(endpoint,{method:"POST",cache:"no-store",keepalive:op==="disconnect",
    headers:{"Content-Type":"application/json","x-snow-live":"1"},
    body:JSON.stringify({op,client}),signal:AbortSignal.timeout(7200)});
  if(!r.ok)throw Error("local link");
  return r.json();
}
const boundary=createFrameRuntime((name,n)=>console.warn("HD0: frame fault",name,n));
let frame={status:"connecting"}, state=null, enabled=true,renderView;
const weather=roomFeed(request,f=>{if(renderView)renderView.weather(f);});
function update(next){
  const info=describe(next),before=describe(frame);
  frame=next;
  boundary.optional("residentHUD",()=>{
    document.body.dataset.state=info.activity?"ready":next?.status==="ready"?"stale":next?.status;
    find("#stamp span").textContent=info.stamp;
    if(find("h1").textContent!==info.title||find("p").textContent!==info.detail){
      find("h1").textContent=info.title;
      find("p").textContent=info.detail;
    }
  });
  if(renderView && (before.activity!==info.activity||before.title!==info.title||before.detail!==info.detail||
    renderView.changed(next)))renderView.accept(frame);
}
const feed=observeResident(op=>request("resident",{op}),update);
function sync(){
  if(enabled && !document.hidden){feed.start();weather.start();}
  else{feed.stop();weather.suspend();}
}
find("#toggle").onclick=()=>{
  enabled=!enabled;
  find("#toggle").textContent=enabled?"断开":"重新连接";sync();
};
addEventListener("pagehide",()=>{feed.stop();weather.suspend();});
addEventListener("pageshow",sync);
document.addEventListener("visibilitychange",sync);
setInterval(()=>{if(!document.hidden&&enabled){boundary.optional("feed",()=>feed.tick());boundary.optional("weather",()=>weather.tick());}},350);
sync();

async function mount(){
  const {revs}=await (await fetch("revision",{cache:"no-store"})).json();
  const moduleFor=k=>import(new URL(k+"?v="+revs[k],import.meta.url).href);
  const [env,scene,rig,tuning]=await Promise.all([setup(canvas),moduleFor("behavior.mjs"),moduleFor("rig.mjs"),
    fetch("tuning.json?v="+revs["tuning.json"]).then(x=>x.json())]);
  const {r,cam,hd0}=env,pose=rig.createRoomRig(env.stage,env.assets);
  let rotation=0,pitch=0,distance=1,drag,last=-100,wall=0,ambience=null;
  const defaults=()=>{rotation=pitch=0;distance=1;last=-100;};
  function resize(){
    const factor=Math.min(1.35,devicePixelRatio,Math.sqrt(1440000/(innerWidth*innerHeight)));
    r.setSize(Math.max(1,Math.floor(innerWidth*factor)),Math.max(1,Math.floor(innerHeight*factor)),false);
    cam.aspect=innerWidth/innerHeight;cam.updateProjectionMatrix();last=-100;
  }
  addEventListener("resize",resize);resize();
  find("#center").onclick=defaults;
  canvas.onpointerdown=e=>{drag=[e.clientX,e.clientY];canvas.setPointerCapture(e.pointerId);};
  canvas.onlostpointercapture=()=>{drag=null;};
  canvas.onpointermove=e=>{
    if(!drag)return;
    rotation=clamp(rotation+(e.clientX-drag[0])*.005,-1.15,1.15);
    pitch=clamp(pitch+(e.clientY-drag[1])*.004,-.17,.58);
    drag=[e.clientX,e.clientY];last=-100;
  };
  canvas.onwheel=e=>{e.preventDefault();distance=clamp(distance*Math.exp(e.deltaY*.0007),.66,1.5);last=-100;};
  for(const pieces of env.shade)for(const piece of pieces)piece.visible=false;
  pose.actors[0].base.visible=false;
  renderView={
    weather(f){ambience=f; if(state)scene.applyRealWorld(state,f);},
    changed(next){return next?.status==="ready" && next.habitat &&
      ((state?.trip?.d.h?.revision??state?.residentRev)!==next.habitat.revision||
      (state?.trip?.d.h?.layout??state?.residentLayout)!==next.habitat.layout);},
    accept(next){
      if(next.status==="deciding"&&state){
        env.stage.visible=false;
        for(const piece of env.shade[1])piece.visible=false;
        return;
      }
      if(!scene.followResident(state,next))state=scene.residentPose(next);
      env.stage.visible=!!state;
      if(state)scene.applyRealWorld(state,ambience);
      for(const piece of env.shade[1])piece.visible=!!state;
      if(!state)env.chair.rotation.y=0;
      defaults();
    }
  };
  renderView.accept(frame);weather.restore();
  function paint(ms){
    requestAnimationFrame(paint);
    if(!document.hidden && ms-last>=1000/(state?24:6)-1){
      const dt=clamp((ms-last)/1000,.001,.18);
      last=ms;wall+=dt;
      if(state){
        boundary.transaction("simulation",state,()=>scene.tickResident(state,dt));
        boundary.optional("pose",()=>{env.chair.rotation.y=pose.driveLive(state,tuning).swivel;});
        for(let n=0;n<3;n++){
          const shadow=env.shade[1][n],p=pose.rigs[1].pos(n?(n===1?"FootL":"FootR"):"Hips");
          shadow.position.set(p.x,.016,p.z);shadow.scale.set(n?.22:.52,n?.21:.46,1);
          shadow.material.opacity=n?.4:.51;
        }
      }
      boundary.optional("atmosphere",()=>hd0.tick(wall,state?scene.windowDisplay(state):ambience?.data));
      const desk=state?.here==="desk";
      const shelf=state?.here==="shelf"||state?.a.x<1.0;
      const bedside=state?.here==="bed"||state?.here==="night";
      const x=state?.a.x??3.22, y=state?(desk?.835:bedside?.98:.79):.96, z=-(state?.a.z??1.73);
      const yaw=(state?(shelf?1.12:desk?-.92:bedside?-.38:-1.06):.215)+rotation;
      const d=(state?(shelf?1.36:1.52):2.11)*distance*clamp(.95/Math.sqrt(cam.aspect),1,1.43);
      const tilt=.17+pitch;
      cam.position.set(x+d*Math.sin(yaw)*Math.cos(tilt),y+d*Math.sin(tilt),z-d*Math.cos(yaw)*Math.cos(tilt));
      cam.lookAt(x,y,z);
      boundary.optional("render",()=>r.render(env.scene,cam));
    }
  }
  find("#details").textContent="拖动旋转 · 滚轮远近　/　仅展示当前活动，不保存探访记录";
  paint(performance.now());
}
mount().catch(()=>{find("#details").textContent="本机 3D 房间加载失败，仍可查看上方的独处状态。";});
