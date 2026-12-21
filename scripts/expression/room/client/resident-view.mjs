import {chooseView,createVision,settleView,visualPacket,visualDigest} from "../../../../packages/ema/src/cognition/vision.ts";
import {photoLease,keepPhotograph,showAlbum} from "./life-photos.mjs";
import {roomEntities,details} from "../../../../packages/ema/src/worlds/hd0-vision.ts";

// Only a scoped ticket starts an exposure. The Inspector is a read-only
// subscriber and never reads from the live world, even on view changes.
const targets={visitor:"你",desk:"书桌",sofa:"沙发",bed:"床",shelf:"书架",table:"茶几",window:"窗外",left:"左边",right:"右边"};
const phase={chosen:"正在转头",captured:"画面已取得 · 正在传送",queued:"已到生活服务 · 等下次判断",
  submitted:"画面已交给本轮对话 · 等待回执",unconfirmed:"本轮未确认用图",rejected:"本轮未能使用画面",
  spent:"尚未确认 Astra 收到画面",used:"请求已完成 · 正在核对",
  matched:"Astra 请求已完成 · 原图与标注已核对",mismatch:"回执与本机画面不符 · 未核实",
  skipped:"这次判断没有附图",expired:"已过期，未提交",unavailable:"未取得可用画面",
  outside:"超出转头范围",private:"当前场景不取景",hidden:"页面已隐藏",cancelled:"现场已变化",failed:"未收到传送回执"};
const action={observe:"看向前方",lookAt:"看向",inspect:"细看",lookAround:"转向"};
let lens=()=>false;
export function provideLens(available){lens=available;}
export function lensAvailable(s){return !!lens(s);}
const sight=createVision(),rows=[];
let pending,studio,refresh=()=>{};
function settle(p,status){
  pending=undefined;
  settleView(p.channel,p.view,{status,now:performance.now()});
  p.row.phase=status;
  if(status!=="captured"&&p.scene.house.gaze===p.pose)delete p.scene.house.gaze;
  p.chat?.submit(status==="captured"?p.row.packet:null);
  refresh();
}
function redact(row){
  clearTimeout(row.timer);
  delete row.packet;
  delete row.digest;
  delete row.verified;
  delete row.lease;
  if(["queued","captured","spent","used","submitted"].includes(row.phase))row.cleared=true;
  refresh();
}
function update(receipt,chat=false){
  const row=rows.find(r=>r.id===receipt?.id&&r.chat===chat);
  if(!row?.packet||!["used","spent","expired","skipped"].includes(receipt.phase)||
     ["matched","mismatch"].includes(row.phase)||row.phase===receipt.phase)return;
  row.phase=receipt.phase;
  if(receipt.phase==="used"){
    void row.digest.then(hash=>{
      if(!row.packet||row.phase!=="used")return;
      row.phase=hash&&hash===receipt.proof?"matched":"mismatch";
      if(row.phase==="matched"&&receipt.keepPhoto===true){
        row.verified=hash;
        void keepPhotograph(row,receipt).then(result=>{
          if(result){row.album=result;refresh();}
        });
      }
      refresh();
    });
  }
  refresh();
}
export function receiveSight(s,x){
  update(x?.previous);update(x);
  // Receipts are always processed. A fresh life exposure can be offered
  // again by its own heartbeat, never substituted for a chat observation.
  if(!studio||studio.released)beginView(s,x);
}
function beginView(s,x,chat){
  if(!x||x.phase!=="chosen"||!/^[0-9a-f]{24}$/.test(x.id)||pending||rows.some(r=>r.id===x.id))return;
  const channel=chat?createVision():sight;
  const view=chooseView(channel,{action:x.action,target:x.target??undefined,focus:x.focus},{
    actor:"resident",world:"hd0",available:lensAvailable(s)&&!document.hidden&&!s.rehearsal&&!s.house.local,
    visible:Object.keys(targets).filter(x=>x!=="left"&&x!=="right"),details,now:performance.now()
  });
  if(!view)return;
  const row={id:x.id,lease:photoLease(),chat:!!chat,phase:"chosen",label:(chat?"对话 · ":"")+action[view.action]+(targets[view.target]??""),
    at:new Date().toLocaleTimeString("zh-CN",{hour12:false})};
  rows.unshift(row);
  if(rows.length>4)redact(rows.pop());
  const pose={action:view.action,target:view.target,start:s.now,until:s.now+1.55,revision:s.house.revision};
  pending={channel,chat,view,scene:s,pose,row};
  s.house.gaze=pose;
  refresh();
  return row;
}

// The chat request owns the lifetime of this optional side channel. Polling
// cannot start a turn, and neither the outbox nor a recovered turn gets a lens.
export function interruptStudioView(reason="cancelled"){studio?.stop(reason);}
export async function studioTurn(api,payload,s,live){
  const valid=()=>live?.()&&!document.hidden&&!s.rehearsal&&!s.house.local&&
    !s.house.affection&&lensAvailable(s);
  if(studio||!valid())return api("studio-chat",payload);
  const {id}=payload;
  const controller=new AbortController();
  let timer,viewId,row,submitted=false;
  const chat=studio={valid,submit,stop,released:false};
  function stop(reason,ended=false){
    if(studio!==chat)return;
    studio=undefined;
    clearTimeout(timer);
    controller.abort();
    if(ended)submitted=true;
    if(pending?.chat===chat)settle(pending,reason);
  }
  async function submit(packet){
    if(submitted||!viewId)return;
    submitted=true;
    chat.released=true;
    clearTimeout(timer);
    const send=packet&&studio===chat&&valid();
    let receipt;
    try{
      receipt=await api("studio-view",{op:"submit",id,viewId,
        ...(send?{image:packet.part.image_url,marks:packet.marks}:{})},send?controller.signal:undefined);
    }catch{} // Never retry an exposure, even if the acknowledgement was lost.
    if(row?.phase==="captured"){
      row.phase=receipt?.ok&&send?"submitted":"unconfirmed";
      refresh();
    }
  }
  async function poll(){
    if(studio!==chat)return;
    if(!valid())return stop("cancelled");
    // A shot already in progress keeps its own ticket. Don't drain the
    // chat ticket until the camera is actually free.
    if(pending){timer=setTimeout(poll,80);return;}
    let response;
    try{response=await api("studio-view",{op:"poll",id},controller.signal);}catch{}
    if(studio!==chat)return;
    if(!response?.ok)return stop("unavailable");
    const x=response.eyes;
    if(!x){timer=setTimeout(poll,350);return;}
    if(x.phase!=="chosen"||typeof x.id!=="string"||!/^[0-9a-f]{24}$/.test(x.id))return stop("unavailable");
    viewId=x.id;
    if(valid()&&(x.focus==null||details.includes(x.focus)))row=beginView(s,x,chat);
    if(!row)return submit(null);
    timer=setTimeout(()=>stop("expired"),4500);
  }
  timer=setTimeout(poll,250);
  let result;
  try{
    result=await api("studio-chat",{...payload,lens:true});
    return result;
  }finally{
    stop("cancelled",true);
    if(row?.packet){
      const receipt=result?.id===id&&result.eyes?.id===viewId?result.eyes:null;
      if(receipt?.phase==="used")update(receipt,true);
      else{row.phase=receipt?.phase==="failed"?"rejected":"unconfirmed";refresh();}
    }
  }
}
export function residentView(ctx,synced,capture,api){
  if(studio&&!studio.valid())interruptStudioView();
  const p=pending;
  if(!p)return;
  const {s}=ctx,{view,pose,row}=p;
  if(document.hidden||p.scene!==s||!synced(s)||s.rehearsal||s.house.local||s.house.affection||
     s.house.revision!==pose.revision||s.house.gaze!==pose||s.now>pose.until||
     performance.now()-view.at>4500)return settle(p,"cancelled");
  if(s.now-pose.start<0.85)return;
  let shot;
  try{shot=capture(ctx,view);}catch{}
  const packet=shot?.image&&visualPacket({image:shot.image,marks:shot.marks,focus:view.focus},roomEntities);
  if(!packet)return settle(p,shot?.reason??"unavailable");
  row.packet=packet;
  row.capturedAt=Date.now();
  row.digest=visualDigest(packet.part.image_url,packet.text).catch(()=>null);
  row.timer=setTimeout(()=>redact(row),120000);
  settle(p,"captured");
  if(p.chat)return;
  const done=r=>{
    if(row.phase==="captured")row.phase=r?.ok?"queued":"failed";
    refresh();
  };
  void api("eye",{id:row.id,image:packet.part.image_url,marks:packet.marks}).then(done,()=>done(null));
}
if(typeof document!=="undefined"){
  const hide=()=>{
    interruptStudioView("hidden");
    if(pending)settle(pending,"hidden");
    for(const row of rows)redact(row);
  };
  document.addEventListener("visibilitychange",()=>{if(document.hidden)hide();});
  globalThis.addEventListener?.("pagehide",hide);
}
const labelOf=id=>id==="visitor"?"你":id==="self"?"自己":roomEntities[id]?.name??id;
const labelKind=e=>e.kind==="self"?"violet":e.kind==="person"?"gold":e.kind==="object"?"blue":"mint";
function el(tag,className,text=""){
  const node=document.createElement(tag);node.className=className;node.textContent=text;return node;
}
function choice(text,on,fn){
  const b=el("button","",text);
  b.type="button";b.setAttribute("aria-pressed",String(on));b.onclick=fn;return b;
}
export function showSight(panel){
  let album,albumOpen=false;
  let annotated=false,selected=null,showing=null,highlight=null,reveal=false;
  panel.classList.add("vision-log");
  function draw(){
    const row=rows.find(r=>r.id===selected)??rows[0];
    const top=panel.scrollTop;
    panel.replaceChildren();
    if(document.documentElement?.dataset?.resident){
      const nav=el("div","tr-range lp-nav");
      nav.append(choice("本次视野",!albumOpen,()=>{
        album?.close();album=undefined;albumOpen=false;draw();
      }),choice("生活照",albumOpen,()=>{if(!albumOpen){albumOpen=true;draw();}}));
      panel.append(nav);
      if(albumOpen){
        const host=el("div","lp-host");
        panel.append(host);album=showAlbum(host);return;
      }
    }
    if(!row){
      panel.append(el("p","vl-empty","这次见面，她还没选择观察。"));
      return;
    }
    if(showing!==row.id){showing=row.id;highlight=null;reveal=false;}
    const packet=row.packet;
    const header=el("div","vl-bar");
    const title=el("div","vl-title");
    title.append(el("strong","",row.label),el("time","",row.at));
    header.append(title);
    if(packet){
      const tabs=el("div","tr-range");
      tabs.append(choice("原图",!annotated,()=>{annotated=false;draw();}),
        choice("标注",annotated,()=>{annotated=true;draw();}));
      header.append(tabs);
    }
    panel.append(header);
    if(packet){
      const {focus,entities,detail}=packet.metadata;
      const stage=el("div","vl-stage");
      const photo=el("img","");
      photo.alt="同一时刻的眼前、越肩、局部俯视和自选特写";
      photo.draggable=false;
      photo.src=packet.part.image_url;
      stage.append(photo);
      const keys=["眼前","越肩","局部俯视",detail==="shown"?labelOf(focus)+" · 特写":
        detail==="empty"?"未选特写":labelOf(focus)+" · 不可见"];
      const legend=el("div","vl-legend");
      for(const [i,view] of Array.from("ABCD").entries()){
        const key=el("span","",keys[i]);key.prepend(el("b","",view));legend.append(key);
        if(!annotated)continue;
        const tile=el("div","vl-tile");tile.dataset.plane=view;
        tile.append(el("small","vl-index",view));
        for(const e of entities){
          const box=e.boxes[view];
          if(!box||highlight&&highlight!==e.id)continue;
          const [x,y,u,v]=box;
          const area=el("div","vl-box "+labelKind(e));
          area.dataset.entity=e.id;
          Object.assign(area.style,{left:x/10+"%",top:y/10+"%",width:(u-x)/10+"%",height:(v-y)/10+"%"});
          const caption=el("span","",labelOf(e.id));
          // Keep the quadrant key and subject labels distinct even on a narrow screen.
          if(y<165)caption.style.top="2px";
          if(x<175&&y<365)caption.style.left=`max(-1px,calc(29px - ${x/10}cqw))`;
          if(x>720){caption.style.right="0";caption.style.left="auto";}
          if(!highlight&&e.kind==="place")caption.className="vl-place";
          if(e.kind==="person"||e.kind==="self"||highlight||u-x<880)area.append(caption);
          tile.append(area);
        }
        stage.append(tile);
      }
      panel.append(stage,legend);
      if(annotated&&entities.length){
        const bar=el("div","vl-objects");
        for(const e of entities){
          const link=e.heldBy?" · "+labelOf(e.heldBy)+(e.hand==="left"?"左手":e.hand==="right"?"右手":"手持"):"";
          const b=choice(labelOf(e.id)+link,highlight===e.id,()=>{highlight=highlight===e.id?null:e.id;draw();});
          b.className=labelKind(e);b.title=e.id;b.dataset.ref=e.id;bar.append(b);
        }
        panel.append(bar);
      }
    }
    const info=el("div","vl-info");
    const state=el("span","vl-receipt",row.cleared?"本次预览已清除":phase[row.phase]);
    state.dataset.phase=row.phase;
    info.append(state);
    if(row.album)info.append(el("small","",{
      saved:"已珍藏到本机相册",full:"本机相册已满，未保存",unavailable:"未能写入本机相册"
    }[row.album]));
    if(packet)info.append(el("small","","预览保留 2 分钟 · 切到后台即清除"));
    panel.append(info);
    if(packet){
      const raw=el("details","vl-data");
      raw.append(el("summary","","查看随图元数据"),el("pre","",packet.text));
      raw.open=reveal;raw.ontoggle=()=>{if(raw.isConnected)reveal=raw.open;};
      panel.append(raw);
    }
    if(rows.length>1){
      const nav=el("div","vl-times");
      for(const entry of rows)nav.append(choice(entry.at,entry===row,()=>{
        selected=entry.id;highlight=null;panel.scrollTop=0;draw();
      }));
      panel.append(nav);
    }
    panel.scrollTop=top;
  }
  refresh=()=>album?album.reload():draw();draw();
  return ()=>{refresh=()=>{};album?.close();panel.classList.remove("vision-log");};
}
