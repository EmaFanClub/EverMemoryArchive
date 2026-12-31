// One bounded read per operator request. The caller can select a numeric page
// boundary or a review, never SQL, a filesystem path, a resident or an action.
import {readSync} from "node:fs";
import { installation, stateHome } from "@prism-shadow/ema-actor/runtime/actor/identity.mjs";
import {page} from "./journal.mjs";
import {archive} from "./review-store.mjs";
export * from "./journal.mjs";

function inspect(){
  try {
    const buf=Buffer.alloc(33);
    let offset=0;
    while(offset<buf.length){
      const n=readSync(0,buf,offset,buf.length-offset);
      if(!n)break;
      offset+=n;
    }
    if(offset>32)return {unavailable:true};
    const cursor=JSON.parse(buf.toString("utf8",0,offset));
    const home=stateHome(installation(import.meta.dirname)),now=Math.floor(Date.now()/1000);
    return cursor==="review"?archive(home,now):page(home,now,cursor);
  } catch {return {unavailable:true};}
}

if(import.meta.main)process.stdout.write(JSON.stringify(inspect())+"\n");
