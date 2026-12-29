// The room has only two fixed local clients. Neither accepts a destination,
// account, arbitrary writer operation, operator capability or path on stdin.
import { stateHome, installation } from "./identity.mjs";
import { lstatSync } from "node:fs";
import { createConnection } from "node:net";
import { finished } from "node:stream/promises";
import { reject } from "../io.mjs";
import { attentionGreeting, bounded, greeting, line, pipe, roomKind, ROOM_BYTES } from "./protocol.mjs";

const { installed:INSTALLED }=installation();

function endpoint() {
  if (!INSTALLED) throw Error("not installed");
  const path=pipe(stateHome());
  const stat=lstatSync(path);
  if (!stat.isSocket() || stat.uid!==process.getuid() || stat.mode & 0o077) throw Error("invalid socket");
  return path;
}

// A move is exactly one document. Waiting for EOF avoids accepting a valid
// prefix before the second chunk of a malformed document arrives.
export async function readMove(stream) {
  let data=Buffer.alloc(0);
  for await (const chunk of stream) {
    if (chunk.length+data.length>ROOM_BYTES+2) throw Error("bad length");
    data=Buffer.concat([data,chunk]);
  }
  if (data.at(-1)===10) data=data.subarray(0,-1);
  if (data.at(-1)===13) data=data.subarray(0,-1);
  if (!data.length || data.length>ROOM_BYTES || data.includes(10)) throw Error("bad move");
  return data;
}
async function channel(live) {
  const move=live ? null : await readMove(process.stdin);
  if (move && roomKind(bounded(move))!=="move") throw Error("bad move");
  const socket=createConnection(endpoint());
  const read=()=>line(socket,ROOM_BYTES,2000);
  try {
    if ((await read()).toString()!==greeting) throw Error("bad greeting");
    const reply=read();
    socket.write(move ? Buffer.concat([move,Buffer.from("\n")]) : '{"op":"attention"}\n');
    const answer=(await reply).toString();
    if (move) return JSON.parse(answer);
    if (answer!==attentionGreeting) throw Error("unpaired");
    // No visitor bytes cross before the socket is confined to this stream.
    socket.pipe(process.stdout,{end:false});
    process.stdin.pipe(socket);
    await finished(socket,{cleanup:true});
  } finally {
    if (live) {
      process.stdin.unpipe(socket);
      process.stdin.pause();
    }
    socket.destroy();
  }
}
if (import.meta.main) {
  if (process.argv[2]==="--attention") await channel(true).catch(()=>{process.exitCode=1;});
  else process.stdout.write(JSON.stringify(await channel(false).catch(()=>reject("unconfirmed")))+"\n");
}
