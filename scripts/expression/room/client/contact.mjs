import {receiveSight,lensAvailable} from "./resident-view.mjs";
import { residentLabel } from "../scene/label.mjs";
import {blocks,clear,hdZone} from '../scene/floor.mjs';

// Geometry stays in the room. A seat or a sustained, unobstructed approach is
// a cue, NOT a conclusion about where she is looking.
const occluders=blocks.filter(x=>x[6]>=.77);
export function proximity(s){
  const [p,a]=[s.p,s.a],roles=s.places?.roles;
  const d=Math.hypot(p.x-a.x,p.z-a.z);
  if(!Number.isFinite(d)||d>1.55)return null;
  if(roles?.[0]?.seat&&roles[0].seat===roles[1].seat&&roles[0].slot!==roles[1].slot&&
      roles.every(x=>x.down>.93&&x.phase==='idle'))return 'beside';
  const u=[p.x,p.z],v=[a.x,a.z];
  if(hdZone(u)!==hdZone(v)||!clear(u,v,occluders))return null;
  const front=Math.sin(a.yaw)*(p.x-a.x)-Math.cos(a.yaw)*(p.z-a.z);
  return front>-.15*d?'near':null;
}

const reasons={budget:'本轮额度不足',cooldown:'刚叫过她，本次未再呼唤 · C 查看上次记录',stale:'位置已变化，请稍后再试',
  busy:'她正在处理上一件事',expired:'判断返回太晚，不补演动作',invalid:'没有送达'};
const where={room:'同室',beside:'邻座',near:'近旁',voice:'声音'};
// A different distance to the same visitor is not a new person. The
// original cue remains immutable for verification against the reply.
import {hd0Local,hd0Labels} from "../../../../packages/ema/src/worlds/hd0-actions.ts";
const tracks=(focus,was,now)=>was===now||(focus==='listen'&&['near','beside'].includes(now));
const choices={glance:'看一眼',listen:'分心听你说',stay:'未要求转头'};

export function contactView(api,current,liveRevision,toast,clock=()=>performance.now(),phase=()=>null,readLast=null,onRemark=null,entry=null){
  // Tied to this page, NOT to s (reset/return-to-live replaces the scene).
  // A real call, message or sustained absence wins over a late entrance.
  let resumePresence=null;
  let arrived=false, enteredAt=null;
  // The server owns the limit. This is just an in-tab estimate from
  // dispatch, NOT the end of the response and NOT the animation duration.
  const windowMs=45000;
  let recent=null,lookup=null,serial=0;
  function cooldown(){
    if(!recent)return null;
    const seconds=Math.ceil((recent.until-clock())/1000);
    if(seconds<=0){recent=null;return null;}
    const text='轨迹 #'+recent.id+' · 上次选择：'+choices[recent.focus]+
      (recent.shown?' · 画面已响应':recent.stage?' · 演练画面不变':'');
    return {seconds,text};
  }
  function remind(info){
    note(info.text);
    toast(info.text+' · 约 '+info.seconds+' 秒后可再叫',4400);
  }
  // A refresh or another tab can leave us without a local receipt. Only
  // on an explicit server refusal, consult one Inspector page. No retry,
  // storage, animation or acknowledgement is ever generated from history.
  async function recover(ticket,n){
    if(!readLast||lookup)return;
    const job=Promise.resolve().then(readLast);
    lookup=job;
    try{
      const page=await job;
      if(version!==ticket||serial!==n||document.hidden||recent)return;
      const row=page?.rows?.find(x=>x.trigger==='call');
      if(row?.status!=='ok'||!Number.isSafeInteger(row.start)||!Number.isSafeInteger(row.id)||
         !Object.hasOwn(choices,row.plan?.focus))return;
      const left=row.start*1000+windowMs-Date.now();
      if(left<=0||left>windowMs)return;
      recent={id:row.id,focus:row.plan.focus,shown:!!row.shown,until:clock()+left};
      const info=cooldown();
      if(info)remind(info);
    }catch{/* no receipt: keep the server's rejection, never guess a choice */}
    finally{if(lookup===job)lookup=null;}
  }
  let live=null,last='',candidate='',since=0,due=0,revision=-1,active=null;
  let pending=null,calling=false,version=0,handled=0,reported=0;
  let staged=false,lease=null,leaving=null,waiting=null;
  const timeoutMessage='7 秒内未同步，未发出呼唤。连接恢复后可再按 E。';
  let label='仅观察 · 未提供在场线索',blockedUntil=0;
  // No keystrokes, speaking content or camera pose cross this boundary.
  // Neither the idle bit nor a presence heartbeat is a world event.
  const shared=()=>document.documentElement?.hasAttribute?.("data-life-link")===true;
  const opted=()=>document.documentElement?.hasAttribute?.("data-attune")===true;
  // Activity can be known even when unavailable. Both avatars can veto
  // the idle window using the same one bit used during a conversation.
  const idle=s=>s.daily?.id!=="sleep"&&!s.night?.slots?.some(slot=>slot?.id==="sleep"||slot?.id==="wash"||slot?.groom)&&s.activities?.actors?.[0]?.task!=="nap"&&
    !s.house.chatPending && !(s.now<s.house.quietUntil) && !s.house.affection &&
    !s.house.ask && !entry?.busy?.() && !document.hidden && !s.house.local && !s.rehearsal;
  let lastIdle,checked=-Infinity;
  const send=(op,data={})=>api('contact',{op,revision:Math.max(0,revision),...data});
  function note(text){
    label=text;
    for(const id of ['#rwContact','#tiContact']){
      const el=document.querySelector(id);
      if(el&&el.textContent!==text)el.textContent=text;
    }
  }
  function leave(){
    if(!lease)return;
    lease=null;
    // The bridge has one transport slot; never race a previous near/shown.
    const drop=()=>send('gone');
    const job=(pending?pending.then(drop):drop()).catch(()=>{}).finally(()=>{if(leaving===job)leaving=null;});
    leaving=job;
  }
  function clear(){
    if(document.hidden&&live?.house?.present&&arrived&&!live.house.local&&!live.rehearsal)resumePresence=live;
    else if(!document.hidden)resumePresence=null;
    enteredAt=null;
    cancel();
    blockedUntil=0;
    version++;
    if(live?.house){delete live.house.attention;delete live.house.settling;live.house.present=false;}
    last=candidate='';due=0;active=null;lastIdle=undefined;checked=-Infinity;
    leave();staged=false;
    note('仅观察 · 未提供在场线索');
  }
  function valid(s,revision){
    return !!s?.house&&!s.house.local&&!s.rehearsal&&!document.hidden&&
      s.house.revision>=0&&s.house.revision===(revision??liveRevision());
  }
  async function deliver(s,op,cue,rev=s.house.revision,voiceOnly=false){
    const ticket=version,started=clock();
    const visit=op==='visit';
    if(visit)note('到访 · 等她自己决定是否留意');
    if(op==='call')serial++;
    revision=rev;
    lease??={s};
    if(op==='call')note(voiceOnly?'呼唤中 · 不传演练位置和动作':`呼唤中 · 等待${residentLabel}回应`);
    let r;
    const room=cue==='room';
    const visitor=!room&&!visit&&!voiceOnly&&cue!=='voice'&&valid(s) ? current().ai?.surroundings?.(s) : null;
    const epoch=s.house.turn;
    const touch=visitor && !(s.now<s.house.quietUntil) && !s.house.chatPending ?
      current().ai?.scopeFor?.(s) : undefined;
    const localV2=visitor&&!(s.now<s.house.quietUntil)&&!s.house.chatPending?
      current().ai?.localMask?.(s):0;
    const window=(room||visitor)&&op==="near"&&opted()?{ambient:idle(s)}:{};
    if (room && "ambient" in window && valid(s) && s.house.present && !document.hidden && !s.rehearsal && !s.house.local) {
      const activity=current().ai?.surroundings?.(s)?.activity;
      if (activity) window.roomActivity=activity;
    }
    if("ambient" in window){lastIdle=window.ambient;checked=started;}
    try{r=await send(op,{cue,...(!voiceOnly&&valid(s)&&lensAvailable(s)?{lens:"quad-v1"}:{}),...window,...(localV2?{localV2}:{}),...(visitor?{visitor}:{}),...(touch?{touch}:{}),...(op==='call'||visit?{confirm:true}:{})});}catch{}
    if(ticket!==version||current().s!==s||document.hidden||s.rehearsal)return;
    // A real decision can arrive while the on-screen actors are elsewhere.
    // Report that decision, but never animate/ack a staged or stale pose.
    const target=proximity(s)||(room?'room':'voice');
    const project=!voiceOnly&&valid(s)&&rev===s.house.revision&&(visit||tracks(r?.focus,cue,target));
    if(visit&&(!project||s.house.chatPending||entry?.busy()||s.house.quietUntil>s.now)){
      note('到访 · 现场已变化，未补演');leave();return;
    }
    if(visit&&!r?.ok){
      note('到访 · '+({cooldown:'近期已到访，不再重复判断',budget:'本轮额度不足',busy:'她正在忙'}[r?.reason]||'未确认，未重试'));
      leave();return;
    }
    if(op==='near'&&!project){
      if(r?.ok)leave();
      last='';
      return;
    }
    if(r?.ok&&r.eyes&&!voiceOnly&&valid(s))receiveSight(s,r.eyes);
    due=clock()+6500;
    if(!r?.ok){
      blockedUntil=clock()+6500;
      const msg=reasons[r?.reason]||'未确认送达 · 不自动重试呼唤';
      note(msg);
      if(op==='call'){
        toast(msg);
        if(r?.reason==='cooldown')void recover(ticket,serial);
      }
      return;
    }
    last=visit||cue==='voice'?'':cue;
    if(!r.id){
      if(!active)note(where[cue]+'线索已同步 · 不代表已注意');
      return;
    }
    if(r.id<=handled||r.revision!==rev||r.cue!==cue)return;
    if(op==="near"&&window.ambient===true&&(!idle(s)||s.house.turn!==epoch))return;
    if(op==="near"&&shared()&&window.ambient===false&&(r.remark||r.skill||r.touch))return;
    handled=r.id;
    if(r.remark && (project || (voiceOnly && op==='call')))
      onRemark?.({id:'attention:'+r.id,say:r.remark,voice:r.voice===true,started,
        displayed:displayReceipt(r.id,r.revision)});
    if(room){note(r.remark?'她选择了开口 · 同室':'同室 · 不推断视线或位置');return;}
    if(op==='call')recent={id:r.id,focus:r.focus,shown:false,stage:!!s.house.local,until:started+windowMs};
    if(!project){
      const detail='轨迹 #'+r.id+` · ${residentLabel}选择：`+choices[r.focus]+
        (s.house.local?' · 演练画面不变':' · 现场已变化，不补演');
      note(detail);toast(detail,5500);
      // A listen choice has a short server-side lifetime. Sending gone
      // immediately would erase it. Voice never renews as a nearby cue.
      last='';
      if(!voiceOnly)leave();
      return;
    }
    if(op==='call')toast(`${residentLabel}选择：`+choices[r.focus]+
      (r.focus==='listen'&&document.documentElement?.hasAttribute?.('data-studio-chat')?' · Enter 跟她说话':''));
    note('轨迹 #'+r.id+' · '+(visit?'到访 · ':'')+choices[r.focus]+(r.remark?' · 选择开口':''));
    if(visit)s.house.visit={id:r.id,choice:choices[r.focus],speech:!!r.remark,at:s.now};
    delete s.house.settling;
    const menu=hd0Local.filter((_,i)=>localV2&(1<<i)).map(d=>d.id);
    if(touch)menu.push(...(touch==="all"?["hug","pat","kiss"]:["pat","kiss"]));
    const chosen=r.skill??r.touch;
    // TTL is measured at the service. Charge the round trip conservatively;
    // older services expose only a (shorter) remaining gaze interval.
    const actionMs=r.actionRemaining??r.remaining;
    if(chosen && menu.includes(chosen) && Number.isSafeInteger(actionMs) && actionMs>Math.max(0,clock()-started) && r.focus!=="stay" && !s.house.chatPending &&
      s.house.turn===epoch && !(s.now<s.house.quietUntil) &&
      current().ai?.residentSkill?.(s,menu,chosen,r.id,globalThis.document?.documentElement?.hasAttribute?.("data-outcomes")
        ? (status,detail)=>{void api("action-outcome",{source:"resident",id:r.id,status,...(detail?{detail}:{})}).catch(()=>{});} : undefined)){
      active=null;
      note('轨迹 #'+r.id+` · ${residentLabel}主动`+hd0Labels[chosen]);
      return;
    }
    if(chosen){
      const expired=!Number.isSafeInteger(actionMs)||actionMs<=Math.max(0,clock()-started);
      if(globalThis.document?.documentElement?.hasAttribute?.("data-outcomes"))
        void api("action-outcome",{source:"resident",id:r.id,status:"rejected"}).catch(()=>{});
      note('轨迹 #'+r.id+' · 动作未执行 · '+(expired?'已过期':'权限或现场已变化'));
    }
    if(r.focus==='stay'||r.remaining<500){
      active=null;delete s.house.attention;
      return;
    }
    active={id:r.id,revision:rev,cue,target,kind:r.focus,start:s.now,duration:r.remaining/1000};
    s.house.attention=active;
  }
  function run(...args){
    const job=deliver(...args).finally(()=>{if(pending===job)pending=null;});
    pending=job;
    return job;
  }
  function tick(){
    const s=current().s,t=clock();
    if(live!==s){if(live)clear();live=s;}
    if(waiting)checkWait();
    if(!s?.house)return;
    if(resumePresence===s&&valid(s)&&!calling&&shared()&&opted()){
      // Restore only the existing live visit. Resample geometry after the
      // visibility gap, without replaying arrival or any pending response.
      resumePresence=null;
      s.house.present=true;
    }
    const cue=proximity(s);
    const visible=cue&&valid(s)&&s.house.present&&!document.hidden&&!s.rehearsal&&!s.house.local;
    const observed=visible?current().ai?.surroundings?.(s):null;
    current().ai?.samplePresence?.(s,visible?cue:null,observed?.activity);
    const h=s.house,settle=h.settling;
    if(settle&&(s.now-settle.at>=1.3||h.local||settle.revision!==h.revision||s.rehearsal||document.hidden))
      delete h.settling;
    if(active){
      const target=cue||'voice',end=active.start+active.duration;
      const sameScene=!h.local&&h.revision===active.revision&&!s.rehearsal&&!document.hidden;
      if(!sameScene||s.now>=end||!tracks(active.kind,active.target,target)){
        if(sameScene&&active.kind==='listen'&&s.now-end<1.3)
          h.settling={id:active.id,revision:active.revision,at:Math.min(s.now,end)};
        delete h.attention;active=null;
      }else active.target=target;
    }
    if(s.rehearsal||document.hidden){
      if(last||active||candidate||lease)clear();
      return;
    }
    if(calling)return;
    if(staged!==!!s.house.local){
      clear();
      staged=!!s.house.local;
      if(staged)note(`双人演练 · 按 E 叫${residentLabel}本人，只传呼唤`);
    }
    if(staged||!valid(s))enteredAt=null;
    if(staged)return;
    if(!valid(s)){
      if(last&&t>=due+18000)clear();
      return;
    }
    // No polling decision, no activity before a continuous visible dwell.
    // Merely rendering or tabbing in and out is not a call to the model.
    if(entry && !arrived){
      enteredAt??=t;
      if(s.house.chatPending||s.house.quietUntil>0||s.house.affection)arrived=true;
      if(!arrived && t-enteredAt>=6000 && !pending && !leaving && !waiting){
        arrived=true;
        s.house.present=true;
        if(!entry.busy() && !active && !handled && entry.claim()){
          run(s,'visit','arrival');
          return;
        }
      }
    }
    // Room-only can share current activity, never geometry, touch or motor mask. Reacquire
    // visibility after tab restoration without claiming a second arrival.
    const same=shared()&&opted()&&arrived;
    const near=s.house.present&&cue||(same?'room':'');
    const ambientTask=near==="room" && s.house.present ? current().ai?.surroundings?.(s)?.activity : undefined;
    const reading=near?[near,observed?.seat,observed?.activity ?? ambientTask].join("/"):"";
    if(candidate!==reading){candidate=reading;since=t;}
    // Keep each focus receipt attached to the cue it originated from.
    // tracking locally, then report the actual settled seat, not a made-up call.
    if(active?.kind==='listen'&&near&&near!==last)return;
    if(pending||leaving)return;
    if(!near){
      if(last){last='';leave();note('已离开近旁 · 不推断她的反应');}
      return;
    }
    if(t-since<650||t<blockedUntil)return;
    const enabled=opted()&&(near==="room"||!!observed);
    const poll=enabled&&t-checked>=1000&&s.house.dwelling?.pulse?.phase==="thinking";
    const changed=enabled&&lastIdle!==undefined&&lastIdle!==idle(s)&&t-checked>=450;
    const grouped=enabled&&t>=s.house.sampleAfter;
    if(grouped)delete s.house.sampleAfter;
    if(poll||changed||grouped||near!==last||s.house.revision!==revision||t>=due||
       (reading!==s.house.observedCue&&t-due>=-5300)){
      s.house.observedCue=reading;
      if(t<due&&s.house.revision===revision&&!last)return;
      run(s,'near',near);
    }
  }
  function unavailable(){
    const why={offline:'独处服务未连接',off:'已离开房间',stale:'近况已过期，正在重新同步',
      deferred:'独处服务等待重试，按 C 查看原因',blocked:'独处服务已暂停，按 C 查看原因',
      deciding:`${residentLabel}正在做决定`,auth:'独处服务授权未通过'};
    return (why[phase()]||'尚未收到有效的房间状态')+'，未发出呼唤。';
  }
  function feedback(message,ms){
    note(message);toast(message,ms);
  }
  // One short, visible wait for the current keypress, not a queue. Only the
  // existing read feed can make progress. Nothing is retried after dispatch.
  function finishWait(message){
    if(!waiting)return false;
    const slot=waiting;waiting=null;
    clearTimeout(slot.timer);
    if(message&&!document.hidden)feedback(message);
    slot.resolve(!message);
    return true;
  }
  function cancel(){return finishWait('已取消，未发出呼唤。');}
  function checkWait(){
    const slot=waiting;
    if(!slot)return;
    const {s}=slot;
    if(document.hidden||s!==current().s||!s?.house||s.rehearsal||slot.local!==!!s.house.local)return cancel();
    if(clock()>=slot.until)return finishWait(timeoutMessage);
    if(phase()==='connecting')return;
    if(!Number.isSafeInteger(liveRevision()))return finishWait(unavailable());
    // The attention bridge accepts a single packet at a time.
    const busy=pending||leaving;
    if(!busy)return finishWait();
    if(slot.job!==busy){
      slot.job=busy;
      busy.then(checkWait,()=>{if(waiting===slot)cancel();});
    }
  }
  async function call(){
    if(calling)return;
    arrived=true;
    const s=current().s;
    if(s?.rehearsal)return toast(`调试时间线中不会呼唤${residentLabel}，请先结束演练。`);
    if(!s?.house||document.hidden)return;
    const info=cooldown();
    if(info)return remind(info);
    if(live!==s||staged!==!!s.house.local)tick();
    const ticket=version,local=!!s.house.local,until=clock()+7000;
    calling=true;
    try{
      if(phase()==='connecting'||pending||leaving){
        feedback('正在同步，连上后只叫一次 · 最多等 7 秒 · Esc 取消',7000);
        const proceed=await new Promise(resolve=>{
          waiting={s,local,until,resolve,timer:setTimeout(()=>finishWait(timeoutMessage),7000)};
          checkWait();
        });
        if(!proceed)return;
      }
      if(document.hidden||ticket!==version||s!==current().s||s.rehearsal||!s.house||
         local!==!!s.house.local||clock()>=until)return;
      const rev=liveRevision();
      if(!Number.isSafeInteger(rev)||rev<0||(!local&&s.house.revision>rev))return feedback(unavailable());
      // A book pickup or occupied seat can prevent merging a new pose. A
      // verified revision still allows a voice, never a guessed position.
      const voiceOnly=local||s.house.revision!==rev;
      toast(voiceOnly?`正在叫${residentLabel} · 只传呼唤，不传位置或动作`:`正在叫${residentLabel}…`);
      if(!voiceOnly)s.house.present=true;
      await run(s,'call',voiceOnly?'voice':proximity(s)||'voice',rev,voiceOnly);
    }finally{calling=false;}
  }
  // A newer frame in the same visit does not change the caption's original
  // proof. Leaving and returning, even to the same scene, ends that visit.
  function displayReceipt(id,rev){
    const visit=lease;
    let once=false;
    return ()=>{
      if(once)return;
      once=true;
      if(document.hidden)return;
      Promise.resolve(pending).then(()=>{
        if(pending||leaving||document.hidden||lease!==visit||current().s!==visit.s||visit.s.rehearsal)return;
        const job=send('spoken',{id,revision:rev}).catch(()=>{}).finally(()=>{
          if(pending===job)pending=null;
        });
        pending=job;
      }).catch(()=>{});
    };
  }
  function rendered(id){
    if(!active||active.id!==id||reported===id||pending||document.hidden)return;
    reported=id;
    const ticket=version,choice=choices[active.kind];
    pending=send('shown',{id}).then(r=>{
      if(ticket!==version||!r?.ok)return;
      if(recent?.id===id)recent.shown=true;
      note('轨迹 #'+id+' · '+choice+' · 画面已响应');
    }).catch(()=>{}).finally(()=>{pending=null;});
  }
  function seatReceipt(s,revision) {
    const arrival=s.house?.arrival;
    if(!arrival||pending||leaving||calling||!valid(s,revision)||s.house.pair?.id!==arrival.id)return;
    delete s.house.arrival;
    if(arrival.revision!==s.house.revision)return;
    const id=arrival.id;
    pending=api("room-arrival",arrival).then(r=>{
      if(current().s!==s||s.house.pair?.id!==id)return;
      if(!r?.ok)toast("座位没有同步，已保留手里的书");
      else s.house.pair.confirmed=true;
    }).catch(()=>toast("座位回执未确认，不自动重试")).finally(()=>{pending=null;});
  }
  return {tick,call,cancel,rendered,clear,seatReceipt,get cooldown(){return cooldown();},get waiting(){return !!waiting;},get calling(){return calling;},get label(){return label;}};
}
