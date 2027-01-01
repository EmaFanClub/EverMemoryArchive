import { createHash } from "node:crypto";
import { join } from "node:path";
import type { chatStore } from "./chat-session.js";

const active = new Set<string>();
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const digest = (x: string) => createHash("sha256").update(x).digest("hex");
type Saved = {say:string};
type Store = ReturnType<typeof chatStore>;
type Receipt<T> = {state:"missing"|"working"|"uncertain"|"failed"|"conflict"|"invalid"|"retired"} |
  ({state:"done";recovered:true}&Saved) | ({state:"done";recovered:false}&T);
export function turnKey(scope:string, id:string) {
  return digest(JSON.stringify([scope,id]));
}

export async function turnReceipt<T extends Saved>(
  store:Store, scope:string, id:string, words:string|undefined,
  read:(turn:ReturnType<Store["turn"]>)=>string|undefined, execute:(key:string)=>Promise<T>,
  view:"pair"|"chat"="pair",
):Promise<Receipt<T>> {
  if(typeof id!=="string"||!uuid.test(id)||!scope||
    (words!==undefined && (typeof words!=="string"||!words.trim()))) return {state:"invalid"};
  const key=turnKey(scope,id), activeKey=join(store.directory,key);
  const fp=words===undefined?undefined:digest(JSON.stringify([key,words]));
  try{
    let turn=store.turn(key,view,fp ? {fp} : undefined);
    if(fp && turn.claimed){
      active.add(activeKey);
      try{
        // The caller commits both messages, the cursor and done together.
        return {...await execute(key),state:"done",recovered:false};
      }catch{
        // A hook can fail after commit. Only an outstanding claim can fail.
        if(store.fail(key,fp))return {state:"failed"};
        turn=store.turn(key,view);
      }finally{active.delete(activeKey);}
    }
    const {row}=turn;
    if(row && fp!==undefined && row.fp!==fp)return {state:"conflict"};
    // Older claims may already have a saved pair. A silent reply counts too.
    const say=read(turn);
    if(say!==undefined)return {state:"done",recovered:true,say};
    if(!row)return {state:fp?"uncertain":"missing"};
    if(row.phase==="done")return {state:"retired"};
    if(row.phase==="failed")return {state:"failed"};
    if(active.has(activeKey)||Date.now()-row.at<150_000)return {state:"working"};
    return {state:"uncertain"}; // A stale claim is not permission to resend.
  }catch{return {state:"uncertain"};}
}
