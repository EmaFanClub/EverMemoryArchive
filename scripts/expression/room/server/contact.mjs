import { residentNode } from "./identity.mjs";
import {hd0PresenceMenu,isHD0Sky,isHD0Witness,readHD0Contact,roomPresence} from "../../../../packages/ema/src/worlds/hd0-actions.ts";
import {hd0Remark} from "../../../../packages/ema/src/worlds/hd0-view.ts";
import {frames,ROOM_BYTES,ROOM_PENDING,ROOM_REPLY_BYTES} from "../../../../packages/ema/src/worlds/room-wire.ts";
import {spawn} from 'node:child_process';
import {residentCommand} from './resident.mjs';

const fail=reason=>({ok:false,reason});
const integer=n=>Number.isSafeInteger(n)&&n>=0;
const presence=op=>op==='visit'||op==='near'||op==='call';
export function signalPacket(client,x){
  return readHD0Contact(x,{client})??null;
}
function sharedObservation(packet) {
  if(packet.op!=="near")return;
  const here=roomPresence(packet);
  if(here.at==="near" && here.sharing)return here;
}
export function receipt(v,p){
  if(v?.ok!==true)return fail(['cooldown','budget','expired','busy','invalid','stale'].includes(v?.reason)?v.reason:'unconfirmed');
  if(p.op==="house"||p.op==="serve")return v.serial===p.serial+1?{ok:true,serial:v.serial}:fail("unconfirmed");
  const ack=isHD0Witness(v.witness)&&sharedObservation(p)?
    {ok:true,witness:v.witness}:{ok:true};
  if(v.focus===undefined)return ['visit','call'].includes(p.op)?fail('unconfirmed'):ack;
  const {id,revision,remaining,focus,cue,remark,touch,skill,actionRemaining}=v;
  const turn=focus==="glance"||focus==="listen";
  if(!integer(id)||!id||revision!==p.revision||cue!==p.cue||(!turn&&focus!=="stay")||
     !integer(remaining)||remaining>9000||
     actionRemaining!==undefined&&(!integer(actionRemaining)||actionRemaining>9000))return fail("unconfirmed");
  const reply={...ack,id,revision,remaining,focus,cue};
  if(hd0Remark(remark))reply.remark=remark;
  // Only older combined gestures borrow the lifetime of a head turn.
  if(actionRemaining===undefined&&!turn)return reply;
  const grant=hd0PresenceMenu(p);
  if(grant.touches.includes(touch))reply.touch=touch;
  else if(grant.local.includes(skill))reply.skill=skill;
  else return reply;
  if(actionRemaining!==undefined)reply.actionRemaining=actionRemaining;
  return reply;
}

// One lazy stream: the owner admits requests in order, but a departure
// need not wait for the reply to a call or a physical write.
function pairedLine(host,launch){
  const args=residentCommand(host).slice(0,-1);
  args.push(residentNode()+"owner.mjs --attention");
  const pending=new Map();
  let proc=null,id=0,idle=null;
  function reset(){
    clearTimeout(idle);
    const old=proc;proc=null;id=0;
    if(old&&!old.killed)old.kill();
    for(const {timer,end} of pending.values()){
      clearTimeout(timer);
      end(fail('unconfirmed'));
    }
    pending.clear();
  }
  function connect(){
    const child=launch('ssh',args,{stdio:['pipe','pipe','ignore'],shell:false,windowsHide:true});
    proc=child;
    const died=()=>{if(proc===child)reset();};
    child.once('error',died);child.once('close',died);
    child.stdin.on('error',died);
    frames(child.stdout,ROOM_REPLY_BYTES,text=>{
      if(proc!==child)return;
      const row=JSON.parse(text);
      if(!Array.isArray(row)||row.length!==2||!pending.has(row[0])||
         !row[1]||typeof row[1]!=='object'||Array.isArray(row[1]))throw Error('bad reply');
      const [key,value]=row,{packet,timer,end}=pending.get(key);
      end(receipt(value,packet));
      clearTimeout(timer);
      pending.delete(key);
      if(!pending.size){idle=setTimeout(reset,35000);idle.unref();}
    }).then(died,died);
  }
  return {
    send(packet){
      // Leave the last slot free for withdrawal; never queue or retry.
      if(pending.size>=ROOM_PENDING-(packet.op==='gone'?0:1))return fail('busy');
      const text=JSON.stringify(packet);
      if(Buffer.byteLength(text)>ROOM_BYTES)return fail('invalid');
      clearTimeout(idle);
      return new Promise(end=>{
        pending.set(++id,{end,packet,timer:setTimeout(reset,['visit','call'].includes(packet.op)?68000:15500)});
        try{
          if(!proc)connect();
          proc.stdin.write(text+'\n');
        }catch{reset();}
      });
    },
    close:reset
  };
}

export function contactBridge(host,{launch=spawn,exchange}={}){
  const line=exchange?null:pairedLine(host,launch);
  let closed=false,skyReads=null;
  async function transmit(packet){
    if(!packet)return fail('invalid');
    if(closed)return fail('unconfirmed');
    if(line)return line.send(packet);
    try{
      const value=await exchange(packet);
      return closed?fail('unconfirmed'):receipt(value,packet);
    }catch{return fail('unconfirmed');}
  }
  return {
    async send(client,x,sky,live){
      const packet=signalPacket(client,x);
      if(!packet)return fail("invalid");
      // Weather may be omitted, not a change of permission or position.
      // Flush the preceding declaration first. Leaving cancels an unsent
      // observation outright; it must never be sent after a departure.
      if(presence(packet.op)||packet.op==="gone")skyReads?.get(client)?.(packet.op==="gone");
      if(!closed&&typeof sky==="function"&&x.allowSky===true&&sharedObservation(packet)?.available){
        const {promise,resolve}=Promise.withResolvers();
        function finish(cancel,value){
          if(skyReads?.get(client)!==finish)return;
          skyReads.delete(client);
          if(!skyReads.size)skyReads=null;
          // The original viewer must still be live. A later report on
          // that same subscription does not invalidate this transition.
          if(cancel||live&&!live())return resolve(fail("stale"));
          if(isHD0Sky(value))packet.sky=value;
          resolve(transmit(packet));
        }
        (skyReads??=new Map()).set(client,finish);
        async function read(){
          let value;
          try{value=await sky();}catch{/* No observation. */}
          finish(false,value);
        }
        void read();
        return promise;
      }
      return transmit(packet);
    },
    // Only the local broker can produce this packet, never signalPacket().
    outcome({op,ticket,action,status,at,detail}){
      if(op!=="outcome"||typeof ticket!=="string"||!/^[a-f0-9]{64}$/.test(ticket))return transmit(null);
      return transmit({op:"outcome",ticket,action,status,at,...(detail===undefined?{}:{detail})});
    },
    close(){
      closed=true;
      skyReads?.forEach(finish=>finish(true));
      line?.close();
    }
  };
}
