import type { ContactTarget } from "../../../ema-world-room-hd0/resident/managed.mjs";
export function routePin(actor:string, appId:string, channel:string, group:string):string;
export function routeFor(actor:string,config:unknown,live:unknown):{world:string;channel:string;pin:string}|undefined;
export function privateChannel(actor:string,readGrant:()=>unknown,config:()=>unknown,
  request:(path:string,init:RequestInit)=>Promise<unknown>,
  prepareDelivery:(target:Pick<ContactTarget,"world"|"channel">)=>(confirmed:boolean,at:number,receipt:string,text:string)=>void,
): {audience:()=>ContactTarget|undefined; accepts:(text:unknown)=>boolean} | null;
