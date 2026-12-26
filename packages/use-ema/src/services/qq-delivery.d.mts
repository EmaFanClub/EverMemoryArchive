import type { Audience } from "./actor-runner.js";
export function routePin(actor:string, appId:string, channel:string, group:string):string;
export function privateChannel(actor:string,readGrant:()=>unknown,config:()=>unknown,
  request:(method:string,path:string,body?:object)=>Promise<unknown>,
  prepareDelivery:(target:{channel:string})=>(confirmed:boolean,at:number,receipt:string,text:string)=>void,
): {audience:()=>Audience|undefined; accepts:(text:unknown)=>boolean} | null;
