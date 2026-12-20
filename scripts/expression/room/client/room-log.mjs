import { residentLabel } from "../scene/label.mjs";
// A bounded view of public room facts. Neither a planner nor a second room store.
import {placeLabel} from '../scene/resident-state.mjs';
import {editions} from '../scene/editions.mjs';
import {household,homeTitle} from "../scene/household-state.mjs";
export const zones={shelf:'书架',table:'茶几',night:'床头柜',sofa:'沙发',tray:'取书托',bin:'收纳盒',held:`${residentLabel}手里`,player:'你手里'};
const modes={ready:'已连接',deciding:'正在做决定',blocked:'自主决定已暂停',deferred:'等待重试',
  off:'页面已暂停',connecting:'正在连接',stale:'快照已过期',offline:'连接中断'};
export const issues={setup:'配置未就绪',stream:'响应流异常',format:'回复格式未通过',auth:'授权未通过',
  quota:'额度不可用',rate:'请求受限',upstream:'上游异常',request:'请求未通过',timeout:'决策超时',
  connection:'连接失败',usage:'用量未确认',action:'动作未完成',transport:'传输异常'};
export const activities={resting:'休息',reading:'读书',browsing:'浏览'};
const seat={desk:'书桌',sofa:'沙发',bed:'床边'};
const reject={full:'没有空位',busy:'正在处理其他操作',covered:'上面有东西',invalid:'不能移动',
  surface:'位置不可用',stale:'版本已变',moved:'书位已变',held:'书在手中',waiting:'书位未同步',local:'本机与正式书位不同'};
export const title=id=>editions[id]?'《'+editions[id].title+'》':'实体书';
export const stamp=sec=>Number.isFinite(sec)&&sec>0?new Date((sec+8*3600)*1000).toISOString().slice(11,19):'—';
const location=(bins,id)=>['sofa','night','tray','table','bin'].find(k=>bins?.[k]?.includes(id))??'shelf';
const place=(h,id)=>h.hand===id?'held':location(h.bins,id);
const viewAt=(at,zone)=>zone==='held'||(zone==='sofa'?at==='sofaWindow'||at==='sofaInner':
  zone==='tray'?at==='shelf':zone===at);
const of=f=>f?.status==='ready'?f:f?.room??f?.reference;
const pose=f=>{
  const h=f?.habitat;
  if(!h)return '暂无确认站位';
  if(homeTitle(f.home))return homeTitle(f.home);
  const item=h.hand===null?'':' '+title(h.hand)+(f.activity==='reading'?' p.'+h.page:'');
  return placeLabel[h.at]+' · '+activities[f.activity]+item;
};
function duration(seconds){
  const n=Math.max(0,Math.ceil(seconds));
  return (n>=3600?Math.floor(n/3600)+'时':'')+(n>=60?Math.floor(n/60)%60+'分':'')+n%60+'秒';
}
export function createTrace(clock=Date.now){
  const rows=[];
  let wasDeciding=false,frame=null,observed=0,prior,mode,lastLocal,lastSeat,ack=-1,applied=-1,version=0;
  const add=(type,who,text,at=clock()/1000)=>{
    rows.unshift({type,who,text,at:stamp(at)});
    if(rows.length>40)rows.pop();
    version++;
  };
  function receive(f){
    const now=clock(), t=f?.timing;
    if(t&&frame?.timing&&t.seq<frame.timing.seq)return;
    observed=now;
    frame=f;
    if(['ready','deciding','deferred','blocked'].includes(f.status))wasDeciding=f.status==='deciding';
    const shown=of(f), h=shown?.habitat, time=t?.at??now/1000;
    const fault=issues[t?.fault];
    const key=f.status+':'+(fault||'')+':'+!!f.room;
    if(key!==mode){
      if(f.status==='ready'){
        add('ready','正式',(prior?'重新收到状态 · ':'首次同步 · ')+pose(shown),time);
      }else{
        const note=(fault?fault+' · ':'')+(modes[f.status]||'暂不可用');
        const retry=f.status==='deferred'&&t?' '+stamp(t.next):'';
        add('status',f.room?'自主决定':'连接',note+retry,f.status==='deciding'?time:now/1000);
      }
      mode=key;
    }
    if(!h)return;
    if(prior){
      if(h.revision!==prior.revision){
        const gap=h.revision-prior.revision;
        add('revision','正式',(shown.home?'状态 #':'决定 #')+h.revision+' · '+pose(shown)+(gap>1?'（中间 '+(gap-1)+' 轮未观测）':''),time);
      }else if(h.page!==prior.page&&h.page)
        add('page','正式',title(h.hand)+' · 第 '+h.page+' 页',time);
      if(h.layout!==prior.layout)
        add('layout','书位','收到布局 #'+h.layout+(h.layout===ack?' · 与回执一致':''),time);
    }
    prior=h;
  }
  function watch(s){
    if(!s?.house)return;
    const local=s.house.local;
    if(local!==lastLocal&&(local||lastLocal!=null))
      add('stage','本机',local?'进入双人演练 · 不写入正式经历':'结束演练 · 回到实况');
    lastLocal=local;
    const at=seat[s.places?.roles?.[0]?.seat]||'';
    if(at!==lastSeat&&lastSeat!=null)add('seat','本机',at?'你坐到'+at:'你已起身');
    lastSeat=at;
    if(ack>applied && s.house.layout>=ack){
      applied=ack;
      add('applied','本机','已应用共享书位 #'+s.house.layout);
    }
  }
  function move(type,id,source,dest,detail){
    const route=title(id)+' '+(zones[source]||'原处')+' → '+(zones[dest]||'目标');
    if(type==='ack'){ack=detail;add(type,'书位','服务回执 · 布局 #'+detail);}
    else if(type==='sent')add(type,'书位','已提交 · '+route);
    else if(type==='blocked')add(type,'本机','未提交 · '+(reject[detail]||'暂不可移动'));
    else if(type==='rejected')add(type,'书位','服务拒绝 · '+(reject[detail]||'位置不可用'));
    else add('unknown','书位','回执未确认 · 没有重试');
  }
  function book(s,id){
    const view=of(frame), h=view?.habitat;
    if(!h||!Number.isInteger(id)||!editions[id])return null;
    const l=s?.library;
    const zone=place(h,id), local=l?.loans?.[0]===id?'player':l?.loans?.[1]===id?'held':location(l?.bins,id);
    return [zones[zone],l?zones[local]:'未知',viewAt(h.at,zone)?'在可见范围':'不在可见范围'];
  }
  function facts(s){
    const f=frame, ref=of(f), h=ref?.habitat, t=f?.timing;
    const status=f?.status||'connecting';
    const age=Number.isFinite(f?.age)?Math.floor(f.age+Math.max(0,clock()-observed)/1000):null;
    const fault=issues[t?.fault];
    const missed=status==='stale'||status==='offline'||status==='off';
    const row={state:modes[status]||'状态未知',code:status,stamp:age==null?'':age+' 秒前',
      formal:(status==='ready'||f?.room?'':'上次状态 · ')+pose(ref),schedule:'',health:'',
      stage:s?.house?.local?'本机演练 · 不写回':'跟随正式站位',sync:'等待同步',seq:t?.seq,
      detail:status==='ready'?'':missed?'不使用过期数据，等待重新连接。':'当前不提交共享移书。'};
    if(t){
      const remaining=t.next-t.at-(age??0);
      const where=stamp(t.next)+(t.next>=t.at && Math.floor((t.next+28800)/86400)>Math.floor((t.at+28800)/86400)?' 次日':'');
      row.since=stamp(t.since);
      row.stamp=stamp(t.at)+' · '+row.stamp;
      if(status==='deciding')row.schedule='本轮正在进行，等结果';
      else if(status==='blocked')row.schedule='暂停中，没有确定的重试时间';
      else row.schedule=(status==='deferred'?'计划重试 ':'预计唤醒 ')+where+
        (remaining>0?' · 约 '+duration(remaining)+'后':' · 等待新状态')+(t.untilEnd?'（页末可能提前）':'');
      if(fault)row.health=fault+' · '+t.fault;
    }
    const dwelling=(status==="ready"||f?.room)&&household(ref.home);
    if(t&&dwelling){
      const [food,tea,hung,ac]=dwelling.state;
      const active=dwelling.active;
      if(active){
        const left=active[2]-t.at-(age??0);
        row.formal+=" · "+(left>0?"预计还需 "+duration(left):"等待结果确认");
      }
      const plants=dwelling.plants.map(([wet],i)=>["客厅","阳台","书桌","书架"][i]+" "+wet+"%").join(" / ");
      row.detail=[["厨房已收拾","饭已备好","餐具待洗"][food],tea?"茶已泡好":"没有备茶",
        hung?"衣物在晾":"晾衣架空着",ac?"空调开":"空调关","盆土湿度："+plants].join(" · ");
      if(s?.house?.local)row.detail="后台实况 · "+row.detail;
    }
    if(!h){
      if(!s?.house?.local)row.stage='本机画面 · 待确认';
      if(status==='stale' && wasDeciding)
        row.detail='曾收到「正在做决定」，结果尚未确认。';
      return row;
    }
    row.remote=(ref.home?'状态 #':'决定 #')+h.revision+' · 布局 #'+h.layout;
    const state=s?.house;
    if(state?.layout===h.layout&&state?.revision===h.revision){
      row.sync=ack>h.layout?'已确认，等新布局':(ref.home?'状态 #':'决定 #')+h.revision+' · 手动移书 #'+h.layout;
    }else if(s?.reading||s?.wantBook||s?.library?.job||s?.activities?.flow||s?.library?.loans?.[0]!=null||
       (s?.library?.loans?.[1]!=null&&s.library.loans[1]!==state?.held)){
      row.sync='暂缓 · 有书正拿在手里或取放中';
    }else if(s?.places?.active>=0||s?.pat||s?.hug||s?.daily||s?.nearPair||s?.placeQueue?.length){
      row.sync='暂缓 · 等本机动作结束';
    }else row.sync='暂缓 · 正在核对站位或书位';
    if(status!=='ready'&&!state?.local)row.stage=f.room?'跟随实况 · 暂停共享写入':'上次站位 · 只读';
    if(f.room && state?.layout===h.layout && state?.revision===h.revision &&
       state?.dwelling?.rev===f.room.home.rev && !state.local && !s.rehearsal)
      row.sync='房间已同步 · '+row.sync;
    if(!state?.local && (state?.revision!==h.revision))row.stage='本机站位待同步';
    return row;
  }
  function report(s,id){
    const r=facts(s), detail=book(s,id);
    return ['HD0 · 观察记录（北京时间）',r.state+' '+r.stamp,r.health,r.formal,r.schedule,r.stage,
      r.remote,r.sync,detail&&title(id)+' · 正式 / 本机 / 按站位估计：'+detail.join(' / '),
      '仅本页观测，不含对话或模型推理。',...rows.map(e=>[e.at,e.who,e.text].join(' '))].filter(Boolean).join('\n');
  }
  return {receive,watch,move,book,facts,report,events:()=>rows.slice(),clear(){rows.length=0;version++;},get version(){return version;}};
}
