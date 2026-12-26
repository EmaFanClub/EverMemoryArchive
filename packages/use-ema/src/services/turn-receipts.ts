import { createHash, randomUUID } from "node:crypto";
import * as fs from "node:fs";
import { join } from "node:path";

// One claim survives service restarts. The caller's committed record is the
// source of truth. The journal contains no text, images, prompts or actions.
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
  directory:string, scope:string, id:string, words:string|undefined,
  read:(key:string)=>Saved|undefined, execute:(key:string)=>Promise<T>,
):Promise<Receipt<T>> {
  if(typeof id!=="string"||!uuid.test(id)||!scope||
    (words!==undefined && (typeof words!=="string"||!words.trim()))) return {state:"invalid"};
  const dir=join(directory,".turns"), key=turnKey(scope,id), file=join(dir,key);
  const fp=words===undefined?undefined:digest(JSON.stringify([key,words]));
  const committed=():Receipt<T>|undefined=>{
    const previous=read(key);
    // The committed pair, not a nonempty caption, is proof of a finished turn.
    if(previous)return {state:"done",recovered:true,say:previous.say};
    return undefined;
  };
  const current=():Receipt<T>=>{
    let record;
    try{record=JSON.parse(fs.readFileSync(file,"utf8"));}
    catch(error){
      if((error as NodeJS.ErrnoException).code==="ENOENT")return committed()??{state:"missing"};
      return {state:"uncertain"};
    }
    if(fp!==undefined && record.fp!==fp)return {state:"conflict"};
    const replay=committed();
    if(replay)return replay;
    if(record.phase==="done")return {state:"retired"}; // history reset, never re-create a deleted reply
    if(record.phase==="failed")return {state:"failed"};
    if(active.has(file)||Date.now()-record.at<150_000)return {state:"working"};
    return {state:"uncertain"}; // no blind takeover after a crash in an upstream call
  };
  const before=current();
  if(fp===undefined||before.state!=="missing")return before;
  try{fs.mkdirSync(dir,{mode:0o700});}catch(e){if((e as NodeJS.ErrnoException).code!=="EEXIST")throw e;}
  if(!fs.lstatSync(dir).isDirectory())throw Error("invalid private receipt directory");
  const at=Date.now();
  function record(phase:string){
    const temp=join(dir,"."+randomUUID());
    try{
      const fd=fs.openSync(temp,"wx",0o600);
      try{fs.writeFileSync(fd,JSON.stringify({fp,phase,at}));fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
      if(phase==="claimed")fs.linkSync(temp,file); // exclusive across workers
      else fs.renameSync(temp,file);
    }finally{try{fs.unlinkSync(temp);}catch{}}
  }
  try{record("claimed");}catch(error){
    if((error as NodeJS.ErrnoException).code==="EEXIST")return current();
    throw error;
  }
  active.add(file);
  try{
    const result=await execute(key);
    record("done");
    return {...result,state:"done",recovered:false};
  }catch{
    // Failure after the atomic pair write (e.g. metadata hooks) is recoverable.
    const replay=committed();
    if(replay)return replay;
    record("failed");
    return {state:"failed"};
  }finally{active.delete(file);}
}