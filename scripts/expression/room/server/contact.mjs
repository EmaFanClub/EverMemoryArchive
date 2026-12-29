import { residentNode } from "./identity.mjs";
import {houseIds,sharedIds} from "../scene/household-state.mjs";
import {hd0Local,hd0ContactFields,hd0PresenceCue} from "../../../../packages/ema/src/worlds/hd0-actions.ts";
import { permits } from "../scene/affection-policy.mjs";
import {spawn} from 'node:child_process';
import {visualPacket} from "../../../../packages/ema/src/cognition/vision.ts";
import {roomEntities,details} from "../../../../packages/ema/src/worlds/hd0-vision.ts";
import {residentCommand} from './resident.mjs';

const fail=reason=>({ok:false,reason});
const integer=n=>Number.isSafeInteger(n)&&n>=0;
const presence=op=>op==='visit'||op==='near'||op==='call';
export function signalPacket(client,x,sky){
  if(typeof client!=='string'||!/^[a-f0-9-]{36}$/.test(client)||!integer(x?.revision))return null;
  const {op,revision}=x;
  if(op==='visit')return x.confirm===true && x.cue==='arrival' &&
    Object.keys(x).every(k=>['op','client','revision','cue','confirm'].includes(k)) ?
    {op,client,revision,cue:'arrival'}:null;
  if(op==='serve')return integer(x.serial)&&sharedIds.includes(x.skill)&&
    (!("bite" in x)||(x.skill==="meal"&&integer(x.bite)&&x.bite>=1&&x.bite<=4))&&
    Object.keys(x).every(k=>['op','client','revision','serial','skill','bite'].includes(k))?
    {op,client,revision,skill:x.skill,serial:x.serial,...("bite" in x?{bite:x.bite}:{})}:null;
  if(op==='house')return !("bite" in x)&&integer(x.serial)&&[...houseIds,"break_activity"].includes(x.skill)?
    {op,client,revision,skill:x.skill,serial:x.serial}:null;
  if(op==='seated')return ['sofaWindow','sofaInner'].includes(x.seat) && ['read','listen','sit','tea'].includes(x.kind)?
    {op,client,revision,seat:x.seat,kind:x.kind}:null;
  if(op==='gone')return {op,client,revision,...(x.depart===true?{depart:true}:{})};
  if(op==='shown'||op==='spoken')return integer(x.id)&&x.id>0?{op,client,revision,id:x.id}:null;
  if(!hd0PresenceCue(op,x.cue) || op==='call' && x.confirm!==true)return null;
  const fields=hd0ContactFields(x,sky);
  return fields?{op,client,revision,cue:x.cue,...fields}:null;
}
export function receipt(v,p){
  if(v?.ok!==true)return fail(['cooldown','budget','expired','busy','invalid','stale'].includes(v?.reason)?v.reason:'unconfirmed');
  if(p.op==="house"||p.op==="serve")return v.serial===p.serial+1?{ok:true,serial:v.serial}:fail("unconfirmed");
  if(v.focus===undefined)return ['visit','call'].includes(p.op)?fail('unconfirmed'):{ok:true};
  const {id,revision,remaining,focus,cue}=v;
  if(!integer(id)||!id||!integer(remaining)||remaining>9000||revision!==p.revision||
    !['glance','stay','listen'].includes(focus)||cue!==p.cue)return fail('unconfirmed');
  const line=v.remark;
  const ok=typeof line==='string'&&line.trim()&&Array.from(line).length<=108&&
    !/[\p{C}<>{}\[\]/*@]|https?:|www\.|\d{6}/iu.test(line);
  const gesture=focus!=="stay"&&cue!=="voice";
  const touch=gesture&&p.op!=='visit'&&permits(p.touch,v.touch)?v.touch:null;
  const skill=gesture&&p.localV2&&!touch&&
    hd0Local.some((d,i)=>d.id===v.skill&&(p.localV2&(1<<i)))?v.skill:null;
  const ttl=v.actionRemaining;
  if(ttl!==undefined&&(!integer(ttl)||ttl>9000))return fail("unconfirmed");
  return {ok:true,id,revision,remaining,focus,cue,...((touch||skill)&&ttl!==undefined?{actionRemaining:ttl}:{}),...(skill?{skill}:{}),...(ok?{remark:line}:{}),...(touch?{touch}:{})};
}

// A single non-replaying line channel, opened on the first intentional interaction.
// No per-frame SSH processes. No retries, and nothing is sent over the read feed.
export function contactBridge(host,{launch=spawn,exchange}={}){
  const args=exchange?[]:residentCommand(host).slice(0,-1);
  if (!exchange) args.push(residentNode()+"owner.mjs --attention");
  let proc=null,pending=null,idle=null,closed=false,grant=null;
  // Both transports project the same receipt before it reaches the page.
  function receive(p,raw){
    if(closed)return fail('unconfirmed');
    const answer=receipt(raw,p);
    if(!answer.ok||!presence(p.op))return answer;
    const v=raw.eyes;
    if(grant?.client===p.client && grant.id!==v?.id)grant=null;
    if(!v||!/^[a-f0-9]{24}$/.test(v.id)||!['chosen','queued','spent','used','expired','skipped'].includes(v.phase)||
       !['observe','lookAt','inspect','lookAround'].includes(v.action))return answer;
    const {id,action,phase,target,previous}=v;
    if(target!=null&&!['visitor','desk','sofa','bed','shelf','table','window','left','right'].includes(target))return answer;
    if(v.focus!=null&&!details.includes(v.focus))return answer;
    const proof=r=>r.phase==='used'&&typeof r.proof==='string'&&/^[a-f0-9]{64}$/.test(r.proof)?
      {proof:r.proof,...(r.keepPhoto===true?{keepPhoto:true}:{})}:{};
    answer.eyes={id,action,phase,target,...(v.focus?{focus:v.focus}:{}),...proof(v)};
    if(/^[a-f0-9]{24}$/.test(previous?.id)&&['used','spent','skipped'].includes(previous.phase))
      answer.eyes.previous={id:previous.id,phase:previous.phase,...proof(previous)};
    if(phase==='chosen'&&grant?.id!==id)grant={client:p.client,id,focus:v.focus,until:Date.now()+20000};
    return answer;
  }
  function reset(){
    clearTimeout(idle);
    const old=proc;proc=null;
    if(old&&!old.killed)old.kill();
    if(pending){clearTimeout(pending.timer);pending.end(fail('unconfirmed'));pending=null;}
  }
  function connect(){
    const child=launch('ssh',args,{stdio:['pipe','pipe','ignore'],shell:false,windowsHide:true});
    proc=child;
    const died=()=>{if(proc===child)reset();};
    child.once('error',died);child.once('close',died);
    child.stdin.on('error',died);
    child.stdout.on('error',died).setEncoding('utf8');
    let raw='';
    child.stdout.on('data',chunk=>{
      if(proc!==child)return;
      raw+=chunk;
      if(!pending||raw.length>2048)return died();
      if(!raw.includes('\n'))return;
      try{
        const answer=receive(pending.packet,JSON.parse(raw));
        raw='';
        clearTimeout(pending.timer);pending.end(answer);pending=null;
        idle=setTimeout(reset,35000);idle.unref();
      }catch{died();}
    });
  }
  function transmit(packet){
      if(!packet)return Promise.resolve(fail('invalid'));
      if(closed||pending)return Promise.resolve(fail('busy'));
      if(exchange)return exchange(packet).then(v=>receive(packet,v)).catch(()=>fail("unconfirmed"));
      if(!proc&&packet.op==='gone'&&!packet.depart)return Promise.resolve({ok:true});
      return new Promise(end=>{
        clearTimeout(idle);
        pending={end,packet,timer:setTimeout(reset,['visit','call'].includes(packet.op)?68000:15500)};
        try{
          if(!proc)connect();
          proc.stdin.write(JSON.stringify(packet)+'\n');
        }catch{reset();}
      });
  }
  return {
    send(client,x,sky){
      if(x?.op==='gone'&&grant?.client===client)grant=null;
      if(x?.lens==='quad-v1'&&presence(x.op)){
        const {lens,...data}=x;
        const packet=signalPacket(client,data,sky);
        return transmit(packet?{...packet,lens}:null);
      }
      return transmit(signalPacket(client,x,sky));
    },
    see(client,{id,image,marks}){
      if(!grant||grant.client!==client||grant.id!==id||grant.spent||Date.now()>grant.until)
        return Promise.resolve(fail('invalid'));
      const input=visualPacket({image,marks,focus:grant.focus},roomEntities);
      if(!input)return Promise.resolve(fail('invalid'));
      grant.spent=true;
      return transmit({op:'eye',client,id,image,marks:input.marks});
    },
    // Only the local broker can produce this packet, never signalPacket().
    outcome({op,ticket,action,status,at,detail}){
      if(op!=="outcome"||typeof ticket!=="string"||!/^[a-f0-9]{64}$/.test(ticket))return transmit(null);
      return transmit({op:"outcome",ticket,action,status,at,...(detail===undefined?{}:{detail})});
    },
    close(){closed=true;reset();}
  };
}
