import { residentLabel } from "../scene/label.mjs";
import {hd0PresenceMenu,hd0Labels} from "../../../../packages/ema/src/worlds/hd0-actions.ts";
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
const tracks=(focus,was,now)=>was===now||(focus==='listen'&&['near','beside'].includes(now));
const choices={glance:'看一眼',listen:'分心听你说',stay:'未要求转头'};
function menu(fields){
  const {local,touches}=hd0PresenceMenu(fields);
  return [...local,...touches];
}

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
  let live=null,last=null,candidate=null,due=0,active=null;
  const pending=new Map();
  let calling=false,version=0,handled=0,reported=0;
  let staged=false,lease=null,waiting=null;
  const timeoutMessage='7 秒内未同步，未发出呼唤。连接恢复后可再按 E。';
  let label='仅观察 · 未提供在场线索',blockedUntil=0;
  // No keystrokes, speaking content or camera pose cross this boundary.
  // Neither the idle bit nor a presence heartbeat is a world event.
  const enabled=name=>document.documentElement?.hasAttribute?.(name)===true;
  const shared=()=>enabled("data-attune")&&enabled("data-life-link");
  // One live observation, shared by the spatial feed and a visitor's physical
  // write. Absence, an unshared cue and a shared busy visitor are distinct.
  function observation(s,op='near'){
    const h=s.house;
    const idle=s.daily?.id!=="sleep"&&!s.night?.slots?.some(slot=>slot?.id==="sleep"||slot?.id==="wash"||slot?.groom)&&
      s.activities?.actors?.[0]?.task!=="nap"&&!h.chatPending&&!(s.now<h.quietUntil)&&
      !h.affection&&!h.ask&&!entry?.busy?.();
    if(!h.present)return {idle};
    const cue=proximity(s);
    if(!cue && !(op==='near'&&arrived&&shared()))return {idle};
    const seen=current().ai?.surroundings?.(s);
    if(!cue)return {idle,sample:{cue:'room',ambient:idle,...(seen?.activity?{roomActivity:seen.activity}:{})}};
    if(!seen)return {idle,sample:{cue}};
    const {seat,activity}=seen;
    const sample={cue,visitor:{seat,activity}};
    // Ordinary conversation has its own positive invitation. No busy bit
    // or object-sharing permission is inferred when it is absent.
    if(op==='near'){
      if(enabled("data-attune"))sample.ambient=idle;
      else if(idle)sample.receive=true;
    }
    return {idle,sample};
  }
  // Dwell belongs to the position, not to the activity. A sip or a draft
  // changes what the visitor is doing, not how long they have been there.
  function position(sample){
    if(!sample){candidate=null;return;}
    const key=sample.cue+"/"+(sample.visitor?.seat??"");
    if(candidate?.key!==key){
      // Withdrawing proximity must not wait for another approach.
      const downgrade=last&&last.fields.cue!=='room'&&sample.cue==='room';
      candidate={key,after:clock()+(downgrade?0:650)};
    }
    if(sample.ambient===undefined)delete candidate.witness;
    return candidate;
  }
  function witness(s){
    if(!candidate||s!==live||s!==current().s)return;
    const sample=valid(s)?observation(s).sample:undefined;
    // Elapsed time alone is not publication. Only the acknowledged position
    // can carry a write; the activity and busy bit still come from right now.
    const witness=position(sample)?.witness;
    if(witness)return {...sample,witness};
  }
  function motors(s,frame){
    if(!frame.sample?.visitor||!frame.idle)return {};
    if(frame.motors)return frame.motors;
    const {ai}=current();
    const touch=ai?.scopeFor?.(s),mask=ai?.localMask?.(s);
    return frame.motors={...(touch==="all"||touch==="gentle"?{touch}:{}),...(mask?{localV2:mask}:{})};
  }
  // Optional channels belong to the contact packet only. They never travel
  // with a write, and the page never supplies a weather value.
  function offer(s,frame){
    const fields={...frame.sample,...motors(s,frame)};
    if(fields.visitor&&fields.ambient&&enabled("data-sky-link")&&!s.windowPreview&&
        s.realWorld?.permissions?.weather==="granted"&&s.realWorld.data?.weather?.source==="model")
      fields.allowSky=true;
    return fields;
  }

  // Speech needs an uninterrupted audience, a gesture its original position
  // and continuous permission. Neither needs the weather.
  function recheck(frame,tx){
    if(!tx||tx.interrupted||tx.voiceOnly)return;
    const {s,house,op,fields}=tx;
    const now=frame?.sample;
    if(!frame||s.house!==house||!house.present||house.revision!==tx.rev||
       house.turn!==tx.epoch||house.discontinuity!==tx.gap||frame.idle!==tx.idle||
       (op==='near'&&(!now||now.ambient!==fields.ambient||now.receive!==fields.receive||
          (fields.cue==='room')!==(now.cue==='room')))){
      tx.interrupted=true;
      return;
    }
    if(op==='visit'||fields.cue==='voice')return;
    if(!now){tx.interrupted=true;return;}
    if(tx.position!==candidate||fields.cue!==now.cue||fields.visitor?.seat!==now.visitor?.seat){
      tx.moved=true;
      tx.skills=[];
    }
    if(tx.skills.length){
      const current=frame.skills??=menu(motors(s,frame));
      tx.skills=tx.skills.filter(id=>current.includes(id));
    }
  }
  const send=(op,revision,data)=>api('contact',{op,revision,...data});
  function note(text){
    label=text;
    for(const id of ['#rwContact','#tiContact']){
      const el=document.querySelector(id);
      if(el&&el.textContent!==text)el.textContent=text;
    }
  }
  function leave({final=false,reconnect=false}={}){
    last=candidate=null;due=blockedUntil=0;
    pending.clear();
    // Only an unpersisted pagehide, with both links still enabled, is
    // evidence of departure. Hidden, disconnected or distant is not away.
    const h=live?.house;
    const depart=final&&shared()&&live===current().s&&h&&!h.local&&!live.rehearsal&&h.revision>=0;
    if(!lease&&!depart)return;
    const revision=depart?h.revision:lease.revision;
    lease=null;
    // The bridge preserves report order. Don't wait for an answer to
    // withdraw, especially on pagehide where this is a final keepalive.
    const withdrawal=send('gone',revision,depart?{depart:true}:undefined).catch(()=>{});
    if(!reconnect)track(withdrawal); // a new viewer never waits on the old one
  }
  function clear(options={}){
    if(document.hidden&&live?.house?.present&&arrived&&!live.house.local&&!live.rehearsal)resumePresence=live;
    else if(!document.hidden&&!options.reconnect)resumePresence=null;
    enteredAt=null;
    cancel();
    calling=false;
    version++;
    if(live?.house){
      delete live.house.attention;delete live.house.settling;
      if(!options.reconnect)live.house.present=false;
    }
    active=null;
    leave(options);
    staged=false;
    note('仅观察 · 未提供在场线索');
  }
  function valid(s,revision=liveRevision()){
    return !!s?.house&&!s.house.local&&!s.rehearsal&&!document.hidden&&
      s.house.revision>=0&&s.house.revision===revision;
  }
  async function deliver(s,op,fields,idle,rev=s.house.revision,voiceOnly=false){
    const ticket=version,started=clock();
    const {cue}=fields,visit=op==='visit',room=cue==='room';
    if(visit)note('到访 · 等她自己决定是否留意');
    if(op==='call')serial++;
    const owner=lease??={s};
    owner.revision=rev;
    if(op==='call')note(voiceOnly?'呼唤中 · 不传演练位置和动作':`呼唤中 · 等待${residentLabel}回应`);
    const tx={s,house:s.house,rev,op,fields,voiceOnly,position:candidate,epoch:s.house.turn,
      skills:menu(fields),gap:s.house.discontinuity,idle,at:started};
    // An explicit invitation neither replaces nor renews the spatial feed.
    if(op==='near'){last=tx;last.key=JSON.stringify(fields);}
    let r;
    try{r=await track(send(op,rev,op==='near'?fields:{...fields,confirm:true}),tx);}catch{}
    const same=ticket===version&&lease===owner&&current().s===s&&s.house===tx.house&&!document.hidden&&!s.rehearsal;
    if(!same||op==='near'&&last!==tx&&!r?.id)return;
    const now=!voiceOnly&&valid(s,op==='near'?liveRevision('near'):liveRevision())?observation(s,op):null;
    recheck(now,tx);
    // A real decision can arrive while the on-screen actors are elsewhere.
    // Report that decision, but never animate/ack a staged or stale pose.
    const target=now?.sample?.cue??'voice';
    const project=now&&!tx.interrupted;
    const fresh=r?.ok&&r.id>handled;
    if(fresh)handled=r.id;
    if(visit&&!project){
      note('到访 · 现场已变化，未补演');
      if(!last)leave();
      return;
    }
    if(visit&&!r?.ok){
      note('到访 · '+({cooldown:'近期已到访，不再重复判断',budget:'本轮额度不足',busy:'她正在忙'}[r?.reason]||'未确认，未重试'));
      if(!last)leave();
      return;
    }
    if(op==='near'){
      // Only the newest report owns the publication. An independent line
      // from an earlier reply still depends on its own continuous audience.
      if(!project){
        if(last===tx&&!now?.sample)leave();
        return;
      }
      if(last===tx){
        if(candidate===tx.position)candidate.witness=r?.ok?r.witness:undefined;
        due=clock()+6500;
        blockedUntil=r?.ok?0:due;
      }
      if(!valid(s))return; // a physical report is not a planner turn
    }
    if(!r?.ok){
      const msg=reasons[r?.reason]||'未确认送达 · 不自动重试呼唤';
      note(msg);
      if(op==='call'){
        toast(msg);
        if(r?.reason==='cooldown')void recover(ticket,serial);
      }
      return;
    }
    if(!r.id){
      if(!active)note(where[cue]+'线索已同步 · 不代表已注意');
      return;
    }
    if(!fresh)return;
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
      if(!voiceOnly&&!last)leave();
      return;
    }
    if(op==='call')toast(`${residentLabel}选择：`+choices[r.focus]+
      (r.focus==='listen'&&document.documentElement?.hasAttribute?.('data-studio-chat')?' · Enter 跟她说话':''));
    note('轨迹 #'+r.id+' · '+(visit?'到访 · ':'')+choices[r.focus]+(r.remark?' · 选择开口':''));
    if(visit)s.house.visit={id:r.id,choice:choices[r.focus],speech:!!r.remark,at:s.now};
    delete s.house.settling;
    active=null;delete s.house.attention;
    const chosen=r.skill??r.touch;
    if(chosen){
      let sent=!enabled("data-outcomes");
      const report=(status,detail)=>{
        if(sent||!enabled("data-outcomes"))return;
        sent=true;
        void api("action-outcome",{source:"resident",id:r.id,status,...(detail?{detail}:{})}).catch(()=>{});
      };
      // The service's TTL includes the round trip, even on older gaze-only replies.
      const actionMs=r.actionRemaining??r.remaining;
      const expired=!Number.isSafeInteger(actionMs)||actionMs<=Math.max(0,clock()-started);
      if(!expired&&tx.skills.includes(chosen)&&current().ai?.residentSkill?.(s,tx.skills,chosen,r.id,report)){
        note('轨迹 #'+r.id+` · ${residentLabel}主动`+hd0Labels[chosen]);
        return;
      }
      report("rejected");
      note('轨迹 #'+r.id+' · 动作未执行 · '+(expired?'已过期':'权限或现场已变化'));
      return;
    }
    if(r.focus==='stay'||r.remaining<500||tx.moved&&r.focus!=='listen'||
        !visit&&!tracks(r.focus,cue,target))return;
    active={id:r.id,revision:rev,cue,target,kind:r.focus,start:s.now,duration:r.remaining/1000};
    s.house.attention=active;
  }
  function track(request,tx){
    const job=Promise.resolve(request).finally(()=>pending.delete(job));
    pending.set(job,tx);
    return job;
  }
  function tick(){
    const s=current().s,t=clock();
    if(live!==s){if(live)clear();live=s;}
    if(waiting)checkWait();
    if(!s?.house)return;
    const h=s.house,liveFrame=valid(s,liveRevision('near'));
    // A stale read feed can refresh one tick after a successful call. Let
    // the already accepted pose finish, but don't acknowledge or renew on it.
    const refreshing=!liveFrame&&phase()==='stale';
    if(resumePresence===s&&liveFrame&&!calling&&shared()){
      // Restore only the existing live visit. Resample geometry after the
      // visibility gap, without replaying arrival or any pending response.
      resumePresence=null;
      h.present=true;
    }
    // No automatic visit before a continuous visible dwell. An existing
    // conversation supersedes arrival, not the other way around.
    let arriving=false;
    if(liveFrame&&valid(s)&&!calling&&!staged&&entry?.claim&&!arrived){
      enteredAt??=t;
      if(h.chatPending||h.quietUntil>0||h.affection)arrived=true;
      else if(t-enteredAt>=6000&&!pending.size)arriving=arrived=h.present=true;
    }else enteredAt=null;
    const [first]=pending.values();
    const frame=liveFrame?observation(s,first?.op):null;
    for(const tx of pending.values())recheck(frame,tx);
    const sample=frame?.sample;
    current().ai?.samplePresence?.(s,sample?.visitor?sample.cue:null,sample?.visitor?.activity);
    const settle=h.settling;
    if(settle&&(s.now-settle.at>=1.3||h.local||settle.revision!==h.revision||s.rehearsal||document.hidden))
      delete h.settling;
    if(active){
      const target=(refreshing?proximity(s):sample?.cue==='room'?null:sample?.cue)||'voice',end=active.start+active.duration;
      const sameScene=(liveFrame||refreshing)&&!h.local&&!s.rehearsal&&!document.hidden&&
        h.present&&h.revision===active.revision;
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
    if(calling&&!waiting||first?.op==='visit')return;
    if(staged!==!!s.house.local){
      clear();
      staged=!!s.house.local;
      if(staged)note(`双人演练 · 按 E 叫${residentLabel}本人，只传呼唤`);
    }
    if(!liveFrame){
      candidate=null;
      // A real gap revokes the lease, not the visitor's physical presence.
      if(!refreshing&&!staged&&last)leave();
      return;
    }
    if(arriving&&frame.idle&&!active&&!handled&&entry.claim()){
      void deliver(s,'visit',{cue:'arrival'},frame.idle);
      return;
    }
    const place=position(sample);
    if(!sample){
      if(last||lease&&!h.present){leave();note('已离开近旁 · 不推断她的反应');}
      return;
    }
    if(t<place.after)return;
    const fields=offer(s,frame);
    const changed=!last||last.interrupted||last.position!==place||last.rev!==h.revision||last.key!==JSON.stringify(fields);
    const poll=last&&sample.ambient!==undefined&&t-last.at>=1000&&h.dwelling?.pulse?.phase==="thinking";
    // A short report in flight delays renewal, never a real change.
    if(changed||!pending.size&&t>=blockedUntil&&(poll||t>=due))void deliver(s,'near',fields,frame.idle);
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
    if(!Number.isSafeInteger(liveRevision('call')))return finishWait(unavailable());
    // A new invitation must not overtake this tab's previous report.
    const [job]=pending.keys();
    if(!job)return finishWait();
    if(slot.job!==job){
      slot.job=job;
      job.then(checkWait,()=>{if(waiting===slot)cancel();});
    }
  }
  async function call(){
    if(calling)return;
    const s=current().s;
    if(s?.rehearsal)return toast(`调试时间线中不会呼唤${residentLabel}，请先结束演练。`);
    if(!s?.house||document.hidden)return;
    const info=cooldown();
    if(info)return remind(info);
    if(live!==s||staged!==!!s.house.local)tick();
    const ticket=version,local=!!s.house.local,until=clock()+7000;
    calling=true;
    try{
      if(phase()==='connecting'||pending.size){
        feedback('正在同步，连上后只叫一次 · 最多等 7 秒 · Esc 取消',7000);
        const proceed=await new Promise(resolve=>{
          waiting={s,local,until,resolve,timer:setTimeout(()=>finishWait(timeoutMessage),7000)};
          checkWait();
        });
        if(!proceed)return;
      }
      if(document.hidden||ticket!==version||s!==current().s||s.rehearsal||!s.house||
         local!==!!s.house.local||clock()>=until)return;
      const rev=liveRevision('call');
      if(!Number.isSafeInteger(rev)||rev<0||(!local&&s.house.revision>rev))return feedback(unavailable());
      // A book pickup or occupied seat can prevent merging a new pose. A
      // verified revision still allows a voice, never a guessed position.
      const voiceOnly=local||s.house.revision!==rev||liveRevision()!==rev;
      toast(voiceOnly?`正在叫${residentLabel} · 只传呼唤，不传位置或动作`:`正在叫${residentLabel}…`);
      if(!voiceOnly){arrived=true;s.house.present=true;}
      const frame=voiceOnly?null:observation(s,'call');
      await deliver(s,'call',frame?.sample?offer(s,frame):{cue:'voice'},frame?.idle,rev,voiceOnly);
    }finally{if(ticket===version)calling=false;}
  }
  // A newer frame in the same visit does not change the caption's original
  // proof. Leaving and returning, even to the same scene, ends that visit.
  function displayReceipt(id,rev){
    const visit=lease;
    let once=false;
    return ()=>{
      if(once)return;
      once=true;
      if(document.hidden||lease!==visit||current().s!==visit.s||visit.s.rehearsal)return;
      void send('spoken',rev,{id}).catch(()=>{});
    };
  }
  function rendered(id){
    if(!active||active.id!==id||reported===id||current().s!==live||
       !valid(live)||!live.house.present||live.house.attention!==active||live.house.revision!==active.revision)return;
    reported=id;
    const ticket=version,choice=choices[active.kind];
    void send('shown',active.revision,{id}).then(r=>{
      if(ticket!==version||!r?.ok)return;
      if(recent?.id===id)recent.shown=true;
      if(active?.id===id)note('轨迹 #'+id+' · '+choice+' · 画面已响应');
    }).catch(()=>{});
  }
  function seatReceipt(s,revision) {
    const arrival=s.house?.arrival;
    if(!arrival||pending.size||calling||!valid(s,revision)||s.house.pair?.id!==arrival.id)return;
    delete s.house.arrival;
    if(arrival.revision!==s.house.revision)return;
    const id=arrival.id;
    track(api("room-arrival",arrival).then(r=>{
      if(current().s!==s||s.house.pair?.id!==id)return;
      if(!r?.ok)toast("座位没有同步，已保留手里的书");
      else s.house.pair.confirmed=true;
    }).catch(()=>toast("座位回执未确认，不自动重试")));
  }
  return {tick,call,cancel,rendered,clear,seatReceipt,witness,get cooldown(){return cooldown();},get waiting(){return !!waiting;},get calling(){return calling;},get label(){return label;}};
}
