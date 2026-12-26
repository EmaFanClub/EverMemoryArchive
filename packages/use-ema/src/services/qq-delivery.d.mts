import type { ContactTarget } from "../../../ema/runtime/actor/managed.mjs";
export function routePin(actor:string, appId:string, channel:string, group:string):string;
export function privateChannel(actor:string,readGrant:()=>unknown,config:()=>unknown,
  request:(method:string,path:string,body?:object)=>Promise<unknown>,
  prepareDelivery:(target:Pick<ContactTarget,"world"|"channel">)=>(confirmed:boolean,at:number,receipt:string,text:string)=>void,
): {audience:()=>ContactTarget|undefined; accepts:(text:unknown)=>boolean} | null;
