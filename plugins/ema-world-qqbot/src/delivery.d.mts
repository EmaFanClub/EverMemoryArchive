import type { audienceFor } from "./pin.mjs";
export function routeFor(actor:string,config:unknown,live:unknown):{world:string;channel:string;pin:string}|undefined;
export function privateChannel(actor:string,readGrant:()=>unknown,config:()=>unknown,
  request:(path:string,init:RequestInit)=>Promise<unknown>,
  prepareDelivery:(target:{world:string;channel:string})=>(confirmed:boolean,at:number,receipt:string,text:string)=>void,
): {audience:()=>ReturnType<typeof audienceFor>; accepts:(text:unknown)=>boolean} | null;
