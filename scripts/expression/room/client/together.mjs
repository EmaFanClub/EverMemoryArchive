import { residentLabel } from "../scene/label.mjs";
import { hd0Labels } from "../../../../packages/ema/src/worlds/hd0-actions.ts";
import { bookConflict } from "../../../../packages/ema/src/worlds/hd0-view.ts";
import {residentDevice} from "../scene/household-state.mjs";
import {createFrameRuntime} from "./frame-runtime.mjs";
import {contactView} from './contact.mjs';
import {createTrace} from './room-log.mjs';
import {mountWatch} from './room-watch.mjs';
import { observeResident,describe } from './resident-feed.mjs';

export function together(api, toast, current, onRemark, entry={}, boundary=createFrameRuntime()) {
  const el=document.querySelector('header .id small');
  const $=q=>document.querySelector(q);
  $("#talk span").textContent="近况";
  $("#talk").title=`查看${residentLabel}的独处状态，不发消息`;
  $("#call").title=`E · 叫${residentLabel}本人，不会替她决定要不要过来`;
  $("#restart").textContent="回到实况";
  $("#mark").hidden=$("#privacy").hidden=true;
  const apiName=Symbol.for('HD0.shared.books');
  let latest=null, pending=false, confirmed=-1, merged;
  const history=before=>api('trajectory',{op:'page',before});
  history.review=days=>api('trajectory',{op:'review',days});
  if(document.documentElement?.hasAttribute?.("data-life-link"))
    history.inbox=req=>api('trajectory',{op:'inbox',...req});
  const trace=createTrace(), draw=mountWatch(trace,current,toast,history,synced);
  function observe(f) {
    latest=f;
    merged=undefined;
    const {s,ai}=current();
    // Input can occur before the next paint. Apply a new public fact now,
    // not one frame after making it the reference for private permissions.
    if(s?.house)merge(s,ai);
    boundary.optional("trace",()=>trace.receive(f));
  }
  const contact=contactView({...entry,current,toast,remark:onRemark,observe,
    synced:s=>synced(s)&&!entry.outdated?.()});
  const feed=contact?.feed??observeResident({...entry,observe});
  if(!contact){
    $("#call").hidden=true;
    $("#room")?.setAttribute?.("aria-label","HD0 房间，WASD 移动");
    for(const node of [$("#rwContact"),$("#tiContact")])if(node)node.textContent="仅观察";
    feed.start();
  }
  function merge(s,ai) {
    if(merged===s.house)return;
    // A display-only pose carries neither a device nor an object grant.
    if(!latest?.home)delete s.house.dwelling;
    if(!latest?.habitat)return;
    let accepted=false;
    if(!boundary.transaction("merge",s,()=>{accepted=ai.mergeHome(s,latest,ai.residentPose);}))return false;
    if(accepted)merged=s.house;
  }
  function tick(){
    const {s,ai}=current();
    if(!s?.house)return;
    // A new body or an unfinished handover can still need the current pose.
    if(merge(s,ai)===false)return false;
    const h=s.house;
    if(h.pairNote){
      if(s.now-h.pairNote.at<2)toast(h.pairNote.text,2300);
      delete h.pairNote;
    }
    const live=synced(s);
    boundary.optional("trace",()=>trace.watch(s));
    boundary.optional("inspector",draw);
    const planning=latest?.status==="deciding"?"自主决定中":latest?.status==="deferred"?
      (latest.timing?.fault==="timeout"?"自主决定超时":"自主决定暂缓"):latest?.status==="blocked"?"自主暂停":"";
    const close=h.affection;
    const label=close && !h.local ? (close.phase==="returning"?"回到原位":close.phase==="retrieving"?"拿回书":close.phase==="parking"?"放下书":close.stopping?"正在松开":(close.contact?
       ({hug:"抱抱",pat:"摸摸头",kiss:"亲脸颊"})[close.kind]:"正在靠近")+" · Esc 停止") :
      h.local?'双人演练 · 只聊天，不执行动作':
      live&&planning?"房间已同步 · "+planning:
      live?(h.pair?(h.pair.phase==="joining"?(h.pair.kind==="tea"?"准备茶水":"正在靠近"):
      ({read:"一起看书",tea:"一起喝茶",listen:"一起听歌",sit:"坐在一起"})[h.pair.kind]) :
      latest.home.active?describe(latest).title:residentLabel+"在家"+(writable(s)?" · 书位互通":"")):
      latest?.habitat&&!latest.home?"仅观察 · "+(planning||describe(latest).title):
      planning?planning+' · C 查详情':
      latest?.status==='connecting'?'正在同步房间':
      latest?.status==='offline'?'独处服务未连接 · C 查详情':latest?.status==='stale'?'近况暂不可用 · C 查详情':'正在同步房间';
    const device=live&&residentDevice(s);
    const caption=ai.tripLabel?.(s)||(device?
      residentLabel+" · "+(device.via==="computer"?"电脑":"手机")+" QQ · "+
        ({opening:"打开中",active:"使用中",posted:"已发送"})[device.phase]:label);
    if(el.textContent!==caption)el.textContent=caption;
    el.title=live?describe(latest).title+'。双人动作只在本机演示。':label;
  }
  function frame(){
    if(!contact)return;
    contact.frame();
    const {s}=current(), h=s?.house, arrival=h?.arrival;
    if(!arrival)return;
    delete h.arrival;
    const pair=h.pair;
    if(!synced(s)||arrival.revision!==h.revision||pair?.id!==arrival.id||pair.phase!=="joined")return;
    void contact.seat(arrival).then(result=>{
      if(result?.ok && current().s===s && s.house.pair===pair)pair.confirmed=true;
    }).catch(()=>{});
  }
  // An active home is authoritative even while its resident is deciding.
  // Only moving a book requires the separate, complete library projection.
  let usingHouse=false;
  function useHouse(packet) {
    const {s,ai}=current(), stream=contact?.stream;
    if (!stream || !s?.house?.objectsGranted) return toast("实况已变化 · 请重新选择");
    contact.enter();
    const physical=["meal","drink","clear","brew","cook","refill"].includes(packet.skill);
    if (physical) return ai.startUse(s,packet,(effect,done)=>write(effect).then(done));
    return write(packet);
    async function write({skill,serial,revision,bite}) {
      const h=s.house;
      if (usingHouse) return toast("正在确认上一项");
      if (document.hidden || entry.outdated?.() || current().s!==s || contact.stream!==stream ||
          !synced(s) || !h.objectsGranted || h.revision!==revision ||
          h.dwelling?.rev!==serial || !h.dwelling.visitor?.includes(skill))
        return toast("实况已变化 · 请重新选择");
      usingHouse=true;
      try {
        const reply=await contact.use({skill,serial,revision,bite});
        if (current().s!==s || contact.stream!==stream || document.hidden) return;
        if (physical) return reply;
        if (reply?.ok && reply.serial===serial+1) {
          toast("已同步 · "+hd0Labels[skill]);
        } else toast(reply?.reason==="busy"?"现在有点忙 · 未执行":reply?.reason==="stale"?
          "物件已变化 · 请重新选择":"未收到确认 · 不会自动重试");
      } finally { usingHouse=false; }
    }
  }
  const errors={stale:'书的位置有变化，等同步后再看一眼',moved:'这本书已不在原处',covered:'上面还有东西，先腾出位置',full:'那里已经有书了',
    busy:'正在同步，稍等一下',invalid:'这本书现在不能移动',surface:'换个地方放吧'};
  function place(id,source,dest){
    const {ai,s}=current();
    if(!writable(s)||pending||!ai.moveItem){
      trace.move('blocked',id,source,dest,pending?'busy':'waiting');
      return toast("当前书架不可操作，暂时没动书");
    }
    const stream=contact.stream;
    const {layout,revision}=latest.habitat;
    const move={book:id,source,dest,layout,revision};
    const reason=bookConflict(latest.habitat,move);
    if(reason){
      trace.move("blocked",id,source,dest,reason);
      return toast(errors[reason]);
    }
    return ai.moveItem(s,id,source,dest,(_,done)=>putBook(move,s,stream).then(done));
  }
  async function putBook(move,s,stream){
    const {book:id,source,dest}=move;
    const stop=(reason,message)=>{trace.move('blocked',id,source,dest,reason);return toast(message);};
    if(pending)return stop('busy','正在放书，稍等一下');
    if(current().s!==s||stream!==contact.stream||!writable(s))return stop('waiting','等书位同步好再移动，暂时没动书');
    if(s.reading||s.wantBook||s.library.job||s.activities?.flow)
      return stop('busy','先结束手里的动作再放书');
    if(s.library.loans?.includes(id))return stop('held','这本书正拿在手里');
    const reason=bookConflict(latest.habitat,move);
    if(reason)return stop(reason,errors[reason]);
    pending=true;trace.move('sent',id,source,dest);
    try{
      const reply=await contact.use({move});
      if(reply.ok===true && reply.layout===move.layout+1){
        confirmed=reply.layout;trace.move('ack',id,source,dest,reply.layout);
        toast('已放好');return reply;
      }else{
        trace.move(Object.hasOwn(errors,reply.reason)?'rejected':'unknown',id,source,dest,reply.reason);
        toast(errors[reply.reason]||'位置还没确认，请等房间同步。没有重试');
      }
    }catch{trace.move('unknown',id,source,dest);toast('位置还没确认，请等房间同步。没有重试');}
    finally{pending=false;}
  }
  function info(){
    const live=describe(latest);
    const local=current().s?.house?.local;
    const context=local?"C → 回到实况可看她的动作":contact?
      document.documentElement.hasAttribute("data-visit")?"按 C 查看来访设置":"按 C 查看房间连接":"按 C 查看诊断";
    const detail=trace.facts(current().s);
    toast([detail.health||live.title,detail.schedule||live.stamp,context].join(' · '),5200);
  }
  function synced(s){
    const h=s?.house, habitat=latest?.habitat;
    return !!h && !!latest?.home && !!habitat && !h.local && !s.rehearsal &&
      h.revision===habitat.revision && h.layout===habitat.layout && h.dwelling?.rev===latest.home.rev;
  }
  const writable=s=>!!contact?.stream&&!entry.outdated?.()&&synced(s)&&
    Number.isSafeInteger(latest.habitat.layout)&&latest.habitat.layout>=confirmed&&latest.habitat.spines>0;
  globalThis[apiName]=Object.assign(place,{writable});
  function restore(previous,next){
    const {ai}=current();
    if(!latest?.home||!ai.mergeHome(next,latest,ai.residentPose)) return false;
    return ai.carryReader?.(previous,next)===true;
  }
  return {tick,frame,info,contact,synced,writable,restore,retry:feed.retry,useHouse:contact?useHouse:undefined};
}
