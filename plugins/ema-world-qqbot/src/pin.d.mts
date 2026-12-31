export function routePin(actor:string, appId:string, channel:string, group:string):string;
export function pinnedGroup(actor:string, binding:unknown, world:unknown, channel:unknown, allowDrift:unknown, qq:unknown):
  {channel:string; appId:string; group:string} | undefined;
export function configured(actor:string, config:unknown):{world:string;channel:string;pin:string} | undefined;
export function audienceFor(actor:string, config:unknown, grant:unknown):{world:string;channel:string;outgoing:boolean} | undefined;
