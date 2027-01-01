import { residentIdentity, residentNode } from "./identity.mjs";
import { scanActorLogSource } from "@prism-shadow/ema-transcript/reader.js";
import {houseIds,sharedIds} from "../scene/household-state.mjs";
import {readRoomFrame} from "../../../ema-world-room-hd0/src/hd0-view.ts";
import {actorFaults} from "@prism-shadow/ema-world/trajectory.js";
import { frames, projectionBytes } from "../../../ema-world-room-hd0/src/room-wire.ts";
import { spawn } from "node:child_process";

// The SSH alias is supplied only when starting this dedicated process. No HTTP
// request can supply a destination, remote command, file name or identity.
export function residentCommand(host,{monitor=false,encounter=false}={}) {
  if (typeof host !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,126}$/.test(host))
    throw Error("请指定本机已配置的 SSH 别名");
  if (monitor && encounter) throw Error("请选择单一房间连接");
  const mode=encounter===true?"--encounter":monitor===true?"--watch --monitor":"--watch";
  return ["-T","-o","BatchMode=yes","-o","StrictHostKeyChecking=yes","-o","ClearAllForwardings=yes",
    "-o","ConnectTimeout=12","-o","ServerAliveInterval=12","-o","ServerAliveCountMax=2",host,
    residentNode()+"owner.mjs "+mode];
}

// Sent as source to the paired host. History and room asides never call it.
async function penguin() {
  const { pathToFileURL } = await import("node:url");
  const { resolveConnection, defaultMessages, ServerClient } = await import(pathToFileURL(
    process.env.HOME + "/.penguin/lib/node_modules/@prismshadow/penguin-server/dist/cli/index.js",
  ));
  const ui = defaultMessages();
  const conn = await resolveConnection({ autoStart: false }, ui);
  if (!conn.loopback || conn.autoStarted ||
      !/^http:\/\/(127\.0\.0\.1|localhost|\[::1\]):\d+$/.test(conn.baseUrl)) throw Error();
  return { client: new ServerClient(conn, ui), baseUrl: conn.baseUrl };
}

// Only installed code and the local resident identity go in argv. Data stays on stdin.
export function residentScript(run, studio) {
  const args = [penguin, JSON.stringify(residentIdentity.id)];
  if (studio) {
    args.push(JSON.stringify(residentIdentity.service));
    if (studio.history) args.push("null", studio.history, "(" + scanActorLogSource() + ")");
    else if (studio.reply) args.push(studio.reply);
  }
  const code = "await (" + run + ")(" + args.join(",") + ")";
  return "PATH=/opt/node/node-v24.5.0-linux-x64/bin:$HOME/.local/bin:$HOME/.penguin/data/bin:$PATH " +
    "node --input-type=module -e '" + code.replaceAll("'", "'\\''") + "'";
}

// The transport sequence and auth flag are not page capabilities.
export function readFrame(x,monitor=false) {
  const frame=readRoomFrame(x,monitor,houseIds,sharedIds,actorFaults);
  if (!frame) return null;
  const {seq,age,auth,...value}=frame;
  if (auth && value.status==="deferred") value.reason="auth";
  if (value.timing) value.timing.seq=seq;
  return {seq,age,value};
}

// The page link owns sharing and the current snapshot. Each live source has
// just one ordered projection and one release, with no visitor identity.
export function residentSource(host,{monitor=false,launch=spawn,subscribe}={}) {
  const args=subscribe?null:residentCommand(host,{monitor});
  function watch(receive) {
    const child=launch("ssh",args,{stdio:["pipe","pipe","ignore"],shell:false,windowsHide:true});
    const lost=()=>receive(null);
    child.on("error",lost).once("exit",lost).once("close",lost);
    child.stdin.on("error",lost);
    frames(child.stdout,projectionBytes(monitor),line=>receive(JSON.parse(line))).then(lost,lost);
    return ()=>{
      child.stdin.end();
      if(!child.killed && child.exitCode==null)child.kill();
    };
  }
  return push=>{
    let ended=false,sequence=-1,leave;
    function cancel(){
      if(ended)return;
      ended=true;
      leave?.();
    }
    function receive(raw){
      if(ended)return;
      const frame=readFrame(raw,monitor);
      if(!frame){
        cancel();
        push(null);
        return;
      }
      if(frame.seq<=sequence)return;
      sequence=frame.seq;
      // A later page should see the same pose at its current point in time.
      // Use local elapsed time, not a comparison of host and viewer clocks.
      const received=performance.now();
      push({...frame.value,age:frame.age},()=>{
        if(ended || sequence!==frame.seq)return null;
        return {...frame.value,age:frame.age+Math.floor((performance.now()-received)/1000)};
      });
    }
    try {leave=(subscribe??watch)(receive);}
    catch {receive(null);}
    // The local actor can report a terminal state before returning its release.
    if(ended)leave?.();
    return cancel;
  };
}
