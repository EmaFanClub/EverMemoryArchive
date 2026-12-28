import { residentLabel } from "../scene/label.mjs";
import {hd0Local,hd0Labels,hd0Fixture,hd0Book} from "../../../../packages/ema/src/worlds/hd0-actions.ts";
import {traces} from "../scene/action-trace.mjs";
import {placeLabel} from '../scene/resident-state.mjs';
import {catalog,retired} from "../scene/editions.mjs";
import {activities,issues,stamp,title,zones} from './room-log.mjs';

const attentionLabel={stay:'保持原来的注意力',glance:'看你一眼',listen:'分心听你说 · 手头活动继续'};
const contactLabel={room:"同室 · 不知道具体位置",arrival:'到访 · 没有呼唤，也没有发言',near:'你在她近旁',beside:'你坐在邻座',voice:'只有呼唤声，不提供位置'};
const names={attention:'判断注意力',
  move:'移动',rest:'休息',reader:'拿起阅读器',read:'读书',next:'翻页',take:'拿书',put:'放下书',
  lower:'把书降到取书托',moveVase:'移开花瓶',shelf:'浏览线上小说目录',bili:'查看 B 站推荐',
  open:'打开条目',later:'换一屏'
};
const status={ok:'回合完成',running:'进行中',deferred:'待重试',blocked:'已暂停',budget:'预算不足',interrupted:'已中断',expired:'已过期',failed:'未确认'};
const phases={reserve:'预留额度',model:'获取决定',execute:'执行动作',done:'回合结束'};
const when=sec=>new Date((sec+28800)*1000).toISOString().slice(5,10).replace('-','/')+' '+stamp(sec);
const timeSpan=n=>{
  const h=Math.floor(n/3600),m=Math.floor(n/60)%60,s=n%60;
  return [(h?h+' 小时':''),(m?m+' 分钟':''),(s?s+' 秒':'')].filter(Boolean).join(' ')||'0 秒';
};
const join=(...bits)=>bits.filter(Boolean).join(' · ');
// Slot numbers alone are not book identities. Historical facts are never re-labelled.
export function recordedTitle(r,id){
  if(!catalog || r.sense?.catalog===catalog)return title(id);
  if(!r.sense?.catalog && retired[id])return "《"+retired[id]+"》（已撤架样书）";
  return "旧版实体书";
}
const at=(r,h,page=true)=>join(placeLabel[h.at],activities[h.activity],
  h.hand!=null&&'手持'+recordedTitle(r,h.hand),page&&h.page&&'第 '+h.page+' 页');
const progress=o=>o.page!=null?'第 '+o.page+' 页'+(o.row!=null?' 第 '+o.row+' 行':''):'';
const change=(r,c)=>{
  const b=recordedTitle(r,c.book),z=zones[c.zone];
  switch(c.kind){
    case 'missing':return z+'上没看到原来的'+b+'，去向未知。';
    case 'added':return z+'上多了'+b+'。';
    case 'familiar':return '在'+z+'上又见到了'+b+'。';
    case 'shifted':return b+'换到了'+z+'。';
    case 'reordered':return z+'上的书顺序变了。';
  }
};
const kind={wish:'短期心愿',reading:'中断的阅读',desk:'中断的浏览'};
const follow={changed:'已修改',released:'已放下',resumed:'本轮已继续',not_resumed:'本轮未继续',no_link:'未明确关联'};
const physical=p=>p?.action&&p.action!=='attention'; // Old attention rows were not World actions either.
const action=r=>{
  const p=r.plan;
  if(r.outbound)return '尝试用'+(r.outbound.via==='phone'?'手机':'电脑')+'联系';
  const focus=attentionLabel[p?.focus]||status[r.status];
  if(r.trigger==='ambient')return join(r.course?.opening?"一次交互机会":"物件变化",physical(p)?hd0Labels[p.action]:focus);
  if(r.trigger==='visit')return join('到访',focus);
  if(r.trigger==='call')return join('呼唤',focus);
  if(!physical(p))return focus;
  const name=names[p.action]||hd0Labels[p.action]||'动作未识别';
  const dest=placeLabel[p.to];
  if(p.action==='move'&&dest)return '去'+dest;
  if(p.action==='take'&&p.book!=null)return '拿起'+recordedTitle(r,p.book);
  if(p.action==='put'&&r.before.hand!=null)return '放下'+recordedTitle(r,r.before.hand);
  if(p.action==='lower'&&p.book!=null)return '把'+recordedTitle(r,p.book)+'降到取书托';
  if(p.action==='open'&&p.item!=null)return '打开第 '+(p.item+1)+' 项';
  return join(name,dest);
};
const viewOf=r=>{
  const s=r.sense;
  if(!s)return [r.status==='budget'?'未进入感知阶段。':'没有留存本轮的感知快照。'];
  const lines=[at(r,r.before,false),...s.changes.map(c=>change(r,c))];
  for(const delta of s.ambient||[])lines.push(join(hd0Fixture(delta.object)?.label||"物件",
    delta.count===1?"1 次变化 · 不是呼唤":delta.count+" 次变化合并带入 · 不是呼唤",...(delta.via||[]).map(k=>({delivery:"关联：她交给你的这一份",concern:"关联：还在惦记",experience:"关联：她回顾过的经历"})[k])));
  if(s.contact)lines.push(join(r.trigger==='visit'?'在房间停留':r.trigger==='call'?'收到一次呼唤':'附近线索（没有呼唤）',contactLabel[s.contact]));
  if(!s.near.length&&!s.changes.length)lines[0]+=' · 附近未见实体书';
  const material=join(s.items&&'可选条目 '+s.items+' 项',s.page!=null&&'阅读位置：'+progress(s),s.lines&&'本轮可见 '+s.lines+' 行');
  if(material)lines.push(material);
  return lines;
};
export function reviewHints(v){
  if(!v)return [];
  const results={applied:"执行了这一步",page_end:"视线到页末",last_line:"视线到末页末行",completed:"已完成",cancelled:"中断",rejected:"未执行",failed:"未完成",unconfirmed:"结果未知"};
  const lines=v.events.map(e=>"回顾 · "+(e.turn?"#"+e.turn:e.source==="room"?"房间":"生活")+" · "+stamp(e.at)+" "+
    (names[e.action]??hd0Labels[e.action])+"："+results[e.status]+(e.used?" · 她提到了这件事":""));
  if(v.feeling)lines.push("这一轮留下了自己的感受"+(v.wish?"，也有了牵挂":"")+"。");
  else if(v.events.length)lines.push("经历已提供，没有留下新感受。");
  if(v.effect)lines.push((v.prior?"#"+v.prior+" ":"之前的")+"感受 · "+
    ({offered:"已提供，未确认回应",echo:"她说又想起了",release:"她选择放下"})[v.effect]);
  for(const k of v.wishes)lines.push("#"+k+" 同轮留下的牵挂再次出现。");
  return lines;
}
function memories(r){
  if(!r.sense)return ['没有本轮召回记录。'];
  const passive=['ambient','call','visit'].includes(r.trigger);
  const hints=r.recall.map(o=>join(kind[o.kind],o.book!=null&&recordedTitle(r,o.book),placeLabel[o.at],progress(o),
    passive?'仅带入，不改进度':follow[o.follow]||'后续未确认'));
  const sources={continuous:'近 72 小时活动回执',dialogue:'工坊近期对话',activity:'自己的活动',reflection:'自己的感受',displayed:'房间已显示的话',scene:'同空间经历',shared:'跨世界经历',together:'共同活动回执'};
  for(const v of r.shared||[]){
    const state={offered:"她发出了邀请，未确认答复",accepted:"对方当时答应了",declined:"对方后来婉拒了",
      unclear:"对方还没确定",deferred:"对方想改天",withdrawn:"她已撤回邀请"}[v.state];
    const period={past:"时间已过",before:"还没到提过的时段",during:"在当时提到的时段内"}[v.period];
    hints.push("共同经历 #"+v.ref+" · "+state+" · "+period+"。不是行动指令。");
  }
  if(r.included?.length)hints.unshift('本轮提供：'+r.included.map(k=>sources[k]).join('、')+'。不代表她一定采纳。');
  hints.push(...reviewHints(r.review));
  if(r.weave){
    const labels={weather:"天气",person:"人",object:"物件",memory:"经历"};
    const names=xs=>xs.map(k=>labels[k]).join("、");
    for(const x of r.weave.recalled)hints.push(join("联想 #"+x.id,
      x.depth===2?"经相同主题间接唤起":"直接唤起",names(x.via),"已带入，不代表采纳"));
    const act={created:"新建",kept:"重新确认",forgotten:"放下"}[r.weave.change];
    if(act)hints.push(join(act+"联想 #"+r.weave.id,names(r.weave.kinds),"主题仅本人可见"));
    if(r.weave.change==="ignored")hints.push("这次没有写入新的联想。");
  }
  if(passive)hints.push('只判断此刻要不要回应，不改变下次安排。');
  if(r.sense.previous)hints.push('带入了先前的读书笔记（仅记录有无）。');
  if(!r.recall.length)hints.push('本轮没有召回短期心愿或未完成的事。');
  return hints;
}
function decision(r){
  const p=r.plan;
  if(!p&&r.status!=='ok')return [r.status==='budget'?'未请求模型。':r.status==='running'?'还在等待决定。':'没有收到可记录的决定。'];
  if(!physical(p))return [action(r)];
  return [action(r),join(p.seconds!=null&&timeSpan(r.course?.delay??p.seconds)+'后再考虑',p.untilEnd&&'读至页末再考虑')].filter(Boolean);
}
function outcome(r){
  const turn=r.status!=='ok'&&join(r.status==='failed'?'回合未完成':'回合'+status[r.status],
    r.reason==='action'?'后续动作未完成':issues[r.reason]);
  if(r.execution){
    const e=r.execution;
    const stage={started:"已开始 · 等待结算",completed:"已完成",cancelled:"已中断 · 未结算"}[e.stage];
    return [join(hd0Labels[e.action],stage,new Date(1000*(e.at??e.start)).toLocaleTimeString()),turn].filter(Boolean);
  }
  const executed=r.step==='done'&&physical(r.plan)&&join('已执行',r.after&&'正式决定 #'+r.after.revision);
  if(turn&&executed)return [executed,turn];
  const failed=r.step==='execute'&&r.reason==='action';
  if(r.status==='running')return ['正在'+phases[r.step]+'，可稍后刷新。'];
  if(r.status==='interrupted')return ['在「'+phases[r.step]+'」时中断，结果未确认。'];
  if(r.status==='expired')return [join(failed&&issues.action,'判断返回时线索已过期，没有触发画面。')];
  if(r.trigger==='call'||r.trigger==='visit'||r.trigger==='ambient'&&!r.execution){
    if(r.status==='budget')return ['预算未预留，本次没有请求判断。'];
    if(r.status!=='ok')return [join('判断未完成',issues[r.reason]),'没有确认注意力转移。'];
    return [r.after&&at(r,r.after),r.next&&'原计划 '+when(r.next)].filter(Boolean);
  }
  const ok=r.status==='ok';
  const result=ok?executed||(failed?join(status.ok,issues.action):'本轮没有实体动作回执。'):
    r.status==='budget'?'未预留到足够额度，没有执行动作。':
    join(phases[r.step]+'未完成',issues[r.reason],status[r.status]);
  const label=r.status==='deferred'?'计划重试':r.status==='budget'?'额度重置后再试':'下次计划';
  const state=r.after&&join(at(r,r.after),r.before.hand!=null&&r.after.hand==null&&'已放下'+recordedTitle(r,r.before.hand));
  return [result,state,r.next!=null&&label+' '+when(r.next)+
    (ok&&r.plan?.untilEnd&&r.after?.activity==='reading'?'（到页末可能提前）':'')].filter(Boolean);
}
export function explain(r){
  const value={action:action(r),sense:viewOf(r),recall:memories(r),plan:decision(r),result:outcome(r)};
  if(r.trigger==='invitation')value.sense.unshift("你请人转达了联系邀请。这不是一条群消息，也不是她主动发起的。");
  const d=r.course; // Older archives also recorded intentions.
  const label={phone:"手机",computer:"电脑"};
  if(d){
    const event={offered:"已提供，没有要求回应",formed:"她想找你",replaced:"她换了想法",wait:"她想再等等",attempt:"她决定试试",dropped:"她已放下",unavailable:"现场条件不满足"}[d.change];
    if(event)value.recall.push(join("交互意图 #"+d.ref,event,d.source?"来自轨迹 #"+d.source:""));
    if(d.company!=="unknown")value.sense.push({present:"同室，未提供位置",near:"近旁，可以尝试交流",occupied:"暂不宜打扰",away:"收到离场信号"}[d.company]);
    if(d.goal)value.plan.push({formed:"保留当前不能做的事",chosen:"她重新选择了原先想做的事",possible:"之前的想法现在可做",blocked:"之前的想法仍有条件未满足",dropped:"放下了之前的想法"}[d.goal]);
    if(d.duration)value.plan.push("活动预计 "+d.duration+" 秒 · "+d.delay+" 秒后再决定");
    if(d.media?.length)value.sense.push("可用设备："+d.media.map(k=>label[k]).join("、"));
  }
  const m=r.outbound??d?.medium;
  if(m){
    value.plan.push(stamp(m.started)+"  选了"+label[m.via]+(m.attention==="alongside"?" · 手头的事继续":m.attention==="foreground"?" · 专心联系":""));
    if(m.taken)value.result.push(stamp(m.taken)+"  "+(m.via==="phone"?"拿起随身手机":m.travel?"到了书桌前":"使用桌上的电脑"));
    if(m.opened)value.result.push(stamp(m.opened)+"  在"+label[m.via]+"上打开 QQ");
  }
  const receipt=r.outbound??(d?.channel==="outside" && d);
  if(receipt)value.result.push((receipt.reported?stamp(receipt.reported)+"  ":"")+(({sent:"原私人群已确认发送，不表示已读",cancelled:"现场改变，未投递",uncertain:"投递未确认，不重发"})[receipt.delivery]||"选择联系，尚无回执"));
  const choice=r.plan?.focus;
  if(r.sense?.contact||r.trigger==='call'||r.trigger==='visit'||r.displayed){
    if(r.status!=='ok'||!choice)value.attention=['未确认是否转移注意力。'];
    else if(r.sense?.contact==="room")value.attention=["只知道同室，不推断视线。"];
    else if(choice==='stay')value.attention=['没有请求转头。'];
    else value.attention=[join('她选择',attentionLabel[choice]),r.shown?
      '本机已渲染转头 · '+stamp(r.shown):'尚无画面回执，不能确认动作已显示。'];
    if(r.plan?.skill)value.attention.push("选择了"+hd0Labels[r.plan.skill]+"。现场是否执行请查现场动作。");
    if(r.plan?.touch)value.attention.push('她想'+({hug:'抱抱你',pat:'摸摸你的头',kiss:'亲一下你的脸颊'})[r.plan.touch]+'。这是本轮选择，不代表已完成接触。');
    if(r.displayed)value.attention.push('房间文字已完整显示 · '+stamp(r.displayed)+'。不表示已听见。');
    else if(r.plan?.wantsSpeech)value.attention.push('她选择在房间里开口，尚无完整文字回执。');
    else if(['visit','ambient'].includes(r.trigger) && choice && r.status==='ok' && !physical(r.plan))
      value.attention.push('这次没有选择开口。');
  }
  return value;
}

function text(tag,value,cls){
  const el=document.createElement(tag);
  el.textContent=value;
  if(cls)el.className=cls;
  return el;
}
function detail(host,r){
  const info=explain(r);
  const heading=text('div','','ti-headline');
  heading.append(text('strong',when(r.start)),text('span',status[r.status],'ti-state'));
  const meta=join('轨迹 #'+r.id,r.trigger==='ambient'?'实时感知':r.trigger==='visit'?'到访':r.trigger==='call'?'主动呼唤':r.trigger==='retry'?'重试':r.trigger==='invitation'?'应邀联系':r.trigger==='studio'?'工坊交互':'计划唤醒',
    r.start>r.due+5&&'原定 '+when(r.due),
    r.end!=null&&'耗时 '+timeSpan(Math.max(0,r.end-r.start)));
  host.dataset.outcome=r.status;
  host.replaceChildren(heading,text('small',meta));
  const stages=[['感知',info.sense],['想起',info.recall],['决定',info.plan],['执行',info.result]];
  if(info.attention)stages.splice(1,0,['注意',info.attention]);
  for(const [index,[name,lines]] of stages.entries()){
    const area=text('section','','ti-stage');
    area.append(text('h3',name));
    const body=text('div','');
    for(const line of lines)body.append(text('p',line));
    if(index===0&&r.sense){
      const {near}=r.sense,actions=[...r.sense.actions,...(r.sense.skills||[])];
      const extra=document.createElement('details');
      extra.append(text('summary',join(near.length&&'附近 '+near.length+' 本书','可选动作 '+actions.length+' 项')));
      const here=hd0Fixture(r.sense.at);
      if(here)extra.append(text("p",join("所在物件",here.label,here.id)));
      if(r.sense.hand!=null)extra.append(text("p",join("手中",hd0Book(r.sense.hand)?.id)));
      for(const n of near)extra.append(text('p',join(zones[n.zone],recordedTitle(r,n.book),hd0Book(n.book)?.id,n.take?'可拿':'当前不可拿')));
      extra.append(text('p',actions.map(a=>hd0Labels[a]||names[a]).join('、')));
      body.append(extra);
      if(near.length&&near.length<=3)extra.open=true;
    }
    area.append(body);
    host.append(area);
  }
  host.append(text('small','只记录当时提供的线索与执行回执，不推测她的想法。心愿、聊天和书页原文不保存在轨迹里。','ti-note'));
  host.scrollTop=0;
}

const actionName=id=>names[id]??hd0Labels[id]??id;
const factState={applied:"已执行这一步",completed:"已完成",started:"仅开始",cancelled:"中断",failed:"未完成",unconfirmed:"结果未知"};
const pointer=p=>p.action==="studio_os"?p.day.slice(5)+" "+stamp(p.at).slice(0,5)+" · 工坊角色感受":p.day.slice(5)+" "+stamp(p.at).slice(0,5)+" · #"+p.turn+" "+actionName(p.action)+" · "+factState[p.result];

export function outcomeHint(r){
  const causes={withdrawn:"她主动撤回",permission:"权限不可用",changed:"现场变化",
    interrupted:"中途停止",busy:"暂忙",expired:"超时"};
  const phase=r.detail?.phase==="prepare"?"准备阶段":r.detail?.phase==="perform"?"执行阶段":"";
  const reason=causes[r.detail?.cause];
  const status=r.status==="rejected"?"未执行":factState[r.status];
  return [when(r.at),actionName(r.action),phase,r.status==="cancelled"&&reason?null:status,reason]
    .filter(Boolean).join(" · ");
}

function longView(host,data,refresh){
  const title=text("div","","tr-header");
  const intro=text("div","");
  intro.append(text("h3","长期回顾"),text("small",data.through+" 止 · "+data.activeDays+" 个有记录的自然日 · "+data.turns+" 条经历"));
  const range=text("div","","tr-range");
  range.setAttribute("aria-label","回顾天数");
  for(const n of [7,30]){
    if(n>data.retention)continue;
    const b=text("button",n+" 天");
    b.type="button";
    b.setAttribute("aria-pressed",String(n===data.days));
    b.onclick=()=>refresh(n);
    range.append(b);
  }
  title.append(intro,range);
  host.replaceChildren(title);
  host.scrollTop=0;
  const note=(parent,s)=>parent.append(text("small",s,"tr-hint"));
  const area=(index,label)=>{
    const section=text("section","","tr-section");
    const h=text("h3","");
    h.append(text("span",index),document.createTextNode(label));
    section.append(h);
    host.append(section);
    return section;
  };
  function group(parent,g,title,description){
    const box=text("details","");
    const row=text("summary","");
    row.append(text("b",title),text("span",g.days+" 天 · "+g.count+" 轮"));
    box.append(row);
    if(description)note(box,description);
    for(const p of g.examples)box.append(text("p",pointer(p)));
    if(g.days>g.examples.length)note(box,"仅列最近 5 天的代表轮次。最早见于 "+pointer(g.first));
    parent.append(box);
  }
  if(!data.turns&&!data.receipts?.length){
    note(host,"这个时段没有可用的自主决定或已识别的角色经历。");
    return;
  }
  const a=area("01","反复对什么感兴趣？");
  if(data.interests.length){
    note(a,"她在不同日子的感受中提到过这些主题。反复提到不一定是喜欢。");
    for(const g of data.interests)group(a,g,g.label);
  }else note(a,"还没有足够的跨日证据。常做一件事，不一定是喜欢。");
  if(data.reflections.length){
    const sub=text("details","","tr-fold");
    sub.append(text("summary","常出现在她感受里的经历"));
    for(const g of data.reflections)group(sub,g,actionName(g.label),"这是她回顾时引用的经历，不表示已经完成，也不代表喜欢。下方是发生回顾的轮次。");
    a.append(sub);
  }
  if(data.routines.length){
    const sub=text("details","","tr-fold");
    sub.append(text("summary","反复做的事 · 不算作兴趣"));
    for(const g of data.routines)group(sub,g,actionName(g.last.action));
    a.append(sub);
  }
  const b=area("02","她想做的事，后来怎样了？");
  const steps={formed:"提出",replaced:"换了想法",superseded:"被新意图替代",wait:"等一等",
    offered:"再次提供给她",unavailable:"尝试未获执行机会",blocked:"当时不可用",possible:"当时可选",
    dropped:"主动放下",attempt:"尝试联系",attempted:"曾尝试",chosen:"选中"};
  const proofs={...factState,sent:"已发送",displayed:"房间已显示",uncertain:"送达未知"};
  for(const trail of data.intentions??[]){
    const box=text("details",""), row=text("summary","");
    const describe=s=>steps[s.step]+(s.result?" · "+proofs[s.result]:"");
    const label=trail.kind==="contact"?"想联系对方":actionName(trail.action);
    row.append(text("b",label+" · #"+trail.source),
      text("span",describe(trail.steps.at(-1))));
    box.append(row);
    for(const [i,s] of trail.steps.entries()){
      if(i===1&&trail.total>trail.steps.length)note(box,"省略中间 "+(trail.total-trail.steps.length)+" 次记录");
      box.append(text("p","#"+s.turn+" · "+when(s.at)+" "+describe(s)));
    }
    b.append(box);
  }
  if(data.intentions?.length)note(b,"编号指向第一次提出的轮次。这里只记经过，不代表她现在还想做。");
  if(data.unmatched)note(b,data.unmatched+" 条记录缺少可核对的来源或回执链，未串联。");
  if(data.receipts?.length){
    const box=text("details","","tr-fold");
    box.append(text("summary","现场动作回执 · "+(data.moreReceipts?"最近 ":"")+data.receipts.length+" 条"));
    note(box,"这些动作没有可核对的意图编号，单独列出。");
    for(const r of data.receipts)box.append(text("p",outcomeHint(r)));
    b.append(box);
  }
  const open=data.gaps.filter(g=>g.kind==="unlisted");
  if(open.length){
    note(b,"以下牵挂可能涉及世界尚未登记的能力。需要核对，不代表她仍想做。");
    for(const g of open)group(b,g,g.label,"未登记 · "+g.skill+(g.listedAtDecision===true?" · 此前曾有":""));
  }else note(b,"没有可核对的未登记能力。被打断、尚未授权或暂时不可用，都不算缺口。");
  const others=data.gaps.filter(g=>g.kind!=="unlisted");
  if(others.length){
    const sub=text("details","","tr-fold");
    sub.append(text("summary","已有能力或还需核对的愿望"));
    for(const g of others)group(sub,g,g.label,g.kind==="registered"?
      "当前已登记 · "+actionName(g.skill)+(g.listedAtDecision===false?" · 提出时尚未登记":"")+"，不等于已获准或已实现。":"未关联能力键，暂不作判断。");
    b.append(sub);
  }
  const c=area("03","昨天的经历影响了今天吗？");
  const contrasts=data.links.filter(l=>l.kind==="contrast");
  const recent=contrasts.filter(l=>l.yesterday);
  if(!recent.length)note(c,"昨天 → 今天：尚未看到她再次想起一段经历后，在相近情境下做出不同选择的证据。");
  for(const l of [...recent,...contrasts.filter(l=>!l.yesterday)]){
    const box=text("div","","tr-link");
    box.append(text("b",(l.yesterday?"昨天 → 今天":"跨日")+" · "+actionName(l.matched[0].action)+" → "+actionName(l.to.action)),
      text("p","留下感受 · "+pointer(l.from)),text("p","这次选择 · "+pointer(l.to)));
    note(box,"过去 "+l.matched.length+" 次相近情境都选了"+actionName(l.matched[0].action)+"（"+l.matched.map(m=>"#"+m.turn).join("、")+"）。两项均可选。这次想起旧感受后选择不同，但不能单凭轨迹证明因果。");
    c.append(box);
  }
  const weak=data.links.filter(l=>l.kind!=="contrast");
  if(weak.length){
    const sub=text("details","","tr-fold");
    sub.append(text("summary","只确认了再次提供、回应或放下"));
    for(const l of weak){
      const label={offered:"只提供了旧感受",echo:"明确回应，未证实改选",release:"选择放下"}[l.kind];
      sub.append(text("p",label+" · #"+l.from.turn+" → "+pointer(l.to)));
    }
    c.append(sub);
  }
  if(data.unresolvedReferences)note(c,data.unresolvedReferences+" 条关联的来源不在可核对范围内，已排除。");
  if(["interests","routines","gaps","links","reflections","intentions"].some(k=>data[k+"Total"]>data[k]?.length))
    note(host,"每类最多列 60 项。可缩短时间窗口核对。");
  note(host,"北京时间 · 最近 "+data.days+" 天。回顾只供查看，不写回记忆或人格。");
}

const modes={prompt:"及时回应",balanced:"均衡",arrival:"按到达顺序"};
const how={
  prompt:"优先处理直接来信和重要联系人的消息，缩短等候连发的时间。",
  balanced:"来信保留优先级，多等一会儿，把连发的话放在一起。",
  arrival:"不插队。各段对话按到达顺序处理。"
};
const evidence={direct:"直接来信",owner:"主要联系人",contact:"双人对话 · 已绑定联系人",reply:"回复了她",ordinary:"一般来信"};
const inboxStage={queued:"已入队",batched:"等候会话",session:"准备上下文",submitted:"已提交模型",returned:"模型已返回",
  done:"本轮结束 · 无发送回执",failed:"处理失败",changed:"收件角色变化 · 未转交",unrouted:"找不到收件角色"};
const elapsed=ms=>ms<1000?ms+" ms":ms<60000?(ms/1000).toFixed(1)+" 秒":timeSpan(Math.round(ms/1000));
const passiveStages={observed:"旁路收到 · 未确认带入",included:"已随对话提交",contextReturned:"已带入 · 模型已返回",contextFailed:"随对话提交 · 调用失败"};
function explainSleep(row){
  if(!row.phone)return [];
  return [["phone","睡眠短暂中断 · 已醒来拿起手机（回复时自动执行）"]];
}
function explainContext(row){
  const clock=t=>stamp(Math.floor(t/1000))+"."+String(t%1000).padStart(3,"0");
  const steps=[clock(row.queued)+"  当时没有可用的被动回复窗口，未单独发起对话。"];
  if(row.submitted)steps.push(clock(row.submitted)+"  片段作为先前的上下文，与后来的同群来信一起提交。");
  if(row.returned)steps.push(clock(row.returned)+"  该轮模型调用返回，不代表逐条阅读或回复。");
  if(row.stage==="contextFailed")steps.push("该轮调用失败，不会把片段当作新消息补发。");
  if(row.stage==="observed")steps.push("没有提交证据。片段可能因时间、数量限制或重载而消失，不会排队补发。");
  return {title:when(Math.floor(row.queued/1000))+" · 双人对话",result:passiveStages[row.stage],
    detail:row.submitted>=row.queued?"距首次带入 "+elapsed(row.submitted-row.queued):"短期上下文 · 不是待回复任务",steps};
}
export function explainLetter(row){
  if(Object.hasOwn(passiveStages,row.stage))return explainContext(row);
  const moments=[["queued","进入 EMA"],["batched","取出批次"],["session","会话就绪"],["submitted","提交模型"],...explainSleep(row),
    ["returned","模型返回"],["posted","核对到同一会话的发送回执"],["closed","本轮处理结束"]];
  const clock=t=>stamp(Math.floor(t/1000))+"."+String(t%1000).padStart(3,"0");
  const steps=moments.filter(([k])=>row[k]!=null).map(([k,v])=>clock(row[k])+"  "+v);
  const result=row.posted?(row.size>1?"本批有发送回执":"有发送回执"):inboxStage[row.stage]||"未确认";
  const detail=join(modes[row.mode],row.size>1?"合并 "+row.size+" 条":"",row.attempts>1?"第 "+row.attempts+" 次处理":"",
    row.submitted>=row.queued?"到提交 "+elapsed(row.submitted-row.queued):"");
  return {title:when(Math.floor(row.queued/1000))+" · "+evidence[row.basis],result,detail,steps};
}
function inboxView(host,data,load,older,newer){
  const title=text("div","","tr-header"),caption=text("div","");
  caption.append(text("h3","来信"),text("small","近 30 天 · 区分当轮来信与先前片段，按北京时间排列"));
  const controls=text("div","","tr-range");
  controls.style.flexWrap="wrap";
  controls.setAttribute("aria-label","来信优先级");
  for(const [mode,label] of Object.entries(modes)){
    const b=text("button",label);
    b.type="button";
    b.setAttribute("aria-pressed",String(mode===data.mode));
    b.onclick=()=>{if(mode!==data.mode)load({mode});};
    controls.append(b);
  }
  title.append(caption,controls);host.append(title);
  host.append(text("p",how[data.mode]+" 新设置只影响后续来信，不打断当前回复。","tr-hint"));
  const gate={open:"当前有可用的被动回复窗口。",closed:"当前没有可用的被动回复窗口。未 @ 的旁路片段不会单独触发回复。",unknown:"暂时无法核实被动回复窗口。"};
  host.append(text("p","QQ 双人群 · "+gate[data.passive]+" 这是此刻的状态，不代表此前每条消息的情况。","ti-note"));
  const area=text("section","","tr-section");
  if(!data.rows.length)area.append(text("p","还没有来信记录。不会补录旧消息。"));
  for(const row of data.rows){
    const item=text("details",""),line=text("summary",""),v=explainLetter(row);
    line.append(text("span",v.result),document.createTextNode(v.title));
    item.append(line,text("small",v.detail));
    if(Object.hasOwn(passiveStages,row.stage))item.dataset.kind="prior-context";
    for(const step of v.steps)item.append(text("p",step));
    if(row.posted&&row.stage==="failed")item.append(text("small","已有发送回执，但后续处理失败。"));
    area.append(item);
  }
  const nav=text("div","","tr-range");
  for(const [name,go] of [["上一页",newer],["更早",older]]){
    if(!go)continue;
    const b=text("button",name);b.type="button";b.onclick=go;nav.append(b);
  }
  host.append(area,nav,text("small","回执按整批核对，不代表逐条答复或对方已读。没有回执也不代表她决定不回。","ti-note"));
  host.scrollTop=0;
}

import {showSight} from "./resident-view.mjs";
export function mountTrajectory(button,readPage){
  if(!readPage){button.hidden=true;return;}
  const ui=document.createElement('dialog');
  ui.id='trajectoryInspector';
  ui.setAttribute('aria-labelledby','tiTitle');
  ui.innerHTML=
    '<div class="ti-bar"><div><h2 id="tiTitle">生活轨迹</h2>'+
    `<small>生活与呼唤 · 北京时间 · 最近 30 天</small><small id="tiContact">仅观察 · 按 E 叫${residentLabel}</small></div>`+
    '<button type="button" data-ti="sight">视野</button>'+
    '<button type="button" data-ti="inbox">来信</button>'+
    '<button type="button" data-ti="review">长期回顾</button>'+
    '<button type="button" data-ti="actions">现场动作</button><button type="button" data-ti="reload">生活记录</button>'+
    '<button type="button" data-ti="close" aria-label="关闭生活轨迹">×</button></div>'+
    '<div class="ti-notice" role="status"></div>'+
    '<div class="tr-review" role="region" aria-label="长期回顾" tabindex="0" hidden></div>'+
    '<div class="ti-grid" hidden><div class="ti-trail">'+
    '<div class="ti-list" role="group" aria-label="选择一轮"></div>'+
    '<div class="ti-pages"><button type="button" data-ti="newer">上一页</button>'+
    '<small></small><button type="button" data-ti="older">更早</button></div></div>'+
    '<article tabindex="0" aria-label="本轮详情"></article></div>';
  document.body.append(ui);
  const find=q=>ui.querySelector(q);
  const list=find('.ti-list'),count=find('.ti-pages small'),grid=find('.ti-grid');
  const body=find('article'),note=find('.ti-notice');
  const newer=find('[data-ti=newer]'),older=find('[data-ti=older]'),reload=find('[data-ti=reload]');
  const review=find('[data-ti=review]'),panel=find('.tr-review');
  review.hidden=!readPage.review;
  let serial=0,cursors=[],tail=0;
  const inbox=find('[data-ti=inbox]');
  inbox.hidden=!readPage.inbox;
  inbox.onclick=()=>letterPage({before:0});
  async function letterPage(req,stack=[0]){
    const token=++serial;
    clear();
    inbox.disabled=review.disabled=reload.disabled=true;
    message(req.mode?'正在保存来信设置…':'正在核对来信…');
    try{
      const data=await readPage.inbox(req);
      if(token!==serial||!ui.open)return;
      if(!data||req.mode&&data.mode!==req.mode)throw Error();
      panel.setAttribute("aria-label","来信");
      const go=xs=>letterPage({before:xs.at(-1)},xs);
      inboxView(panel,data,q=>letterPage(q),data.more?()=>go([...stack,data.rows.at(-1).n]):null,
        stack.length>1?()=>go(stack.slice(0,-1)):null);
      message('');
      panel.hidden=false;
      panel.focus({preventScroll:true});
    }catch{
      if(token===serial&&ui.open)message(req.mode?'无法确认设置是否保存，请重新打开来信核对。':'暂时读不到来信。这不代表她没有收到。');
    }finally{
      if(token===serial)inbox.disabled=review.disabled=reload.disabled=false;
    }
  }
  async function summarize(days){
    const token=++serial;
    clear();
    inbox.disabled=review.disabled=reload.disabled=true;
    message('正在核对跨日证据…');
    try{
      const data=await readPage.review(days);
      if(token!==serial||!ui.open)return;
      panel.setAttribute("aria-label","长期回顾");
      longView(panel,data,summarize);
      message('');
      panel.hidden=false;
      panel.focus({preventScroll:true});
    }catch{
      if(token===serial&&ui.open)message('暂时读不到长期记录。可以重试，不代表她没有这些经历。');
    }finally{
      if(token===serial)inbox.disabled=review.disabled=reload.disabled=false;
    }
  }
  review.onclick=()=>summarize(30);
  let stopSight;
  const sight=find('[data-ti=sight]');
  sight.onclick=()=>{
    ++serial;clear();
    sight.disabled=true;
    panel.hidden=false;
    panel.setAttribute('aria-label','四宫格视野');
    message('');
    stopSight=showSight(panel);
    panel.scrollTop=0;
  };
  function clear(){
    stopSight?.();stopSight=null;sight.disabled=false;
    panel.setAttribute('aria-label','长期回顾');
    inbox.disabled=false;
    panel.hidden=true;panel.replaceChildren();
    review.disabled=reload.disabled=false;
    list.replaceChildren();
    body.replaceChildren();
    grid.hidden=true;
  }
  function message(s){
    note.textContent=s;
    note.hidden=!s;
  }
  function show(rows){
    for(const r of rows){
      const item=text('button','');
      item.type='button';
      item.dataset.outcome=r.status;
      item.setAttribute('aria-pressed','false');
      const top=text('small','');
      top.append(text('span',when(r.start)),text('span',status[r.status],'ti-state'));
      const caption=r.plan||r.trigger==='call'||r.trigger==='visit'?action(r):phases[r.step];
      item.append(top,text('b',join(caption,!['call','visit','ambient'].includes(r.trigger)&&r.sense?.contact&&'有附近线索')));
      item.onclick=()=>{
        for(const entry of list.children)entry.setAttribute('aria-pressed',String(entry===item));
        detail(body,r);
      };
      list.append(item);
    }
    grid.hidden=false;
    list.scrollTop=list.scrollLeft=0;
    list.firstElementChild.click();
  }
  async function load(next){
    const token=++serial;
    clear();
    inbox.disabled=reload.disabled=review.disabled=true;
    message('正在读取生活记录…');
    try{
      const data=await readPage(next.at(-1));
      if(token!==serial||!ui.open)return;
      if(!data.rows.length){
        message(next.length>1?'这一页已超出保留范围，请刷新查看最新记录。':
          '最近 30 天暂无记录。轨迹从启用后的下一轮开始，不会补写过去的决定。');
        return;
      }
      cursors=next;
      tail=data.rows.at(-1).id;
      newer.disabled=next.length===1;
      older.disabled=!data.more;
      count.textContent='第 '+next.length+' 页';
      message('');
      show(data.rows);
    }catch{
      if(token!==serial||!ui.open)return;
      clear();
      message('暂时读不到生活记录。请检查连接后刷新，这不代表她没有活动。');
    }finally{
      if(token===serial)inbox.disabled=review.disabled=reload.disabled=false;
    }
  }
  older.onclick=()=>load([...cursors,tail]);
  newer.onclick=()=>load(cursors.slice(0,-1));
  reload.onclick=()=>load([0]);
  find('[data-ti=actions]').onclick=()=>{
    ++serial;clear();older.disabled=newer.disabled=true;
    message("当前页面最近 48 轮 · 选中不等于开始，接触由动画状态确认，非几何碰撞检测。再点现场动作刷新。");
    const rows=traces();
    if(!rows.length)return message("此页尚无动作回执。点击生活记录查看后台决策。");
    grid.hidden=false;count.textContent=rows.length+" 轮";
    for(const r of rows){
      const item=text("button","");
      item.type="button";
      item.append(text("small",when(Math.floor(r.at/1000))+" · "+r.source),text("b",r.action||"未选动作"));
      item.onclick=()=>{
        body.replaceChildren(text("h3",r.action||"本轮没有动作指令"),
          ...(r.objectId?[text("small","动作对象 · "+r.objectId)]:[]),
          text("p",r.events.join(" → ")||"尚未收到选择"),
          text("h3","当时可选 · "+r.options.length),text("p",r.options.join("、")||"无"),
          text("h3","暂不可用"),text("p",r.locked.join("；")||"无"));
        body.scrollTop=0;
      };
      list.append(item);
      if(r===rows[0])item.onclick();
    }
  };
  find('[data-ti=close]').onclick=()=>ui.close();
  ui.addEventListener('keydown',e=>e.stopPropagation());
  ui.addEventListener('close',()=>{
    if(ui.open)return;
    ++serial;
    clear();
    message('');
    cursors=[];
    tail=0;
  });
  button.onclick=()=>{
    ui.showModal();
    find('[data-ti=close]').focus({preventScroll:true});
    load([0]);
  };
}
