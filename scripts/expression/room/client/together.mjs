import { residentLabel } from "../scene/label.mjs";
import {deferredCallRevision,hd0ReportRevision} from "../../../../packages/ema/src/worlds/hd0-view.ts";
import {residentDevice} from "../scene/household-state.mjs";
import {createFrameRuntime} from "./frame-runtime.mjs";
import {contactView} from './contact.mjs';
import {createTrace} from './room-log.mjs';
import {mountWatch} from './room-watch.mjs';
import { observeResident,describe } from './resident-feed.mjs';

export function together(api, toast, current, onRemark, entry=null, boundary=createFrameRuntime()) {
  const el=document.querySelector('header .id small');
  const $=q=>document.querySelector(q);
  $("#talk span").textContent="近况";
  $("#talk").title=`查看${residentLabel}的独处状态，不发消息`;
  $("#call").title=`E · 叫${residentLabel}本人，不会替她决定要不要过来`;
  $("#restart").textContent="回到实况";
  $("#mark").hidden=$("#privacy").hidden=true;
  const apiName=Symbol.for('HD0.shared.books');
  let latest=null, pending=false, confirmed=-1, open=false, lastCheck=0;
  const history=before=>api('trajectory',{op:'page',before});
  history.review=days=>api('trajectory',{op:'review',days});
  if(document.documentElement?.hasAttribute?.("data-life-link"))
    history.inbox=req=>api('trajectory',{op:'inbox',...req});
  const trace=createTrace(), draw=mountWatch(trace,current,toast,history,synced);
  // Only a frame accepted by the read feed can pair this page. Keep its
  // viewer through stop so the final withdrawal cannot borrow a new one.
  // The send order belongs to the page, across all of its read leases.
  let viewer,order=0;
  const send=(op,after)=>api('resident',op==='read'?{op,follow:true,after}:viewer?{op,viewer,order}:{op});
  const post=(name,p)=>api(name,viewer&&name==='contact'&&['near','call','visit','gone'].includes(p.op)
    ?{...p,viewer,order:++order}:p);
  const feed=observeResident(send,f=>{
    if(Number.isSafeInteger(f?.viewer)&&f.viewer>0&&f.viewer!==viewer){
      if(viewer)contact.clear({reconnect:true});
      viewer=f.viewer;
    }
    if(f?.watch&&f.timing?.seq!==latest?.timing?.seq)lastCheck=-Infinity;
    latest=f;
    // A hidden tab stops advancing simulation time. Discard its transient
    // hand pose immediately; only a fresh frame can restore it on return.
    if(!f?.home&&!f?.room?.home){
      const house=current()?.s?.house;
      if(house?.dwelling?.device)delete house.dwelling.device;
    }
    boundary.optional("trace",()=>trace.receive(f));
  });
  const ready=()=>latest?.status==='ready'&&Number.isSafeInteger(latest?.habitat?.layout);
  // The host offers room only for validated, fresh physical frames.
  // A reference only paints a pose. A merged room can carry a change of
  // presence while she decides; it cannot initiate a visit, call or write.
  const physical=()=>ready()?latest:
    latest?.room && latest.timing && ["deferred","deciding"].includes(latest.status) && !latest.reason
      ? {status:"ready",...latest.room,timing:latest.timing,age:latest.age,physicalOnly:true}:null;
  function liveRevision(op){
    if(op==='near'){
      const revision=hd0ReportRevision(latest);
      return revision!==undefined&&matchesScene(current().s,physical())?revision:null;
    }
    return ready()?latest.habitat.revision:op==='call'?deferredCallRevision(latest):null;
  }
  const contact=contactView(post,current,liveRevision,toast,undefined,
    ()=>latest?.status==='deferred'&&latest.reason==='auth'?'auth':latest?.status,()=>history(0),onRemark,entry);
  function sync(){
    if(document.hidden){
      const {s,ai}=current();
      ai?.samplePresence?.(s,null);if(s?.house)ai?.releaseFocus?.(s);
      contact.clear();feed.stop();open=false;
    }
    else if(!open){open=true;feed.start();}
  }
  function tick(){
    if(!open)return;
    boundary.optional("feed",()=>feed.tick());
    if(performance.now()-lastCheck<200)return;
    lastCheck=performance.now();
    const {s,ai}=current();
    if(!s?.house)return;
    const room=physical();
    const ok=boundary.transaction("merge",s,()=>{
      if(room && room.habitat.layout>=confirmed)ai.mergeHome(s,room,ai.residentPose);
      else if(latest?.reference?.habitat?.layout>=confirmed && s.house.revision<0 && !s.house.local){
        // Cold open during a retry: show the last reported seat, not the lab's game loop.
        // Only the pose decoder gets this reference; never upgrade the feed or unlock writes.
        ai.mergeHome(s,{status:'ready',...latest.reference},ai.residentPose);
      }
    });
    if(!ok)return false;
    const h=s.house;
    if(h.pairNote){
      if(s.now-h.pairNote.at<2)toast(h.pairNote.text,2300);
      delete h.pairNote;
    }
    const live=matchesScene(s,room);
    if(live && latest.status!=="deciding" && room.habitat.hand===null)
      boundary.optional("seatReceipt",()=>contact.seatReceipt(s,room.habitat.revision));
    boundary.optional("attention",()=>contact.tick());
    boundary.optional("trace",()=>trace.watch(s));
    boundary.optional("inspector",draw);
    const planning=latest?.status==="deciding"?"自主决定中":latest?.timing?.fault==="timeout"?"自主决定超时":"自主决定暂缓";
    const paused=latest?.status==='deferred'?(latest.timing?.fault==='timeout'?'决策超时':'等待重试'):
      latest?.status==='blocked'?'自主暂停':latest?.status==='deciding'?'正在决定':'';
    const close=h.affection;
    const label=close && !h.local ? (close.phase==="returning"?"回到原位":close.phase==="retrieving"?"拿回书":close.phase==="parking"?"放下书":close.stopping?"正在松开":(close.contact?
       ({hug:"抱抱",pat:"摸摸头",kiss:"亲脸颊"})[close.kind]:"正在靠近")+" · Esc 停止") : live&&room?.physicalOnly?"房间已同步 · "+planning:paused?(s.house.local?'本机演练 · ':'')+paused+' · C 查详情':(s.house.local&&ready()?'双人演练 · 只聊天，不执行动作':live?(h.pair?(h.pair.phase==="joining"?(h.pair.kind==="tea"?"准备茶水":"正在靠近"):
      ({read:"一起看书",tea:"一起喝茶",listen:"一起听歌",sit:"坐在一起"})[h.pair.kind]) : latest?.home?.active?describe(latest).title:`${residentLabel}在家 · 书位互通`):
      latest?.status==='connecting'?'正在同步 · 可按 E 呼唤':
      latest?.status==='offline'?'独处服务未连接 · C 查详情':latest?.status==='stale'?'近况已过期 · 正在重连':'本地互动 · 书位待同步');
    const device=live&&residentDevice(s);
    const caption=ai.tripLabel?.(s)||(device?
      residentLabel+" · "+(device.via==="computer"?"电脑":"手机")+" QQ · "+
        ({opening:"打开中",active:"使用中",posted:"已发送"})[device.phase]:label);
    if(el.textContent!==caption)el.textContent=caption;
    el.title=live&&room?.physicalOnly?"房间已同步 · "+planning:ready()?describe(latest).title+'。双人动作只在本机演示。':`未获取正式${residentLabel}的近况`;
  }
  const errors={stale:'书的位置有变化，等同步后再看一眼',moved:'这本书已不在原处',covered:'上面还有东西，先腾出位置',full:'那里已经有书了',
    busy:'正在同步，稍等一下',invalid:'这本书现在不能移动',surface:'换个地方放吧'};
  function place(id,source,dest){
    const {ai,s}=current();
    if(!writable(s)||pending||!ai.moveItem){
      trace.move('blocked',id,source,dest,pending?'busy':'waiting');
      return toast("等书位同步好再移动，暂时没动书");
    }
    return ai.moveItem(s,id,source,dest,(move,done)=>putBook(move).then(done));
  }
  async function putBook({id,source,dest}){
    const {s}=current();
    const stop=(reason,message)=>{trace.move('blocked',id,source,dest,reason);return toast(message);};
    if(pending)return stop('busy','正在放书，稍等一下');
    if(!writable(s))return stop('waiting','等书位同步好再移动，暂时没动书');
    const h=latest.habitat;
    if(s.reading||s.wantBook||s.library.job||s.activities?.flow)
      return stop('busy','先结束手里的动作再放书');
    if(h.hand===id||s.library.loans?.includes(id))return stop('held','这本书正拿在手里');
    const actual=['night','sofa','table','tray'].find(k=>h.bins[k].includes(id))??'shelf';
    if(source!==actual)return stop('local','本机演练和真实书位不同，请刷新后再试');
    const move={book:id,source,dest,layout:h.layout,revision:h.revision};
    pending=true;trace.move('sent',id,source,dest);
    try{
      const reply=await api('book-move',{op:'place',confirm:true,move});
      if(reply.ok===true && reply.layout===h.layout+1){
        confirmed=reply.layout;trace.move('ack',id,source,dest,reply.layout);
        toast('已放好');return reply;
      }else{
        trace.move(Object.hasOwn(errors,reply.reason)?'rejected':'unknown',id,source,dest,reply.reason);
        toast(errors[reply.reason]||'位置还没确认，请等房间同步。没有重试');
      }
    }catch{trace.move('unknown',id,source,dest);toast('位置还没确认，请等房间同步。没有重试');}
    finally{pending=false;}
  }
  globalThis[apiName]=place;
  document.addEventListener('visibilitychange',sync);
  addEventListener('pagehide',e=>{contact.clear({final:e?.persisted===false});open=false;feed.stop();});
  addEventListener('pageshow',sync);
  sync();
  function info(){
    const live=describe(latest);
    const local=current().s?.house?.local;
    const context=local?`按 E 可直接叫${residentLabel} · C → 回到实况可看她的动作`:'做自己的事，也可以邀请她';
    const detail=trace.facts(current().s);
    toast([detail.health||live.title,detail.schedule||live.stamp,local?context:'按 C 查看诊断'].join(' · '),5200);
  }
  function matchesScene(s,f){
    return !!s?.house && !!f && f.habitat.revision===s.house.revision &&
      f.habitat.layout===s.house.layout && s.house.layout>=confirmed && !s.house.local && !s.rehearsal &&
      (!f.physicalOnly||!!f.home&&f.home.rev===s.house.dwelling?.rev);
  }
  function synced(s){return matchesScene(s,physical());}
  const writable=s=>ready()&&matchesScene(s,latest);
  function restore(previous,next){
    const {ai}=current();
    if(!ready()||latest.habitat.layout<confirmed||!ai.mergeHome(next,latest,ai.residentPose)) return false;
    return ai.carryReader?.(previous,next)===true;
  }
  return {tick,info,contact,synced,writable,restore};
}
