// The room has only two fixed local clients. Neither accepts a destination,
// account, arbitrary writer operation, operator capability or path on stdin.
import { createConnection } from "node:net";
import { join } from "node:path";
import { INSTALLED, ROOT, STATE } from "./identity.mjs";
import { lstatSync, realpathSync } from "node:fs";
import { exact, owned, reject } from "./io.mjs";
import { bounded, line, pipe } from "./protocol.mjs";

const attention = new Set(["eye","call","visit","near","gone","shown","spoken","seated","house","serve","outcome"]);
const unknown = () => reject("unconfirmed");
async function request(data,live) {
  const req=bounded(data);
  if (live ? !attention.has(req.op) : !exact(req,["book","source","dest","layout","revision"])) return unknown();
  const home=join(ROOT,STATE),path=pipe(home);
  if (!INSTALLED || !owned(home,true) || realpathSync(home)!==home) return unknown();
  const stat=lstatSync(path);
  if (!stat.isSocket() || stat.uid!==process.getuid() || stat.mode & 0o077) return unknown();
  const socket=createConnection(path);
  try {
    if ((await line(socket,512,2000)).toString()!=="book-v1") return unknown();
    const result=line(socket,live?2048:512,live?55000:2000);
    socket.write(Buffer.concat([data,Buffer.from("\n")]));
    return JSON.parse((await result).toString());
  } finally { socket.destroy(); }
}

// A move is exactly one document. Waiting for EOF avoids accepting a valid
// prefix before the second chunk of a malformed document arrives.
export async function readMove(stream) {
  let data=Buffer.alloc(0);
  for await (const chunk of stream) {
    if (chunk.length+data.length>514) throw Error("bad length");
    data=Buffer.concat([data,chunk]);
  }
  if (data.at(-1)===10) data=data.subarray(0,-1);
  if (data.at(-1)===13) data=data.subarray(0,-1);
  if (!data.length || data.length>512 || data.includes(10)) throw Error("bad move");
  return data;
}
async function channel(live) {
  const send=async data=>{
    let result;
    try { result=await request(data,live); } catch { result=unknown(); }
    process.stdout.write(JSON.stringify(result)+"\n");
  };
  if (!live) {
    try { await send(await readMove(process.stdin)); }
    catch { process.stdout.write(JSON.stringify(unknown())+"\n"); }
    return;
  }
  let data=Buffer.alloc(0);
  for await (const chunk of process.stdin) {
    let from=0;
    while (from<chunk.length) {
      const eol=chunk.indexOf(10,from);
      const part=chunk.subarray(from,eol===-1?chunk.length:eol);
      if (part.length+data.length>191998) return;
      data=Buffer.concat([data,part]);
      if (eol===-1) break;
      await send(data);
      from=eol+1;
      data=Buffer.alloc(0);
    }
  }
}
if (import.meta.main) await channel(process.argv[2]==="--attention");
