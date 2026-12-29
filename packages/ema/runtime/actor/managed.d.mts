import type {ActorBinding, ActorEvent, ActorFrame} from "@prism-shadow/EverMemoryArchive";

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
  /** Selected changes for private recall. */
  association?:string;
  recipient?:{
    current():ContactTarget | undefined;
    targets:{label:string;post(text:string):ActionReceipt}[];
  };
  room?(action:string|undefined,args:Record<string,unknown>,check:()=>void):unknown;
  event:ActorEvent; addressed?:boolean; facts?:unknown;
};
export type RoomPeer = {
  client:string;
  send(frame:object):boolean|void;
  close(reason?:string):void;
};
export type RoomSession = {
  onEvent(frame:object):void|Promise<void>;
  close(reason?:string):void;
};
export type ActorPort = {
  readonly directory:string;
  readonly source:string;
  readonly key:string;
  input(ref:string, stage:string):void;
  notice(world:string, valid:()=>boolean):()=>void;
  world(request:object):Promise<{ok?:unknown;reason?:unknown;device?:unknown;delay?:unknown;frame?:unknown;stage?:unknown;id?:unknown;label?:unknown}>;
  body():unknown;
  glance(token:string,phase:"begin"|"posted"|"end"):boolean;
  open(peer:RoomPeer):RoomSession|Promise<RoomSession>;
  watch(listener:(frame:object|null)=>void,monitor?:boolean):()=>void;
};

export function startActor(home:string, binding:ActorBinding & {resident?:boolean}, observe:(view:WorldObservation)=>Promise<{
    speech?:string; note?:string;
  }>, active:()=>boolean, report:(status:{activity:string;nextAt:number;attention:string;reason?:string})=>void,
  fail:(reason:string)=>void, openScene:Function, channel?:unknown, idleUntil?:(now:number)=>number,
  memory?:AutonomousMemory|null
):Promise<ActorPort & {close():Promise<void>}>;
