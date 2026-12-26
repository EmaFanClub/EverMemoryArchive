// Shared wire framing. This module must never run a CLI when bundled.
import { join } from "node:path";
import { record } from "../io.mjs";

export const pipe = home => join(home,"books.sock");
export function bounded(buf) {
  if (buf.length>191999 || buf.includes(10)) throw Error("bad length");
  const req=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(buf));
  if (!record(req) || buf.length>512 && req.op!=="eye") throw Error("invalid");
  return req;
}
export function line(socket,limit,timeout) {
  return new Promise((resolve,reject)=>{
    let data=Buffer.alloc(0);
    const failed=()=>finish(null);
    const timer=setTimeout(failed,timeout);
    function finish(payload) {
      clearTimeout(timer);
      socket.off("data",ondata).off("error",failed).off("end",failed).off("close",failed);
      if (payload!==null) resolve(payload);
      else reject(Error("bad line"));
    }
    function ondata(chunk) {
      if (data.length+chunk.length>limit) return failed();
      data=Buffer.concat([data,chunk]);
      const end=data.indexOf(10);
      if (end!==-1) finish(end===data.length-1?data.subarray(0,end):null);
    }
    socket.on("data",ondata).once("error",failed).once("end",failed).once("close",failed);
  });
}
