import { createHash } from "node:crypto";
import { join } from "node:path";
import type { chatStore } from "./chat-session.js";

const active = new Set<string>();
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const digest = (x: string) => createHash("sha256").update(x).digest("hex");
type Saved = {say:string};
type Receipt<T> = {state:"missing"|"working"|"uncertain"|"failed"|"conflict"|"invalid"|"retired"} |
  ({state:"done";recovered:true}&Saved) | ({state:"done";recovered:false}&T);
export function turnKey(scope:string, id:string) {
  return digest(JSON.stringify([scope,id]));
}

export async function turnReceipt<T extends Saved>(
  store:ReturnType<typeof chatStore>, scope:string, id:string, words:string|undefined,
  read:(key:string)=>Saved|undefined, execute:(key:string)=>Promise<T>,
):Promise<Receipt<T>> {
  if(typeof id!=="string"||!uuid.test(id)||!scope||
    (words!==undefined && (typeof words!=="string"||!words.trim()))) return {state:"invalid"};
  const key=turnKey(scope,id), activeKey=join(store.directory,key);
  const fp=words===undefined?undefined:digest(JSON.stringify([key,words]));
  const current=():Receipt<T>=>{
    let row=store.receipt(key);
    // Older claims may already have a saved pair. A silent reply counts too.
    const previous=read(key);
    if(previous && !row && fp)row=store.receipt(key); // Another process may have just committed.
    if(row && fp!==undefined && row.fp!==fp)return {state:"conflict"};
    if(previous)return {state:"done",recovered:true,say:previous.say};
    if(!row)return {state:"missing"};
    if(row.phase==="done")return {state:"retired"};
    if(row.phase==="failed")return {state:"failed"};
    if(active.has(activeKey)||Date.now()-row.at<150_000)return {state:"working"};
    return {state:"uncertain"}; // A stale claim is not permission to resend.
  };
  try{
    if(fp!==undefined)store.recover(); // Only a send can let SQLite recover a hot journal.
    const before=current();
    if(fp===undefined||before.state!=="missing")return before;
    if(!store.claim(key,fp))return current();
    active.add(activeKey);
    try{
      // The caller commits both messages, the cursor and done together.
      const result=await execute(key);
      return {...result,state:"done",recovered:false};
    }catch{
      // A hook can fail after commit. Never turn a saved answer into a failure.
      const after=current();
      if(after.state!=="working")return after.state==="missing"?{state:"uncertain"}:after;
      return {state:store.fail(key,fp)?"failed":"uncertain"};
    }finally{active.delete(activeKey);}
  }catch{return {state:"uncertain"};}
}
