// Shared wire framing. This module must never run a CLI when bundled.
import { createConnection } from "node:net";
import { join } from "node:path";
import { exact, record } from "../io.mjs";

export const pipe = home => join(home,"books.sock");
export const greeting = "book-v1";
const signals = new Set(["eye","call","visit","near","gone","shown","spoken","seated","house","serve","outcome"]);
export function roomKind(packet) {
  if (signals.has(packet.op)) return "attention";
  if (exact(packet,["book","source","dest","layout","revision"])) return "move";
}

export function bounded(buf) {
  if (buf.length>191999 || buf.includes(10)) throw Error("bad length");
  const req=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(buf));
  if (!record(req) || buf.length>512 && req.op!=="eye") throw Error("invalid");
  return req;
}
export function line(socket,limit,timeout) {
  return new Promise((resolve,reject)=>{
    let data=socket.readableEncoding ? "" : Buffer.alloc(0);
    const failed=()=>finish(null);
    const timer=timeout===undefined ? undefined : setTimeout(failed,timeout);
    function finish(payload) {
      clearTimeout(timer);
      socket.off("data",ondata).off("error",failed).off("end",failed).off("close",failed);
      if (payload!==null) resolve(payload);
      else reject(Error("bad line"));
    }
    function ondata(chunk) {
      if (data.length+chunk.length>limit) return failed();
      if (typeof data==="string") {
        data+=chunk;
        if (data.endsWith("\n")) finish(Buffer.from(data.slice(0,-1)));
        return;
      }
      data=Buffer.concat([data,chunk]);
      const end=data.indexOf(10);
      if (end!==-1) finish(end===data.length-1?data.subarray(0,end):null);
    }
    socket.on("data",ondata).once("error",failed).once("end",failed).once("close",failed);
  });
}

// Room forwards validated bytes with a separate greeting budget. The old
// Studio peer counts decoded characters and shares one timer across both reads.
export async function bookRequest(path,packet,limit,timeout) {
  const text=!Buffer.isBuffer(packet);
  const socket=createConnection(path);
  const timer=text ? setTimeout(()=>socket.destroy(),timeout) : undefined;
  const receive=(bytes,ms)=>text ? line(socket,limit) : line(socket,bytes,ms);
  try {
    if (text) socket.setEncoding("utf8");
    if ((await receive(512,2000)).toString()!==greeting) throw Error("bad greeting");
    const body=text ? JSON.stringify(packet)+"\n" : Buffer.concat([packet,Buffer.from("\n")]);
    const reply=receive(limit,timeout);
    socket.write(body);
    return JSON.parse((await reply).toString());
  } finally {
    clearTimeout(timer);
    socket.destroy();
  }
}
