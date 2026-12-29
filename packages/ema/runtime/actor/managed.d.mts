import type {ActorBinding, ActorEvent, ActorFrame, WorldObjectRef} from "@prism-shadow/EverMemoryArchive";

export function readEpisodes(home:string,binding:ActorBinding,nowMs:number):ActorFrame["recorded"];

/** Synchronous, one instance per running actor. Times are Unix seconds. */
type Notebook = {
  observe(input:{at:number; kind:string; facts:Readonly<Record<string,unknown>>}):readonly string[]|undefined;
  record(receipt:{at:number; source:"room"|"hd0"|"home"; action:string; status:string;
    turn?:number|null; ticket?:string}):void;
};
export type AutonomousMemory = (owner:{id:string; prior():Notebook})=>Notebook;
export const autonomous:AutonomousMemory;

export type ContactTarget = {world:string; channel:string; outgoing:boolean};
export type ActionReceipt = {stage:string;id?:string;reason?:string};
export type WorldObservation = {
  valid?():boolean; submitted?():void;
  /** Selected changes for private recall, with their original expiry in Unix ms. */
  association?:string;
  associationUntil?:number;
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
  body():unknown;
  glance(token:string,phase:"begin"|"posted"|"end"):boolean;
  room(packet:object):Promise<unknown>;
  watch(listener:(frame:object|null)=>void,monitor?:boolean):()=>void;
};

export function startActor(home:string, binding:ActorBinding & {resident?:boolean}, observe:(view:WorldObservation)=>Promise<{
    speech?:string; note?:string;
  }>, active:()=>boolean, report:(status:{activity:string;nextAt:number;attention:string;reason?:string})=>void,
  fail:(reason:string)=>void, openScene:Function, channel?:unknown, idleUntil?:(now:number)=>number,
  memory?:AutonomousMemory|null
):Promise<ActorPort & {close():Promise<void>}>;
