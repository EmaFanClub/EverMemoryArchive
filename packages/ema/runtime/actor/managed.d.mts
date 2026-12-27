import type {ActorBinding, ActorEvent, WorldObjectRef} from "@prism-shadow/EverMemoryArchive";

export type ContactTarget = {world:string; channel:string; outgoing:boolean};
export type ActionReceipt = {stage:string;id?:string;reason?:string};
export type WorldObservation = {
  valid?():boolean; submitted?():void;
  /** Selected changes for private recall on submission, not another prompt. */
  association?:string;
  recipient?:{
    current():ContactTarget | undefined;
    targets:{label:string;post(text:string):ActionReceipt}[];
  };
  current?():{offers:WorldObjectRef[];receipt?:ActionReceipt}|undefined;
  act(id:string):Promise<ActionReceipt>;
  event:ActorEvent; offers:WorldObjectRef[]; contact?:string; facts?:unknown;
};
export type ActorPort = {
  readonly directory:string;
  readonly source:string;
  readonly key:string;
  input(ref:string, stage:string):void;
  notice(world:string, valid:()=>boolean):()=>void;
  world(request:object):Promise<{ok?:unknown;reason?:unknown;device?:unknown;delay?:unknown;frame?:unknown;stage?:unknown;id?:unknown}>;
  refresh():void;
  room(packet:object):Promise<unknown>;
  watch(listener:(frame:object|null)=>void):()=>void;
};

export function startActor(home:string, binding:ActorBinding, observe:(view:WorldObservation)=>Promise<{
    speech?:string; note?:string;
  }>, active:()=>boolean, report:(status:{activity:string;nextAt:number;attention:string;reason?:string})=>void,
  fail:(reason:string)=>void, openScene:Function, channel?:unknown, idleUntil?:(now:number)=>number
):Promise<ActorPort & {close():Promise<void>}>;
