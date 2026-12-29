import { residentIdentity } from "./server/identity.mjs";
import { installedHome } from "./server/penguin.mjs";
import { readPartner } from "./server/partner.mjs";
import { arrivals } from "./server/room-arrival.mjs";
import { voiceBridge } from "./server/voice.mjs";
import { studioBridge, studioResponse } from "./server/studio.mjs";
import { outcomeBroker } from "./server/outcomes.mjs";
import { contactBridge } from "./server/contact.mjs";
import { deferredCallRevision, hd0ReportRevision } from "../../../packages/ema/src/worlds/hd0-view.ts";
import { trajectoryReader } from "./server/trajectory.mjs";
import {houseBroker} from "./server/household.mjs";
import { residentCommand, residentReader, bookWriter } from "./server/resident.mjs";
import { actorLink, openReality, roomReality, skyForPresence } from "./server/real-world.mjs";
import { createServer } from "node:http";
import { createHash, randomBytes } from "node:crypto";
import {
  createReadStream as stream,
  readFileSync,
  existsSync,
  mkdirSync,
  writeFileSync,
  renameSync,
} from "node:fs";
import { spawn } from "node:child_process";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { Session, loadBinding } from "./server/link.mjs";
import { openSnow } from "./server/snow.mjs";
import { openRoom } from "./server/hd0.mjs";
import { createPublisher } from "./server/build.mjs";
import { validate } from "./scene/entry.mjs";
import { checkPoses } from "./server/check-poses.mjs";

// The parent may disappear while the assets are still being loaded.
let onParentExit = () => process.exit(0);
if (process.send) {
  if (!process.connected) onParentExit();
  process.once("disconnect", () => onParentExit());
}
const { values: args } = parseArgs({
  options: {
    "real-world": { type: "boolean" },
    check: { type: "boolean" },
    host: { type: "string" },
    partner: { type: "string" },
    sakana: { type: "string" },
    "studio-chat": { type: "boolean" },
    "world-actions": { type:"boolean" },
    "world-attention": { type:"boolean" },
    "share-sky-with": { type:"string" },
    "share-life-with": { type:"string" },
    affection: { type: "boolean" },
    "notice-visit": { type: "boolean" },
    together: { type: "boolean" },
    open: { type: "boolean" },
    assets: { type: "string" },
    book: { type: "string" },
    cue: { type: "string" },
    binding: { type: "string" },
  },
});
if (args.host && args.sakana) throw Error("Only one resident host");
const host = args.host ?? args.sakana;
const resident = host !== undefined;
const local = host==="@actor";
if (local && process.env.EMA_ROOM_LOCAL!=="1") throw Error("Missing local Room binding");
if (resident && !process.connected) throw Error("Paired Room must be started by UseEma");
const desk = resident && args.together && args["studio-chat"] && process.env.EMA_ROOM_VISIT_FILE
  ? await installedHome(process.env.EMA_ROOM_VISIT_FILE+".workbench",residentIdentity) : null;
const partner = desk?.partner ?? (args.partner ? readPartner(resolve(args.partner),residentIdentity.id) : null);
if(partner && !args.together) throw Error("Partner appearance requires a shared room");
const together = args.together === true;
const objects=args["world-actions"]===true&&together&&!!args["studio-chat"];
if(args["world-actions"]&&!objects)throw Error("本机物件仅限绑定的工坊实况。");
const affection = !!args.affection && together && !!args["studio-chat"];
const noticeVisit = args["notice-visit"] === true && together && !!args["studio-chat"];
const ambient=!!args["world-attention"] && objects && noticeVisit;
const lifeLink=ambient && args["share-life-with"]===residentIdentity.id;
if(args["share-life-with"]!==undefined&&!lifeLink)throw Error("同室感知必须绑定本人的共享世界。");
const skyLink=ambient && !!args["real-world"] && args["share-sky-with"]===residentIdentity.id;
if(args["share-sky-with"]!==undefined&&!skyLink)throw Error("天气关联必须绑定已启用共享感知的本人。");
if (args["world-attention"] && !ambient) throw Error("物件感知需要共享物件与到访权限。");
if (args["notice-visit"] && !noticeVisit) throw Error("到访只适用于绑定的工坊房间。");
if(args.affection && !affection)throw Error("主动亲近仅限已启用工坊对话的本机共同房间。");
if (args["studio-chat"] && !together) throw Error("工坊对话仅限本机专属共同房间。");
if (together && (!resident || !process.env.EMA_ROOM_VISIT_FILE)) throw Error("共同房间需要本机专属入口。");
if (resident) {
  if (!local) residentCommand(host);
  if (args.binding !== undefined || args.cue !== undefined || args.book !== undefined)
    throw Error("正式房间不能绑定开发聊天、动作脚本或本地读物。");
}
// A local Actor has no grant for the remote library or rehearsal books.
const visitFile = resident ? process.env.EMA_ROOM_VISIT_FILE : undefined;
const shelf = local ? null : visitFile && visitFile + ".library";
if (resident && !local && !shelf) throw Error("正式房间需要已校验的实体书架。");
const publisher = createPublisher({
  shelf,
  resident:resident && !together,
  cue: args.cue ? resolve(args.cue) : undefined,
  book: args.book ? resolve(args.book) : undefined,
});
const initial = await publisher.scan();
// A private, actor-scoped grant alongside the local launch file; absent = off.
const outcomeGrant=process.env.EMA_ROOM_VISIT_FILE+".outcomes";
const reportOutcomes=!!args["studio-chat"]&&existsSync(outcomeGrant)&&
  readFileSync(outcomeGrant,"utf8").trim()===residentIdentity.id;
// The document and startup module are not part of the hot-swappable rig.
// Advertise them separately so a stale page cannot say "up to date".
function shellKey(){
  return createHash("sha256").update(publisher.get("boot.mjs"))
    .update(publisher.get("index.html"))
    .update(JSON.stringify([residentIdentity.id, partner?.hash, !!studio,affection,noticeVisit,objects,reportOutcomes,...(ambient?["ambient"]:[]),...(skyLink?["sky-link"]:[]),...(lifeLink?["life-link"]:[])])).digest("hex").slice(0,20);
}
validate(JSON.parse(publisher.get("tuning.json")));
const root = args.assets || process.env.EMA_ROOM_ASSETS;
if (!root && !desk) {
  if (!args.check) throw Error("Pass --assets <Unity Assets directory> or set EMA_ROOM_ASSETS.");
  console.log("Room build OK (no local assets supplied)", initial.seq);
  process.exit(0);
}
const { readRoom, textures } = desk ?
  { readRoom:()=>({bin:desk.room}), textures:{} } : openRoom(resolve(root, "HashidaWorks", "HD0"));
const { maps, prepare } = root ? openSnow(resolve(root, "Yume Yoi Sakura", "Snow"))
  : {maps:{},prepare:null};
const table = Object.fromEntries(
  ["three.core.min.js", "three.module.min.js"].map((n) => [
    "vendor/" + n,
    new URL(n, import.meta.resolve("three")),
  ]),
);
if (args.check) {
  for (const src of [...Object.values(table), ...Object.values(maps)])
    if (!existsSync(src)) throw Error("missing asset");
  const { bin, models } = readRoom();
  const snow = prepare?.();
  const checks = snow ? checkPoses(snow, JSON.parse(publisher.get("tuning.json")), bin) : [];
  console.log("Room build OK", initial.seq, {
    models,
    roomBytes: bin.length,
    snowBytes: snow?.length??0,
    checks,
  });
  process.exit(0);
}
const binding = args.binding ? loadBinding(resolve(args.binding)) : null;
if (args.binding && !binding) throw Error("Invalid local chat binding");
const actor=local ? actorLink() : undefined;
const reality = openReality(args["real-world"],actor?.call);
const exchange=actor?.signal;
const observer = resident ? residentReader(host,{monitor:together,subscribe:actor?.subscribe}) : null;
// Only a remote visit keeps its endpoint while the browser is idle.
// Its private endpoint is local to this installation, not part of the room or its assets.
function readVisit(file) {
  const { port, key } = JSON.parse(readFileSync(file, "utf8"));
  if (!Number.isInteger(port) || port < 1024 || port > 65535 ||
      typeof key !== "string" || !/^[a-f0-9]{42}$/.test(key))
    throw Error("本机探访入口格式无效。");
  return { port, key };
}
const visit = visitFile ? readVisit(visitFile) : null;
const voice = args["studio-chat"] && !local ? voiceBridge(host) : null;
const seats = arrivals();
const studio = args["studio-chat"] ? studioBridge(host, {
  register: voice?.register,
  exchange:actor?.chat,
}) : null;
const attention = together ? contactBridge(host,{exchange}) : null;
const outcomes=reportOutcomes?outcomeBroker(host,{bridge:contactBridge(host,{exchange})}):null;
const household = objects ? houseBroker(observer,attention,Date.now,{ambient}) : null;
const readHistory = together && !local ? trajectoryReader(host) : null;
const writeBook = together ? bookWriter(host,{exchange}) : null;
const base = "/" + (visit?.key ?? randomBytes(21).toString("hex")) + "/";
const body = Object.create(null);
let lastSeen = Date.now(),
  link,
  connecting = false,
  activeClient = "",
  opening = false,
  lease = 0;
// One explicit local bookmark. Never serialize the raw request or free text.
function mark(x) {
  if (
    !x ||
    !/^[a-f0-9]{18}$/.test(x.revision) ||
    typeof x.revision !== "string" ||
    !["game", "notice", "wait", "rise", "approach", "talk", "return", "sit"].includes(x.mode) ||
    !["stay", "wave", "nod", "listen", "smile", "offer", "inviteHug", "lookWindow"].includes(
      x.gesture,
    )
  )
    throw Error("无效的现场");
  const data = {
    time: new Date().toISOString(),
    revision: x.revision,
    mode: x.mode,
    gesture: x.gesture,
  };
  for (let [key, n] of Object.entries({ you: 5, astra: 5, camera: 12, clock: 5, tuning: 4 })) {
    let a = x[key];
    if (!Array.isArray(a) || a.length !== n || !a.every(Number.isFinite)) throw Error("无效的坐标");
    data[key] = a.map((v) => Number(v.toFixed(5)));
  }
  const dir = resolve(".ema", "room");
  mkdirSync(dir, { recursive: true });
  const path = join(dir, "local-spot.json"),
    tmp = path + "." + randomBytes(8).toString("hex");
  writeFileSync(tmp, JSON.stringify(data, null, 2) + "\n", { flag: "wx", mode: 0o600 });
  renameSync(tmp, path);
}
const origin = () => "http://127.0.0.1:" + server.address().port;
function detach() {
  let old = link;
  link = null;
  activeClient = "";
  if (old) {
    old.close();
  }
}
const server = createServer(async (req, res) => {
  const here = origin();
  const embedded = req.headers.host===here.slice(7) && !req.url.startsWith(base) && desk?.resolve(req);
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'none'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors " + (embedded ? embedded.origin : "'none'") + "; base-uri 'none'; form-action 'none'",
  );
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
  res.setHeader(
    "Permissions-Policy",
    "microphone=(),camera=(),geolocation=(),xr-spatial-tracking=()",
  );
  function done(code, obj, ct = "application/json; charset=UTF-8") {
    if (res.destroyed || res.writableEnded) return;
    res.writeHead(code, { "Content-Type": ct });
    res.end(Buffer.isBuffer(obj) || typeof obj === "string" ? obj : JSON.stringify(obj));
  }
  if (desk && req.url==="/workbench" && req.method==="POST" &&
      req.headers.host===here.slice(7) && !req.headers.origin && !req.headers["sec-fetch-site"] &&
      !req.headers["transfer-encoding"] && Number(req.headers["content-length"]||0)===0) {
    const frame=desk.issue(req.headers);
    if (local && frame) lastSeen = Date.now();
    return frame ? done(200,frame) : done(403,{});
  }
  if (
    req.headers.host !== here.slice(7) ||
    (!embedded && !req.url.startsWith(base)) ||
    (req.headers.origin && req.headers.origin !== here) ||
    (!embedded && req.headers["sec-fetch-site"] === "cross-site")
  )
    return done(403, {});
  const path = embedded ? embedded.path : req.url.slice(base.length) || "index.html",
    key = path.split("?")[0];
  lastSeen = Date.now();
  try {
    if (req.method === "GET") {
      if (key === "revision") {
        const pack=await publisher.scan();
        return done(200, studio ? {...pack, shell:shellKey()} : pack);
      }
      if (partner && key === "partner.bin") return done(200,partner.data,"application/octet-stream");
      if (desk?.textures.has(key)) return done(200,desk.textures.get(key),"image/png");
      if (key === "snow.bin" && prepare) body[key] ??= prepare();
      if (key === "room.bin") body[key] ??= readRoom().bin;
      const mime = key.endsWith(".html")
        ? "text/html; charset=utf-8"
        : key.endsWith(".mjs") || key.endsWith(".js")
          ? "application/javascript; charset=utf-8"
          : key.endsWith(".css")
            ? "text/css; charset=utf-8"
            : key.endsWith(".json")
              ? "application/json"
              : key.endsWith(".bin")
                ? "application/octet-stream"
                : "image/png";
      if (Object.hasOwn(body, key)) return done(200, body[key], mime);
      const compiled = publisher.get(path);
      if (compiled && together && key==="index.html") {
        const html=compiled.toString().replace('<html lang="zh-CN"', studio ? '<html data-together data-studio-chat lang="zh-CN"'+(outcomes?' data-outcomes':'')+(objects?' data-world-actions':'')+(affection?' data-affection':'')+(noticeVisit?' data-visit':'')+(ambient?' data-attune':'')+(skyLink?' data-sky-link':'')+(lifeLink?' data-life-link':'')+' data-shell="'+shellKey()+'"' : '<html data-together lang="zh-CN"')
          .replace('夜雨 · Astra 的房间','鱼鱼在家 · 一起生活')
          .replace('SNOW &nbsp; × &nbsp; ASTRA','鱼鱼 &nbsp; · &nbsp; 同住')
          .replace('<b>Astra</b>','<b>鱼鱼</b>').replace('看向 Astra','看向鱼鱼').replace('E 呼唤 Astra','E 呼唤鱼鱼');
        const channel=createHash("sha256").update("turns:"+base+residentIdentity.id).digest("hex").slice(0,32);
        const attrs = ' data-channel="'+channel+'"'+(prepare?'':' data-match-appearance') + ' data-resident="' + residentIdentity.id + '"' + (partner ? ' data-partner="' + partner.hash + '"' : '');
        return done(200,html.replace("<html ","<html"+attrs+(embedded?' data-parent="'+embedded.origin+'"':'')+" ").replaceAll("鱼鱼",residentIdentity.label)
          .replaceAll("Astra",residentIdentity.label)
          .replace("正在打开 HD0 和两只 Snow…",desk?"正在回家…":partner?"正在打开 HD0、Snow 和"+residentIdentity.label+"…":"正在打开 HD0 和两只 Snow…"),mime);
      }
      if (compiled) return done(200, compiled, mime);
      let file = Object.hasOwn(table, key) ? table[key] : null;
      if (key.startsWith("tex/") && Object.hasOwn(textures, key.slice(4)))
        file = textures[key.slice(4)];
      if (key.startsWith("snow-texture/") && Object.hasOwn(maps, key.slice(13)))
        file = maps[key.slice(13)];
      if (!file) return done(404, {});
      res.writeHead(200, { "Content-Type": mime });
      stream(file)
        .on("error", () => res.destroy())
        .pipe(res);
      return;
    }
    if (
      req.method !== "POST" ||
      req.headers.origin !== here ||
      req.headers["content-type"] !== "application/json" ||
      req.headers["x-snow-live"] !== "1"
    )
      return done(403, {});
    let buf = "";
    req.setEncoding("utf8");
    for await (const b of req) {
      buf += b;
      if (buf.length > (key==="studio-view"&&studio ? 192000 : key==="studio-chat"&&studio ? 16384 : 2600)) return done(413, {});
    }
    const x = JSON.parse(buf),
      client = x.client;
    if (typeof client !== "string" || !/^[0-9a-f-]{36}$/.test(client)) return done(400, {});
    if (key === "studio-voice") {
      if (!voice || res.destroyed) return done(404, {});
      const audio = await voice.take(x);
      return audio ? done(200, audio, "audio/mpeg") : done(422, { ok: false });
    }
    if(key==="qq-screen")return lifeLink&&studio&&!res.destroyed?done(200,await studio.screen(x)):done(404,{});
    if(key==="studio-history")return embedded&&studio&&!res.destroyed?done(200,await studio.history(x)):done(404,{});
    if(key==="studio-view")return studio&&attention&&!res.destroyed?done(200,studio.view(x)):done(404,{});
    if(key==="studio-receipt")return studio?done(200,await studio.lookup(x)):done(404,{});
    if (key === "studio-chat") {
      if (!studio) return done(404, {});
      return await studioResponse(x,{studio,observer,affection,objects,seats,household,outcomes},req,res);
    }
    if (key === "action-outcome") {
      if(!outcomes)return done(404,{});
      return done(200,{ok:outcomes.receive(x)});
    }
    if(key==="house-use"){
      if(!household||!studio)return done(404,{});
      return done(200,await household.serve(x));
    }
    if(key==="house-confirm"){
      if(!household||!studio||Object.keys(x).some(k=>!["client","id"].includes(k)))return done(404,{});
      return done(200,await household.confirm(x));
    }
    if (key === "room-arrival") {
      if (!studio || !attention) return done(404,{});
      const packet=seats.consume(x,observer.read(client));
      if (!packet) return done(200,{ok:false,reason:"stale"});
      return done(200,await attention.send(client,packet));
    }
    if (key === "contact") {
      if (!attention || x.op==="seated" || x.op==="serve" || x.op==="house") return done(404,{});
      if (x.op==="visit" && !noticeVisit) return done(404,{});
      if(!lifeLink&&(x.cue==="room"||x.depart))return done(200,{ok:false,reason:"invalid"});
      const presence=x.op==="call"||x.op==="near"||x.op==="visit";
      const report=presence||x.op==="gone" ? observer.contact(x) : null;
      if(report===undefined)return done(200,{ok:false,reason:"stale"});
      delete x.viewer;
      delete x.order;
      // An unseen declaration may have withdrawn sharing. Only an explicit
      // departure can tell the resident the visitor is away.
      if(report?.gap||x.op==="gone"){
        const reset=await attention.send(client,presence?{op:"gone",revision:x.revision}:x);
        if(!reset.ok)return done(200,reset);
        report.cleared?.();
        if(!presence)return done(200,reset);
      }
      if (presence) {
        const frame=report.frame();
        const voice=x.op==="call" && x.confirm===true && x.cue==="voice";
        const revision=x.op==="near" ? hd0ReportRevision(frame) :
          frame.status==="ready" ? frame.habitat?.revision : voice ? deferredCallRevision(frame) : undefined;
        if (!Number.isSafeInteger(revision) || revision!==x.revision)
          return done(200,{ok:false,reason:"stale"});
      }
      if(!affection)delete x.touch;
      if(!objects)delete x.localV2;
      // Never turn conflicting declarations into a local invitation by
      // stripping one of them. The common parser rejects the pair.
      if(!ambient && !("receive" in x))delete x.ambient;
      const result = await attention.send(client,x,skyLink?()=>skyForPresence(reality):undefined,report?.live);
      if(result.ok&&(result.skill||result.touch))
        outcomes?.remember(client,"resident",result.id,result.skill??result.touch,false);
      if (result.remark && voice?.register(client, "attention:" + result.id, { remark: result.remark }))
        result.voice = true;
      return done(200,result);
    }
    if (key === "trajectory") {
      if (!readHistory) return done(404,{});
      if(x.op==="inbox"){
        if(!lifeLink||!studio)return done(404,{});
        const changing=Object.hasOwn(x,"mode");
        if(Object.keys(x).some(k=>!["client","op",changing?"mode":"before"].includes(k))||
          (changing?!["prompt","balanced","arrival"].includes(x.mode):!Number.isSafeInteger(x.before)||x.before<0))return done(400,{});
        const page=await readHistory("inbox",changing?x.mode:x.before);
        return page?done(200,page):done(503,{});
      }
      if(x.op==="review"){
        if(![7,30].includes(x.days)||Object.keys(x).some(k=>!["client","op","days"].includes(k)))
          return done(400,{});
        const report=await readHistory("review",x.days);
        return report?done(200,report):done(503,{});
      }
      if (x.op!=="page" || !Number.isSafeInteger(x.before) || x.before<0) return done(400,{});
      const page=await readHistory(x.before);
      return page ? done(200,page) : done(503,{});
    }
    if (observer) {
      if (key === "resident") {
        if(x.op!=="read"&&x.op!=="disconnect")return done(400,{});
        if(together&&x.op==="read"&&x.follow===true){
          if(!Number.isSafeInteger(x.after)||x.after< -1)return done(400,{});
          return done(200,await observer.follow(client,x.after));
        }
        return done(200,observer.read(client,x.op,together?x:undefined));
      }
      if (key==="book-move" && writeBook && x.op==="place" && x.confirm===true) {
        return done(200,await writeBook(x.move,observer.read(client)));
      }
      if (key !== "reality" || (x.op !== "read" && !(embedded && reality && x.op === "request")))
        return done(403,{});
    }
    if (key === "resident") return done(404,{});
    if (key === "reality") return done(200, await roomReality(reality, x));
    if (key === "mark" && x.confirm === true) {
      mark(x.sample);
      return done(200, { marked: true });
    }
    if (activeClient === client) lease = Date.now();
    if (key === "status")
      return done(200, {
        configured: !!binding,
        connected: !!link?.online && activeClient === client,
        busy: !!link?.online && activeClient !== client,
      });
    if (key === "connect") {
      if (!binding) return done(409, { error: "没有绑定 Astra 开发对话，未发送。" });
      if (link?.online && client === activeClient) return done(200, { connected: true });
      if (x.confirm !== true || connecting || link?.online)
        return done(409, { error: "另一窗口正在使用房间聊天，未发送。" });
      connecting = true;
      const session = new Session(binding);
      try {
        const result = await session.open();
        link = session;
        activeClient = client;
        lease = Date.now();
        return done(200, result);
      } catch (e) {
        session.close();
        throw e;
      } finally {
        connecting = false;
      }
    }
    if (client !== activeClient || !link?.online)
      return done(409, { error: "房间没有连接聊天。没有发送。" });
    if (key === "disconnect") {
      detach();
      return done(200, { connected: false });
    }
    if (key === "replies") return done(200, { messages: await link.replies() });
    if (
      key === "ask" &&
      x.confirm === true &&
      typeof x.words === "string" &&
      x.words.trim() &&
      x.words.length <= 480 &&
      typeof x.id === "string"
    ) {
      if (opening) return done(409, { error: "上一条仍在提交，未发送。" });
      opening = true;
      try {
        return done(200, await link.ask(x.words.trim(), x.id));
      } finally {
        opening = false;
      }
    }
    return done(400, {});
  } catch (e) {
    if (res.headersSent) return res.destroy();
    return done(422, {
      error: /^[\u4e00-\u9fff]/.test(e.message) ? e.message : "这次操作未能确认。没有自动重试。",
    });
  }
});
server.on("error", () => {
  console.error("本机房间启动失败。");
  process.exitCode = 1;
  stop();
});
let stopping = false;
onParentExit = stop;
server.listen(visit?.port ?? 0, "127.0.0.1", () => {
  if (visit && desk && process.send) {
    // Acknowledge the dedicated child, never send the owner's entry URL.
    // The workbench still has to authenticate an independent frame ticket.
    process.send({type:"ema-room-ready", port:server.address().port});
  }
  const url = origin() + base;
  console.log("HD0  /  Snow Live   —   close this console to stop.");
  console.log("Local only: " + url);
  if (args.open && process.platform === "win32") {
    const candidates = [
      join(process.env.ProgramFiles, "Google/Chrome/Application/chrome.exe"),
      join(
        process.env["ProgramFiles(x86)"] || process.env.ProgramFiles,
        "Microsoft/Edge/Application/msedge.exe",
      ),
    ];
    const bin = candidates.find((p) => existsSync(p));
    if (bin)
      spawn(bin, ["--new-window", url], { shell: false, stdio: "ignore" })
        .on("error", () => console.error("Please open the local URL above."));
  }
});
function stop() {
  if (stopping) return;
  stopping = true;
  if (process.connected) process.disconnect();
  setTimeout(() => process.exit(process.exitCode ?? 0), 3000).unref();
  detach();
  voice?.close();
  studio?.close();
  outcomes?.close();
  attention?.close();
  observer?.close();
  server.close();
  server.closeAllConnections();
}
process.once("SIGINT", stop);
process.once("SIGTERM", stop);
setInterval(() => {
  if (!opening && !connecting) {
    if (link && Date.now() - lease > 130000) detach();
    if (Date.now() - lastSeen > 155000) {
      if (local || !visit) return stop();
      // residentReader independently expires the SSH lease. Keep only the
      // loopback listener; rebuild the heavy binary responses on demand.
      delete body["room.bin"];
      delete body["snow.bin"];
    }
  }
}, 15000).unref();
