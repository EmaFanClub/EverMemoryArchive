import { createHash } from "node:crypto";
import * as fs from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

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
type Entry = {fp:string;phase:"claimed"|"done"|"failed";at:number};
function present(path:string) {
  const s=fs.lstatSync(path,{throwIfNoEntry:false});
  if(s&&(!s.isFile()||s.nlink!==1))throw Error("invalid receipt file");
  return !!s;
}

// Stop old writers before upgrading. Their files stay read-only; they cannot
// see new claims. Never create a directory or database for a status probe.
function lookup(dir:string,key:string):Entry|undefined {
  const root=fs.lstatSync(dir,{throwIfNoEntry:false});
  if(!root)return;
  if(!root.isDirectory())throw Error("invalid receipt directory");
  const old=join(dir,key), path=join(dir,"receipts.sqlite");
  if(present(old))return JSON.parse(fs.readFileSync(old,"utf8"));
  if(!present(path))return;
  const db=new DatabaseSync(path,{readOnly:true,timeout:100});
  try{return db.prepare("SELECT fp,phase,at FROM receipts WHERE key=?").get(key) as Entry|undefined;}
  finally{db.close();}
}

// One autocommitted statement per transition. The model never holds a lock.
function record(dir:string,key:string,fp:string,phase:Entry["phase"]) {
  if(phase==="claimed"){
    try{fs.mkdirSync(dir,{mode:0o700});}catch(e){if((e as NodeJS.ErrnoException).code!=="EEXIST")throw e;}
  }
  if(!fs.lstatSync(dir).isDirectory())throw Error("invalid receipt directory");
  const path=join(dir,"receipts.sqlite"), fresh=!present(path);
  if(fresh&&phase!=="claimed")throw Error("missing receipt database");
  const db=new DatabaseSync(path,{timeout:100});
  try{
    // A pre-existing empty file might be a truncated journal. Never recreate it.
    if(fresh){
      fs.chmodSync(path,0o600);
      db.exec("CREATE TABLE IF NOT EXISTS receipts(key TEXT PRIMARY KEY,fp TEXT NOT NULL,phase TEXT NOT NULL,at INTEGER NOT NULL) WITHOUT ROWID");
    }
    if(phase==="claimed")return db.prepare(
      "INSERT INTO receipts(key,fp,phase,at) VALUES(?,?,?,?) ON CONFLICT(key) DO NOTHING",
    ).run(key,fp,phase,Date.now()).changes===1;
    return db.prepare("UPDATE receipts SET phase=? WHERE key=? AND fp=? AND phase='claimed'")
      .run(phase,key,fp).changes===1;
  }finally{db.close();}
}

export async function turnReceipt<T extends Saved>(
  directory:string, scope:string, id:string, words:string|undefined,
  read:(key:string)=>Saved|undefined, execute:(key:string)=>Promise<T>,
):Promise<Receipt<T>> {
  if(typeof id!=="string"||!uuid.test(id)||!scope||
    (words!==undefined && (typeof words!=="string"||!words.trim()))) return {state:"invalid"};
  const dir=join(directory,".turns"), key=turnKey(scope,id), activeKey=join(dir,key);
  const fp=words===undefined?undefined:digest(JSON.stringify([key,words]));
  const committed=():Receipt<T>|undefined=>{
    const previous=read(key);
    // The committed pair, not a nonempty caption, is proof of a finished turn.
    if(previous)return {state:"done",recovered:true,say:previous.say};
    return undefined;
  };
  const current=():Receipt<T>=>{
    let row;
    try{row=lookup(dir,key);}catch{return {state:"uncertain"};}
    if(row===undefined)return committed()??{state:"missing"};
    if(!row||typeof row.fp!=="string"||!/^[a-f0-9]{64}$/.test(row.fp)||!Number.isSafeInteger(row.at)||
      !["claimed","done","failed"].includes(row.phase))return {state:"uncertain"};
    if(fp!==undefined && row.fp!==fp)return {state:"conflict"};
    const replay=committed();
    if(replay)return replay;
    if(row.phase==="done")return {state:"retired"}; // history reset, never re-create a deleted reply
    if(row.phase==="failed")return {state:"failed"};
    if(active.has(activeKey)||Date.now()-row.at<150_000)return {state:"working"};
    return {state:"uncertain"}; // no blind takeover after a crash in an upstream call
  };
  const before=current();
  if(fp===undefined||before.state!=="missing")return before;
  try{if(!record(dir,key,fp,"claimed"))return current();}
  catch{return {state:"uncertain"};}
  active.add(activeKey);
  try{
    const result=await execute(key);
    if(!record(dir,key,fp,"done"))return committed()??{state:"uncertain"};
    return {...result,state:"done",recovered:false};
  }catch{
    // Failure after the atomic pair write (e.g. metadata hooks) is recoverable.
    const replay=committed();
    if(replay)return replay;
    try{if(record(dir,key,fp,"failed"))return {state:"failed"};}catch{/* claim stays unresolved */}
    return {state:"uncertain"};
  }finally{active.delete(activeKey);}
}
