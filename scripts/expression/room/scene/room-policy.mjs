import {readHD0Scene,hd0SkillObject} from "../../../../packages/ema/src/worlds/hd0-actions.ts";
const planChoices = ["stand","sofa","desk","bed","hug","pat","kiss","sleep_with"];
const planStates = ["preparing","acting","completed","failed","cancelled","rejected","unconfirmed"];
export function cleanView(input){
  if(!input||typeof input!=="object"||Array.isArray(input))return;
  const {pending,requested,goals,feedback,...base}=input;
  const raw=readHD0Scene(base);
  if(!raw)return;
  const live={...raw};
  // Future goals are NOT available skills. Validate against a free actor
  // without granting the current actor any new executable operation.
  if(goals!==undefined){
    if(!live.doing||live.phase!=="solo"||!live.actions.includes("break_activity")||
       !Array.isArray(goals)||!goals.length||goals.length>planChoices.length||
       new Set(goals).size!==goals.length||!goals.every(g=>planChoices.includes(g)))return;
    const {doing,awareness,...free}=live;
    if(!readHD0Scene({...free,actions:goals}))return;
    live.goals=[...goals];
  }
  if(feedback!==undefined){
    if(!feedback||typeof feedback!=="object"||Array.isArray(feedback)||Object.keys(feedback).length!==3)return;
    const {goal,status,step}=feedback;
    if(!planChoices.includes(goal)||!planStates.includes(status)||(step!==goal&&step!=="break_activity"))return;
    live.feedback={goal,status,step};
  }
  if(pending!==undefined){
    if(typeof pending!=="string"||live.phase!=="solo"||live.doing||
       !["tea","read_with","listen_with","pillow","tv","web_with","game_with","meal_with","sleep_with"].includes(pending)||
       !readHD0Scene({...raw,actions:[pending]}))return;
    if(requested!==undefined)return;
    return {...live,pending};
  }
  if(requested!==undefined){
    if(requested!==true||![...live.actions,...(live.goals??[])].some(k=>["pat","kiss","hug"].includes(k)))return;
    return {...live,requested:true};
  }
  return live;
}
export function cleanMotion(view,m,delivery){
  if(!cleanView(view))return;
  if(m?.skill!==undefined&&!view.actions.includes(m.skill)&&!view.goals?.includes(m.skill))return;
  if(m?.pair||m?.gesture)return;
  const safe={};
  if(m?.cancelGoal!==undefined){
    if(m.cancelGoal!==true||!["preparing","acting"].includes(view.feedback?.status)||
      Object.keys(m).some(k=>!["cancelGoal","delivery"].includes(k)))return;
    safe.cancelGoal=true;
  }
  if(m?.answer!==undefined){
    if(!view.pending||!["accept","decline"].includes(m.answer)||m.skill||m.target||m.reply)return;
    safe.answer=m.answer;
  }
  const conditional=view.requested&&["pat","kiss","hug"].includes(m?.skill);
  if(m?.skill==="sleep_with"&&(m.reply!==undefined||view.goals?.includes(m.skill))){
    if(m.reply!=="request"||view.pending)return;
    safe.reply=m.reply;
  }else if(conditional){
    if(m.reply!=="request")return;
    safe.reply=m.reply;
  }else if(m?.reply!==undefined)return;
  if(m?.focus!==undefined){
    if(!view.awareness||view.phase==="interrupted"||(view.doing==="sleep"&&!m.skill)||
       !["listen","glance","stay"].includes(m.focus))return;
    if(view.doing!=="sleep")safe.focus=m.focus;
  }
  if(m?.target!==undefined){
    if(!m.skill||hd0SkillObject(m.skill)?.id!==m.target)return;
    safe.target=m.target;
  }
  if(m?.skill)safe.skill=m.skill;
  if(typeof delivery==="string"&&/^(?:joy|care|sadness|surprise|anger)\.(soft|clear)$/.test(delivery))
    safe.delivery=delivery;
  if(Object.keys(safe).length)return safe;
}
