import {hd0House,hd0Labels,hd0SkillObject} from "../../../../packages/ema/src/worlds/hd0-actions.ts";

// Shared across the hot-swappable behaviour and the inspector bundles.
// No free-form text, positions, message identifiers, books or actor history.
const key=Symbol.for("ema.hd0.receipts.v2");
const recent=globalThis[key]??=[];
const stages={preparing:"先结束当前活动，等待实况",acting:"前置步骤已确认，尝试目标",unconfirmed:"结果未确认",stay:"继续手上的事",glance:"选择看一眼",listen:"选择边做边听",registered:"生活服务已确认 · 结果见轨迹",sending:"请求已发出，等待确认",offered:"提供选项",selected:"选中",started:"已启动",contact:"已接触",
  completed:"已完成",cancelled:"已中断",rejected:"未执行",failed:"未完成",skipped:"没选动作",pending:"等你确认"};
const reason={withdrawn:"主动撤回",superseded:"原对话动作已中断",seat_changed:"站位改变",contact_changed:"双方的活动或接触条件改变",busy:"忙碌",permission:"未授权",offline:"未同步",changed:"现场改变",expired:"过期",not_needed:"无须重复",
  interrupted:"已停止",failed:"未能开始",unknown:"不在菜单中",declined:"未同意",unconfirmed:"没有完成证据",
  requires_partner:"需要配合",location:"位置不合适",paused:"已暂停",unsupported:"当前执行端不支持",requires_owner:"仅本人操作"};
export function trackTurn(menu,source="studio",authoritative=false){
  const row={at:Date.now(),source:source==="resident"?"生活":"对话",options:menu.available.map(id=>hd0Labels[id]),
    locked:Object.entries(menu.blocked).filter(([,why])=>why!=="unsupported")
      .map(([id,why])=>hd0Labels[id]+" · "+reason[why]),events:[]};
  recent.unshift(row);
  recent.length=Math.min(recent.length,48);
  let sent=false;
  const trace=r=>{
    if(r.id&&Object.hasOwn(hd0Labels,r.id)){
      row.action=hd0Labels[r.id];
      const ref=hd0SkillObject(r.id);
      if(ref)row.objectId=ref.id;
    }
    if(authoritative){
      if(r.stage==="started"&&(hd0House.some(x=>x.id===r.id)||r.id==="break_activity"))r={...r,stage:"sending"};
    }
    if(r.stage==="rejected"&&reason[r.reason])trace.blocked=reason[r.reason];
    if(stages[r.stage])row.events.push(stages[r.stage]+(reason[r.reason]?"（"+reason[r.reason]+"）":""));
    // Observe the existing action instance. No second animation or intent parsing.
    if(!sent&&trace.onEnd&&["completed","failed","cancelled","rejected","unconfirmed"].includes(r.stage)){
      sent=true;
      try{trace.onEnd(r.stage,r.detail);}catch{/* optional receipt only */}
      trace.onEnd=null;
    }
  };
  trace.routes=ids=>{
    for(const id of ids)row.options.push(hd0Labels[id]+"（需先结束当前活动）");
  };
  return trace;
}
export function traces(){
  return recent.filter(r=>r.at>Date.now()-86400000*30);
}
