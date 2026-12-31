import type {ActorBinding, ActorEvent, ActorFrame} from "../../dist/cognition/actor-turn.js";
import type {ActorAnswer, ActorLoop, ActorReport} from "./service.mjs";
import type {AutonomousMemory} from "./memory.mjs";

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
export type RoomPort = {
  open(peer:RoomPeer):RoomSession;
  watch(listener:(frame:object|null)=>void,monitor?:boolean):()=>void;
};
type ScenePort = Partial<RoomPort> & {
  world?(request:object):Promise<{ok?:unknown;reason?:unknown;device?:unknown;delay?:unknown;frame?:unknown;stage?:unknown;id?:unknown;label?:unknown}>;
  body?():unknown;
  glance?(token:string,phase:"begin"|"posted"|"end"):boolean;
  remoteActivityHint?(activity:unknown,at:number,now:number):string;
  openResidentRoom?():Promise<()=>Promise<void>>;
};
export type ActorPort = ScenePort & {
  readonly directory:string;
  readonly source:string;
  readonly key:string;
  input(ref:string, stage:string):void;
  notice(world:string, valid:()=>boolean):()=>void;
};

export function startActor(home:string, binding:ActorBinding & {resident?:boolean},
  observe:(view:WorldObservation)=>Promise<ActorAnswer>, active:()=>boolean, report:(status:ActorReport)=>void,
  fail:(reason:string)=>void, residence?:{id:string; code:Residence; openScene:Function},
  channel?:unknown, idleUntil?:(now:number)=>number, memory?:AutonomousMemory|null
):Promise<ActorPort & {close():Promise<void>}>;

export type Residence = {
  chat?(scene:unknown, handoff?:(motion:object)=>void): {
    hint:string;
    world:NonNullable<WorldObservation["room"]>;
    lens?(grant:{channel:unknown; actorId:string; directory:string; turn:string; project:string;
      vision(id:string):Promise<import("../../dist/cognition/conversation-sight.js").ConversationVisualPorts["run"]|undefined>}):
      Promise<import("../../dist/cognition/conversation-sight.js").ConversationLens|undefined>;
    finish():object|undefined;
  } | undefined;
  Runtime:typeof ActorLoop;
  restore?(loop:ActorLoop,saved:unknown,now:number):void;
  port?(loop:ActorLoop):ScenePort;
  readEpisodes?(home:string,binding:ActorBinding,nowMs:number):ActorFrame["recorded"];
};
