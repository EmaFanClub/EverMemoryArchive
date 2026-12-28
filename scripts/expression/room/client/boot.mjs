import { createRoomControls } from "./room-controls.mjs";
import { createRoomPatcher } from "./room-patch.mjs";
import { qqScreen } from "./qq-screen.mjs";
import { residentLabel } from "../scene/label.mjs";
import { createFrameRuntime } from "./frame-runtime.mjs";
import {hd0Labels} from "../../../../packages/ema/src/worlds/hd0-actions.ts";
import { arrivalGate, chatState, visitStrip } from "./visit.mjs";
import { audioFor, conversation, readStudioReply, speaker } from "./duplex.mjs";
import { voiceChoice, bindVoice } from "./voice-choice.mjs";
import { installRainHUD } from "./rain-hud.mjs";
import { studioBar } from "./studio-bar.mjs";
import * as T from "three";
import { together } from "./together.mjs";
import { roomFeed } from "./reality.mjs";
import { weatherNames } from "../scene/real-world.mjs";
import { setup } from "./set.mjs";
import { blocks, grid, clear } from "../scene/floor.mjs";
const $ = (s) => document.querySelector(s),
  canvas = $("#room"),
  msg = $("#text"),
  panel = $("#panel"),
  chat = $("#conversation");
const boundary = createFrameRuntime((source, count) => console.warn("HD0: frame fault", source, count));
const mount = globalThis[Symbol.for("ema.room.mount")];
const client = crypto.randomUUID(),
  sceneState = { connected: false, waiting: false };
const now = () => performance.now() / 1000;
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
let env, active, s, config, ready = false, override = false;
let lastToast, lastSpeech, lastTick = 0, rate = 0, frames = 0, measured = 0, drawn = 0, changeCount = 0;
function toast(t, ms = 3150) {
  clearTimeout(lastToast);
  $("#toast").textContent = t;
  $("#toast").hidden = !t;
  if (t) lastToast = setTimeout(() => ($("#toast").hidden = true), ms);
}
function sync(t, ok = true) {
  $("#sync span").textContent = t;
  $("#sync").className = ok ? "ok" : "bad";
}
async function json(url, options, id, onMotion) {
  if (mount && url === "revision") return mount.revision;
  if (mount && options?.method === "POST")
    return mount.api(url, JSON.parse(options.body), options.signal, onMotion);
  if (onMotion) options.headers.Accept="application/x-ndjson";
  const r = await fetch(url, { cache: "no-store", ...options });
  const result = onMotion ? await readStudioReply(r,id,onMotion) : await r.json();
  if (!r.ok) throw Error(result.error || "本地房间没有响应");
  return result;
}
import {deliveryOutbox,deliverTurn} from "../../../../packages/ema/src/turn-delivery.ts";
import { bindEyeAssets, captureEyes, lensBlock } from "./eyes.mjs";
import { residentView as renderResidentEvidence, provideLens, studioTurn, interruptStudioView } from "./resident-view.mjs";
const api = (name, data, signal, onMotion) =>
  json(name, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-snow-live": "1" },
    ...(["reality","resident","book-move","trajectory","contact","house-confirm","house-use","action-outcome"].includes(name) ? { signal: AbortSignal.timeout(name==="contact"?70000:name==="trajectory"?18000:name==="book-move"?15500:7300) } : {}),
    ...(name==="qq-screen"?{signal:AbortSignal.any([signal,AbortSignal.timeout(19000)]),redirect:"error",cache:"no-store"}:{}),
    ...(name === "eye" ? { signal: AbortSignal.timeout(16500), redirect:"error", cache:"no-store" } : {}),
    ...(name === "studio-view" ? { signal: signal ? AbortSignal.any([signal,AbortSignal.timeout(5000)]) : AbortSignal.timeout(5000),
      redirect:"error",cache:"no-store" } : {}),
    ...(["studio-history","studio-receipt"].includes(name)?{signal:AbortSignal.timeout(23000),redirect:"error"}:{}),
    ...(name === "studio-chat" ? { signal: AbortSignal.timeout(130000), redirect: "error" } : {}),
    // An opted-in view can veto the local broker, never supply a weather value.
    body: JSON.stringify({ client, ...data,
      ...(name==="contact"&&data?.op==="near"&&data.ambient===true&&
        document.documentElement.hasAttribute("data-sky-link")&&!document.hidden&&
        !s?.windowPreview&&!s?.rehearsal&&!s?.house?.local&&
        s?.realWorld?.permissions?.weather==="granted"&&s.realWorld.data?.weather?.source==="model"
        ?{allowSky:true}:{}) }),
  }, data?.id, onMotion);
let output, dialogue, strip, waitingInvite, bar, outdated=false;
let echoTimer;
function clearEcho(){
  clearTimeout(echoTimer);
  const bubble=$("#myLine");
  bubble.hidden=true;
  bubble.querySelector("p").textContent="";
}
function echo(words){
  clearEcho();
  if(document.hidden)return;
  const bubble=$("#myLine");
  bubble.querySelector("p").textContent=words;
  const ms=clamp(2300+95*[...words].length,3000,8500);
  bubble.style.setProperty("--linger",ms+"ms");
  bubble.hidden=false;
  echoTimer=setTimeout(clearEcho,ms);
}
document.addEventListener("visibilitychange",()=>{if(document.hidden)clearEcho();});
addEventListener("pagehide",clearEcho);
// Leaving proximity, backgrounding a tab and losing a network connection
// are NOT departure proofs. A reload will invalidate this before any route opens.
addEventListener("pagehide",e=>{
  if(e.persisted||!document.documentElement.hasAttribute("data-life-link")||
    !s?.house||s.house.local||s.rehearsal||!(s.house.revision>=0))return;
  fetch("contact",{method:"POST",keepalive:true,headers:{"Content-Type":"application/json","x-snow-live":"1"},
    body:JSON.stringify({client,op:"gone",depart:true,revision:s.house.revision})}).catch(()=>{});
});
const entry = document.documentElement.hasAttribute("data-visit")
  ? arrivalGate(()=>!!(dialogue?.busy || output?.busy || (!chat.hidden && msg.value.trim()))) : null;
const sharedRoom = mount ? mount.bind(toast, () => ({s,ai:active?.ai}), () => showChat(true))
  : document.documentElement.hasAttribute('data-together') ?
  together(api,toast,()=>({s,ai:active?.ai}), line => {
    if (!document.hidden && dialogue)
      dialogue.remark(line, output.busy || (!!msg.value.trim() && !chat.hidden));
  },entry,boundary) : null;
const studio = !!sharedRoom && document.documentElement.hasAttribute("data-studio-chat");
const deviceScreen=studio&&!mount&&document.documentElement.hasAttribute("data-life-link")?qqScreen(api,residentLabel):null;
if (studio) {
  strip=visitStrip(document,()=>{
    if(dialogue?.busy)return toast("等这条消息送达再回实况");
    $("#restart").click();
    showChat(true);
  });
  $("#talk span").textContent = "说话";
  $("#talk").title = `跟${residentLabel}说话 · 无需先按 E`;
  $("#chatName").textContent = $("#say .who").textContent = residentLabel;
  $("#via").textContent = "文字 · 与 EMA 工坊共用对话";
  $("#sendButton").title = `发给${residentLabel}，保存在工坊对话`;
  msg.placeholder = "说点什么…";
  msg.title = "试试「我去沙发上看书」，坐稳后问她「一起看吗？」。说「停一下」可以结束配合。";
  msg.autocomplete = "off";
  $("#notice").setAttribute("role", "status");
  const info = document.createElement("button");
  info.textContent = "近况";
  info.onclick = sharedRoom.info;
  const toggle = document.createElement("button");
  const pause = document.createElement("button");
  const stop = document.createElement("button");
  toggle.id = "voiceToggle";
  const choice=voiceChoice(mount ? null : document.documentElement.dataset.resident);
  toggle.title = "MiniMax 按量计费 · 只读新回复和她主动说的话。只在此浏览器为她记住开关，不开麦。";
  toggle.setAttribute("aria-pressed", "false");
  toggle.textContent = "语音 · 计费";
  for (const button of [pause, stop]) {
    button.hidden = true;
    button.className = "voiceStop";
    button.onclick = () => { dialogue?.interruptSpeech();output.stop(); active?.ai.softenSpeech?.(s); };
  }
  bar=studioBar(document,toggle,info,pause,!mount&&document.documentElement.dataset.parent?
    {load:q=>api("studio-history",q),name:residentLabel}:undefined);
  bar.echo=echo;
  toggle.setAttribute("aria-label","开启语音，MiniMax 按量计费，在此浏览器记住选择");
  $("#say .who").append(stop);
  $("#conversation .help").textContent = document.documentElement.hasAttribute("data-affection")
    ? "Enter 发送或插话　Shift + Enter 换行　Esc 停止亲近 / 收起　不开麦"
    : "Enter 发送或插话　Shift + Enter 换行　Esc 收起　不开麦";
  output = speaker({
    choice, unsaved:()=>toast("浏览器无法保存语音设置，本页的选择仍有效。"),
    fetchAudio: (id, signal) => audioFor(client, id, signal),
    update({ enabled, wanted, opening, state, error }) {
      toggle.setAttribute("aria-pressed", String(wanted));
      toggle.setAttribute("aria-label",(wanted ? "关闭语音" : "开启语音")+"，MiniMax 按量计费，在此浏览器记住选择");
      toggle.textContent = opening ? "开启中…" : enabled ? "语音已开" : wanted ? "语音待播放" : "语音 · 计费";
      $("#via").textContent = wanted ? "工坊对话 · MiniMax 按量计费" : "文字 · 与 EMA 工坊共用对话";
      for (const button of [pause, stop]) {
        button.hidden = state === "idle";
        button.textContent = state === "loading" ? "取消朗读" : "打断";
      }
      if (error) toast(enabled ? "语音暂不可用，保留文字。未重试。" : wanted ? "浏览器暂停了声音，下一次操作时再尝试开启。" : "声音未开启，请重新点击开启语音。");
    },
  });
  if (mount) toggle.hidden = true;
  else bindVoice(window,choice,output,toggle);
  toggle.onclick = async () => {
    await output.toggle();
    if (output.enabled && choice.read()) toast("已为"+residentLabel+"记住语音开启 · MiniMax 按量计费");
  };
  addEventListener("pagehide", () => {dialogue?.interruptSpeech();output.stop(true);});
}
// The overlay reads the current behavior module, never a second copy of its
// queues. Start in legacy mode if presentation setup fails on this device.
let usingHouse = false;
function useHouse(packet){
  if(["meal","drink","clear","brew","cook","refill"].includes(packet.skill))
    return active.ai.startUse(s,packet,(effect,done)=>writeHouse(effect,true).then(done));
  return writeHouse(packet,false);
}
async function writeHouse({skill,serial,revision,bite},physical) {
  const scene=s, h=s?.house;
  if(usingHouse)return toast("正在确认上一项");
  if(document.hidden||outdated||!h?.objectsGranted||!sharedRoom?.writable(s)||
     h.revision!==revision||h.dwelling?.rev!==serial||!h.dwelling.visitor?.includes(skill))
    return toast("实况已变化 · 请重新选择");
  usingHouse=true;
  try {
    const reply=await api("house-use",{skill,serial,revision,...(bite?{bite}:{})}).catch(()=>null);
    if(scene!==s||document.hidden)return;
    if(reply?.ok===true && reply.serial===serial+1){
      if(physical){
        if(!h.local&&document.documentElement.hasAttribute("data-attune"))h.sampleAfter=performance.now()+2250;
        return reply;
      }
      active.ai.confirmedVisit?.(s,skill);
      if(skill==="drink"&&!h.local){h.sipAt=s.now;delete h.mealAt;}
      if(skill==="meal"&&!h.local){h.mealAt=s.now;delete h.sipAt;}
      // No call to the actor; only bring the next spatial sample forward
      // after the group settles. The writer already owns the object delta.
      if(!h.local&&document.documentElement.hasAttribute("data-attune"))
        h.sampleAfter=performance.now()+2250;
      toast(skill==="meal"?"吃了自己的这份饭":skill==="refill"?"已给她续杯":skill==="drink"?"喝了一口茶":skill==="brew"?"茶泡好了":
        "已同步 · "+hd0Labels[skill]);
    }else if(physical)return reply;else toast(reply?.reason==="busy"?"现在有点忙 · 未执行":reply?.reason==="stale"?
      "物件已变化 · 请重新选择":"未收到确认 · 不会自动重试");
  }finally{usingHouse=false;}
}
let rain;
const roomControls = createRoomControls({
  $, canvas, panel, chat, sharedRoom, studio, output, bar, boundary, api,
  read: () => ({ s, active, env, config, ready, rate, waitingInvite, rain }),
  toast, showChat, ui, clamp, onOverride: () => { override = true; },
});
const { act, controls, clearKeys, focusRoom, togglePanel, switchView, report, input, camera, view } = roomControls;
rain=studio ? boundary.optional("rainHUD",()=>installRainHUD({
  canvas, msg, chat, toast, speak:showChat, focusRoom, clearKeys, resetSize,
  read:()=>({s,active,env,ready,outdated}),
  perform:act, serve:useHouse,
  // Nested orbits can return from a local scene. Never reset an already live
  // visit, including one that was restored while the user held the wheel.
  restoreLive(){ if(s?.house?.local && !outdated) $("#restart").click(); },
  stop(){
    if(s?.itemTrip)return active.ai.endItem(s,"已停下");
    if(s?.house?.affection)active.ai.cancelAffection(s);
    active?.ai.pauseCompany?.(s);
  },
})) : null;
const callHint=$("#call").title;
const feed = roomFeed(api, (frame) => {
  if (s) active?.ai.applyRealWorld?.(s, frame);
});
globalThis[Symbol.for("HD0.realWorld")] = {
  start: () => feed.start(),
  request: (fields) => feed.request(fields),
};
document.addEventListener("visibilitychange", () => {
  if (document.hidden) {if(s?.itemTrip)active.ai.endItem(s);feed.suspend();}
  else feed.start();
});
function ui() {
  const signal = active.ai.windowDisplay ? active.ai.windowDisplay(s) : s.realWorld?.data;
  const badge =
    [
      signal?.weather?.source === "preview" && "预览",
      signal?.time?.time,
      weatherNames[signal?.weather?.condition],
      signal?.outdoor && signal.outdoor.temperature + "°",
    ]
      .filter(Boolean)
      .join(" · ") || "夜雨";
  const title = $("header .id strong");
  if (title.firstChild.nodeValue !== badge + " ") title.firstChild.nodeValue = badge + " ";
  const d = active.ai.description(s, boundary.optional);
  $("#status").textContent = sharedRoom ? d.replaceAll("Astra",residentLabel) : d;
  const contact=sharedRoom?.contact,cool=contact?.cooldown;
  const button=$("#call"),caption=$("#call span");
  const label=contact ? contact.waiting?"同步中…":contact.calling?"等待回应…":
      cool?cool.seconds+" 秒后再叫":`叫${residentLabel}`
    : ["game","return","sit"].includes(s.mode)?"叫 Astra":s.mode==="talk"?"再叫一声":"正在过来";
  if(caption.textContent!==label)caption.textContent=label;
  if(contact){
    const hint=cool?cool.text+" · 按 E 查看上次回应，不重复呼唤":callHint;
    if(button.title!==hint)button.title=hint;
  }
  $("#revision").textContent =
    "版本 " +
    active.seq.slice(0, 8) +
    " · 热更新 " +
    changeCount +
    " 次" +
    (override ? " · 临时参数" : "");
}
function install(next, older = false) {
  if (active?.rig !== next.rig) {
    if (active) env.scene.remove(active.stage);
    env.scene.add(next.stage);
  }
  const keep = active && next.revs["tuning.json"] === active.revs["tuning.json"] && override;
  rain?.reset();
  active = next;
  if (s) boundary.optional("weatherRestore", () => feed.restore());
  if (!keep) config = { ...next.params };
  if (!s) {
    s = next.ai.initial();
    if(sharedRoom){
      next.ai.liveStage(s);
      next.ai.setWorldObjects?.(s,document.documentElement.hasAttribute("data-world-actions"));
      next.ai.setAffection?.(s,document.documentElement.hasAttribute("data-affection"));
    }
    roomControls.resetCamera();
  }
  if (sharedRoom) next.ai.bindVisit?.(s, {compose: rain?.compose, orbit: rain?.orbit, serve: useHouse, toast});
  if (!older) changeCount++;
  if (!keep) override = false;
  boundary.optional("controls", controls);
  boundary.optional("ui", ui);
}
const updater = createRoomPatcher({
  $, read: () => ({ env, active, s }), json, sync, toast, boundary, install, act,
  setOutdated: value => { outdated = value; }, updateTuning: roomControls.updateTuning,
});
const { patch, fallBack } = updater;
function showChat(open) {
  rain?.reset();
  if (!open) waitingInvite?.cancel();
  clearKeys();
  if(sharedRoom && !studio && open){sharedRoom.info();focusRoom();return;}
  chat.hidden = !open;
  $("#dock").hidden = open;
  bar?.show(open);
  if (open) {
    panel.hidden = true;
    msg.focus();
    $("#lines").scrollTop = 1e6;
  } else focusRoom();
}
addEventListener("blur", clearKeys);
document.addEventListener("visibilitychange", () => {
  clearKeys();
  lastTick = 0;
  if (document.hidden) {
    waitingInvite?.cancel();
    output?.stop(true);
    dialogue?.interruptSpeech();
    if (studio) {
      active?.ai.softenSpeech?.(s);
      if(s?.house?.affection)active.ai.cancelAffection(s);
      if (s?.house?.pair?.phase==="joining" || s?.house?.readSeat) active?.ai.endCompany?.(s);
    }
  }
  if (!document.hidden && ready) patch();
});
roomControls.bind();
$("#sync").onclick = () => patch(true);
addEventListener("hashchange", e => {
  if (new URL(e.oldURL).hash === "#debug" && location.hash !== "#debug" && s?.house?.local)
    $("#restart").click();
});
$("#restart").onclick = () => {
  switchView(0);
  const previous=s;
  let kept=false;
  s = active.ai.initial();
  if(sharedRoom){
    active.ai.liveStage(s);
    active.ai.bindVisit?.(s, {compose:rain?.compose, orbit:rain?.orbit, serve:useHouse, toast});
    active.ai.setWorldObjects?.(s,document.documentElement.hasAttribute("data-world-actions"));
    active.ai.setAffection?.(s,document.documentElement.hasAttribute("data-affection"));
    if(previous?.house?.touchStopped)s.house.touchStopped=true;
    if(previous?.house?.local)kept=sharedRoom.restore(previous,s);
    view.welcome=!kept;
  }
  feed.restore();
  roomControls.resetCamera();
  togglePanel(false);
  boundary.optional("ui", ui);
  if (mount) return toast("已回到房间起点");
  toast(kept?"已回到实况 · 保留了你手里的书和页码":sharedRoom?`已退出本机演练，正在同步${residentLabel}的近况`:"站位已重置，聊天和草稿保留");
};
function updateLink(connected) {
  sceneState.connected = connected;
  $("#via").textContent = connected ? "当前开发对话 · 已连接" : "发往这条开发对话 · 可能消耗额度";
}
function log(name, t) {
  const p = document.createElement("p"),
    b = document.createElement("b");
  b.textContent = name;
  if (name === "你") b.className = "self";
  p.append(b, document.createTextNode(t));
  $("#lines").appendChild(p);
  const live=$("#lines").querySelectorAll(":scope > p");
  if(live.length>48)live[0].remove();
  $("#lines").scrollTop = 1e6;
  return p;
}
function notice(t) {
  $("#notice").textContent = t;
}
$("#privacy").onclick = () => $("#confirm").showModal();
$("#no").onclick = () => $("#confirm").close();
function resetSize() {
  msg.style.height = "auto";
  msg.style.height = msg.scrollHeight + "px";
}
msg.oninput = () => {
  waitingInvite?.cancel();
  resetSize();
  output?.typing();
  if (!dialogue?.busy && !sceneState.waiting) notice("");
};
const receipts = new Map();
let polling = false;
async function pollReplies() {
  if (!receipts.size || polling || !sceneState.connected) return;
  polling = true;
  try {
    const r = await api("replies", {});
    for (let x of r.messages) {
      const badge = receipts.get(x.id);
      if (!badge) continue;
      if (x.phase === "working") {
        badge.textContent = "Astra 在回答";
        continue;
      }
      receipts.delete(x.id);
      if (x.phase !== "done") {
        badge.textContent =
          x.phase === "expired" ? "已入队 · 请到原 Chat 查看" : "回答中断 · 没有重发";
        continue;
      }
      badge.textContent = "已回复";
      log("Astra", x.say);
      if (s.mode === "talk") act(x.gesture);
      else if (s.mode !== "game" && s.mode !== "return" && s.mode !== "sit") s.pending = x.gesture;
      $("#say p").textContent = x.say;
      $("#say").hidden = false;
      lastSpeech = now() + clamp(1.5 + x.say.length * 0.155, 3.7, 26);
    }
  } catch {
    notice("暂未取得回复。可到原 Chat 核对，不会重发。");
  } finally {
    polling = false;
  }
}
// This is a Studio turn, not an attention signal or a staged gesture.
// Only a committed message with a bounded scene descriptor may be sent.
 // Never send drafts, pages or camera data; no chat on open, Esc or E.
if (studio) {
  const turns = new Map();
  const mark = (id, text) => {
    const row = turns.get(id);
    if (!row) return;
    row.badge.textContent = text;
    if (!text) row.badge.remove();
  };
  const channel=document.documentElement.dataset.channel;
  let outbox;
  if(channel&&!mount){
    try{outbox=deliveryOutbox(localStorage,channel);}
    catch{try{outbox=deliveryOutbox(sessionStorage,channel);}catch{}}
  }
  const ports={
    async status(id){
      const receipt=await api("studio-receipt",{id});
      // A live motion already proved acceptance. A lost record cannot undo it.
      return turns.get(id)?.early&&receipt?.reason==="missing"?{ok:false,reason:"uncertain"}:receipt;
    },
    sendText:(words,id)=>api("studio-chat",{id,words,confirm:true}),
    available:()=>!document.hidden&&!outdated&&!!s&&sharedRoom.canSend!==false,
    progress(id,state){
      const label={checking:"正在恢复连接 · 核对送达状态",working:"已送到 · 等回复",resending:"确认未送到 · 正在重连发送"}[state];
      if(!turns.get(id)?.early)mark(id,label);
      notice(label);
    }
  };
  dialogue = conversation({
    outbox,onStorageError:()=>notice("还有待确认的消息，或本机存储不可用。这句已留在输入框。"),
    generation: () => output.epoch,
    send: (words, id,turn,onMotion) => {
      if(turn.recovering)return deliverTurn(turn,undefined,ports);
      const row=turns.get(id);
      const ticket=row?.ticket;
      const here=ticket && row.scene===s && sharedRoom.synced(s) && !document.hidden &&
        !s.house.local && (s.house.turn??0)===ticket.epoch;
      if(row?.scene?.house&&(row.scene!==s||document.hidden||outdated))
        return {ok:false,reason:"unsynced"};
      if(ticket&&(s.house.local||s.rehearsal))
        return {ok:false,reason:"unsynced"};
      const fresh=here&&s.house.revision===row.revision;
      if(ticket&&!fresh&&!ticket.view.awareness)return {ok:false,reason:"unsynced"};
      if(ticket&&!fresh){ticket.port.choose(null,()=>false);row.note="场景变化 · 仅聊天";row.ticket=null;}
      const live=fresh&&!mount?()=>!outdated&&row.scene===s&&s.house.revision===row.revision&&
        (s.house.turn??0)===ticket.epoch&&sharedRoom.synced(s):undefined;
      const post=(name,data,signal)=>api(name,data,signal,fresh&&name==="studio-chat"?onMotion:undefined);
      return deliverTurn(turn,()=>studioTurn(post,{ id, words, confirm:true,
        ...(fresh?{room:ticket.view,revision:s.house.revision,...(ticket.view.awareness?{textIfStale:true}:{})}:{}) },s,live),ports);
    },
    interrupt: () => output.stop(),
    play: (line,sync) => output.play(line,sync),
    progress(fraction) {
      const p=$("#say p");
      if(document.hidden||$("#say").hidden)return;
      const range=p.scrollHeight-p.clientHeight;
      if(range>0)p.scrollTop=range*clamp((fraction-.15)/.7,0,1);
      lastSpeech=now()+1.55;
    },
    accepted(turn, queued) {
      interruptStudioView();
      if(turn.recovering){
        const line=log("你",turn.words),badge=document.createElement("small");
        line.turnId=turn.id;
        line.append(badge);
        turns.set(turn.id,{line,badge,words:turn.words,note:"断线后恢复"});
        mark(turn.id,queued?"补充 · 等前一句":"正在找回回复");
        return;
      }
      bar.back();
      const prev = turns.get(turn.id);
      prev?.line.remove();
      const line = log("你", turn.words);
      line.turnId=turn.id;
      const badge = document.createElement("small");
      line.append(badge);
      const fresh = prev ? turn.words.slice(prev.words.length+1) : turn.words;
      bar.echo?.(fresh);
      let ticket;
      if(s?.house && !sharedRoom.synced(s)){
        active.ai.visitorBoundary?.(s,fresh);
        active.ai.softenSpeech?.(s);
      }
      if (!document.hidden && sharedRoom.synced(s)) {
        active.ai.commitVisitor(s,fresh);
        if (!sharedRoom.textOnly) ticket=active.ai.offerTurn(s);
      }
      const note=ticket?"":sharedRoom.textOnly?"前台文字对话":"仅聊天 · 未连接实况";
      turns.set(turn.id, {line,badge,scene:s,ticket,revision:s?.house?.revision,words:turn.words,note});
      mark(turn.id, queued ? "补充 · 等上句确认后一起发" : "发送中");
      msg.value = "";
      resetSize();
      if (!chat.hidden) msg.focus();
    },
    pending(active, id) {
      if (s?.house) s.house.chatPending=active;
      if (active) mark(id, `等${residentLabel}回复`);
      notice("");
      msg.placeholder = active ? "可以接着说…" : "说点什么…";
    },
    reply(line, aside) {
      const row=turns.get(line.id);
      if(aside||!row)return;
      const early=typeof line.say!=="string";
      const live=row.ticket&&row.scene===s&&!outdated&&!document.hidden&&sharedRoom.synced(s)&&!line.sceneChanged;
      if(row.early){
        if(early)return;
        const focus=line.motion?.focus;
        if(live&&!line.recovered&&row.early.epoch!==undefined&&focus&&focus!==row.early.focus)
          active.ai.finishFocus(s,row.ticket,row.early.epoch,focus);
        turns.delete(line.id);
        return;
      }
      if(line.recovered){
        row?.ticket?.port.choose(null,()=>false);
        mark(line.id,line.say?"已找回回复 · 仅文字":"已送达 · 不重放动作");
        turns.delete(line.id);
        return;
      }
      const sameTurn=early&&live&&row.ticket.epoch===(s.house.turn??0);
      const report=!!line.motion?.skill&&document.documentElement?.hasAttribute?.("data-outcomes");
      let sent=false;
      const end=(status,detail)=>{
        if(sent)return;
        if(row&&line.motion?.skill==="sleep_with"&&status!=="rejected"){
          row.badge.textContent="一起睡 · "+({completed:"已就寝",cancelled:"已中断",failed:"未完成"}[status]??"结果未确认");
        }else if(row?.ticket?.view?.goals?.includes(line.motion?.skill))
          row.badge.textContent=hd0Labels[line.motion.skill]+" · "+({completed:"已完成",cancelled:"已中断",failed:"未完成",rejected:"未执行",unconfirmed:"结果未确认"}[status]??"结果未确认");
        sent=true;
        if(!report)return;
        void api("action-outcome",{source:"studio",id:line.id,status,...(detail?{detail}:{})}).catch(()=>{});
      };
      if(live&&row.ticket.trace)row.ticket.trace.onEnd=end;
      const acted=live&&active.ai.answerTurn(s,row.ticket,line.motion,line.id,async id=>{
        const r=await api("house-confirm",{id}).catch(()=>null);
        if(row.scene===s&&!sent)row.badge.textContent=r?.ok&&row.ticket.view.goals?.includes(line.motion?.skill)?"已确认结束原活动 · 等待实况":r?.ok?"生活服务已确认 · 进度见轨迹":
          r?.reason==="busy"?"暂时忙 · 未执行":"没有收到确认 · 不重发";
        return r;
      },waiting=>row.scene===s&&!document.hidden&&!outdated&&(waiting||sharedRoom.synced(s)));
      if(row?.ticket&&!live)row.ticket.port.choose(null,()=>false);
      if(!acted&&(!live||s?.house?.ask?.id!==line.id))end("rejected");
      const skill=line.motion?.skill;
      const label=hd0Labels[skill];
      const ask=s?.house?.ask;
      if(live&&ask&&ask.id===line.id){
        const invitation = skill==="sleep_with"?"一起去睡觉吗？":label || "一起做这件事？";
        mark(line.id,invitation);
        const choose=agree=>()=>{
          if(row.scene!==s||s.house?.ask!==ask)return "邀请已结束";
          const ok=active.ai.confirmCompany(s,agree&&!document.hidden&&sharedRoom.synced(s));
          return !agree ? "已谢绝" : ok ? "已接受" : "现场已变化 · 未执行";
        };
        bar.invite(ask,invitation,[["一起",choose(true)],["先不了",choose(false)]],row.badge);
      }else if(live&&acted&&skill==="sleep_with"&&line.motion.reply==="request"){
        mark(line.id,row.ticket.view.goals?.includes(skill)?"准备结束手头的事 · 一起去睡觉":"已接受 · 一起去睡觉");
      }else if(live&&line.motion?.cancelGoal)mark(line.id,acted?"已停下":"原动作已结束");
      else if(live&&line.motion?.answer)mark(line.id,acted?"已接受邀请":line.motion.answer==="decline"?"邀请已结束":"现场已变化 · 未执行");
      else if(!line.say&&(!live||!line.motion))mark(line.id,"已送达");
      else mark(line.id,row?.note||(!live?"现场已变化 · 仅聊天":!skill?({stay:"边做边聊",glance:"看一眼",listen:"边做边听"}[line.motion?.focus]||"仅回复 · 未选动作"):
        acted?`${residentLabel}选了「`+label+"」":(row.ticket.trace?.blocked||"现场已变化")+" · 未执行"));
      if(early)row.early={focus:line.motion?.focus,epoch:sameTurn?s.house.turn:undefined};
      else turns.delete(line.id);
    },
    speak(name, text, textOnly) {
      log(name,text);
      if (textOnly || document.hidden) return false;
      $("#say p").textContent = text;
      $("#say").hidden = false;
      $("#say").scrollTop = $("#say p").scrollTop = 0;
      lastSpeech = now() + clamp(1.5 + text.length * 0.155, 3.7, 26);
    },
    failed(turn, reason, next) {
      const reasonText=({
        unsynced:"实况不同步 · 未发送",unavailable:"当前动作不适合 · 未发送",
        failed:"这次处理没有完成 · 未收到回复",conflict:"消息编号冲突 · 未重发",
        retired:"原对话已清除 · 未重发",uncertain:"处理曾中断，无法确认结果 · 未重发",
        stale:"离线超过 15 分钟 · 未发送",invalid:"消息格式不符 · 未发送"
      })[reason]??"未能确认送达 · 已保留文字";
      const retain=(t,label)=>{
        const row=turns.get(t.id);
        if(!row?.early){
          mark(t.id,label);
          row?.ticket?.port.choose(null,()=>false);
        }
        if(row){
          const button=document.createElement("button");
          button.type="button";
          button.textContent="取回文字";
          button.onclick=()=>{
            if(msg.value&&msg.value!==t.words)return notice("先保留正在输入的内容，再取回这句。");
            msg.value=t.words;resetSize();msg.focus();
          };
          row.line.append(button);
        }
        turns.delete(t.id);
      };
      retain(turn,reasonText);
      if(next)retain(next,"前一条未完成 · 补充未发送");
      if(!msg.value)msg.value=turn.words;
      notice(reasonText);
      if (!chat.hidden) resetSize();
    },
  });
}
function submitStudio() {
  if (sharedRoom.canSend === false) return notice("当前只看房间；请返回入口选择要对话的 EMA。未发送。");
  if (!msg.value.trim()) return msg.focus();
  // Hold a submitted message across initial sync, independent of phrasing.
  // Safety stops always run now, even when transport/backpressure blocks chat.
  const stop=active?.ai?.stopWords?.(msg.value);
  if(stop&&s?.house){
    waitingInvite?.cancel();
    active.ai.visitorBoundary?.(s,msg.value);
    active.ai.pauseCompany?.(s);
  }
  if(!stop&&s?.house&&!s.house.local&&!s.rehearsal){
    if (waitingInvite) return;
    if (outdated) return notice("入口已更新 · 这句未发出，请刷新房间后再发。");

    if (!sharedRoom.synced(s) && (s.house.revision<0||!s.house.dwelling)) {
      const scene=s, epoch=s.house.turn, draft=msg.value, until=performance.now()+9000;
      const hold=waitingInvite={cancel:()=>finish("已取消等待 · 消息未发送。")};
      function finish(reason) {
        if (waitingInvite!==hold) return;
        waitingInvite=null;
        if (reason) notice(reason);
      }
      function poll() {
        if(waitingInvite!==hold)return;
        if(scene!==s || document.hidden || chat.hidden || msg.value!==draft ||
           s.house?.turn!==epoch || s.house?.local || s.rehearsal || outdated)
          return hold.cancel();
        if(performance.now()>=until)return finish("没能同步实况 · 消息未发送，草稿已保留。");
        if(!sharedRoom.synced(s))return setTimeout(poll,100);
        finish();
        submitStudio();
      }
      notice("正在同步房间 · 同步后只发一次，Esc 可取消。");
      setTimeout(poll,100);
      return;
    }
  }
  if (!dialogue.submit(msg.value)) {
    // A full queue can reject a message, never the local stop.
    if (s?.house?.affection) active.ai.visitorBoundary?.(s,msg.value);
    notice("补充合计不能超过 480 字，已保留草稿。");
  }
}
async function submit() {
  if (sharedRoom) return studio ? submitStudio() : undefined;
  if (sceneState.waiting) return;
  const before = msg.value,
    words = before.trim();
  if (!words) {
    msg.focus();
    return;
  }
  sceneState.waiting = true;
  $("#sendButton").disabled = true;
  const id = crypto.randomUUID();
  try {
    if (!sceneState.connected) {
      notice("连接本机 Astra…");
      const link = await api("connect", { confirm: true });
      if (!link.connected) throw Error("没有连上，未发送。");
      updateLink(true);
    }
    notice("正在提交…");
    const ack = await api("ask", { confirm: true, words, id });
    if (!ack.queued || ack.id !== id) throw Error("回执未确认，请核对原 Chat。");
    const line = log("你", words),
      badge = document.createElement("small");
    badge.textContent = "已进入原 Chat 队列 · 等待 Astra";
    line.append(badge);
    receipts.set(id, badge);
    $("#lines").scrollTop = 1e6;
    if (msg.value === before) {
      msg.value = "";
      resetSize();
    }
    if (s.mode === "game") act("come");
    notice("");
    pollReplies();
  } catch (e) {
    notice(
      (/^[\u4e00-\u9fff]/.test(e.message) ? e.message : "本机服务未响应，请检查原 Chat。") +
        " 已保留草稿，未自动重发。",
    );
    try {
      updateLink((await api("status", {})).connected);
    } catch {
      updateLink(false);
    }
  } finally {
    sceneState.waiting = false;
    $("#sendButton").disabled = false;
    if (!chat.hidden && !document.hidden) msg.focus();
  }
}
$("#sendButton").onclick = submit;
msg.onkeydown = (e) => {
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
    e.preventDefault();
    if ((studio || !sceneState.waiting) && !e.repeat) submit();
  }
};
function resize() {
  const scale = Math.min(devicePixelRatio, 1.4, Math.sqrt(1600000 / (innerWidth * innerHeight)));
  env.r.setSize(Math.floor(innerWidth * scale), Math.floor(innerHeight * scale), false);
  env.cam.aspect = innerWidth / innerHeight;
  env.cam.updateProjectionMatrix();
}
function render(dt) {
  const k = input();
  const subtitle = now() < lastSpeech || output?.busy;
  boundary.run(s, {
    sync: () => sharedRoom?.tick(),
    hud() {
      if (strip && !chat.hidden) strip(chatState(s,sharedRoom.synced(s),outdated));
      bar?.sync(s?.house?.ask);
      rain?.sync(s?.house);
      if (!subtitle && (!studio || chat.hidden)) $("#say").hidden = true;
    },
    advance() {
      if (k.x || k.z || s.house?.local || s.places?.active>=0 || s.places?.roles[0]?.seat) view.welcome=false;
      s.thinking = !sharedRoom && (sceneState.waiting ||
        [...receipts.values()].some((b) => b.textContent === "Astra 在回答"));
      if (output) s.roomVoice = boundary.optional("voice", () => output.mouth(), 0);
      s.speaking = !sharedRoom && subtitle;
      for (let left = dt; left > 0.00001; left -= 1 / 60)
        active.ai.step(s, k, config, Math.min(left, 1 / 60));
      if (s.mode === "talk" && s.pending) {
        act(s.pending);
        s.pending = null;
      }
    },
    project: () => active.ai.homePose?.(s) ?? s,
    pose: frame => active.rig.driveLive(frame, config),
    scenery(shot) {
      for (let j = 0; j < 2; j++)
        for (let n = 0; n < 3; n++) {
          const piece = env.shade[j][n],
            p = active.rig.rigs[j].pos(n ? (n === 1 ? "FootL" : "FootR") : "Hips");
          const y = p.z < -5.5 && p.x > 4.54 ? -0.114 : 0.016;
          piece.position.set(p.x, y, p.z);
          piece.scale.set(n ? 0.22 : 0.52, n ? 0.21 : 0.46, 1);
          piece.material.opacity = n ? 0.6 * clamp(1 - (p.y - y - 0.06) * 5, 0, 1) : 0.55;
        }
      env.chair.rotation.y = shot.swivel;
      if (!(drawn % 3)) env.game((s.game % 25.9) + 0.04);
    },
    weather() {
      boundary.optional("weatherFeed", () => feed.tick());
      env.hd0.tick(s.now, active.ai.windowDisplay ? active.ai.windowDisplay(s) : s.realWorld?.data);
    },
    camera: () => camera(dt),
    paint() {
      env.r.render(env.scene, env.cam);
      if (env.r.getContext().isContextLost()) return false;
      // Only the foreground live scene can expose a vision ticket. Never the player's canvas.
      if(deviceScreen)boundary.optional("qq-screen",()=>deviceScreen.sync(sharedRoom.synced(s)?s:null,env));
      if(sharedRoom)boundary.optional("eyes",()=>renderResidentEvidence({T,env,active,s},scene=>sharedRoom.synced(scene),captureEyes,api));
      drawn++;
      return true;
    },
    receipt: id => sharedRoom?.contact.rendered(id),
    ui() {
      if (drawn % 5 === 0 || drawn === 1) ui();
    },
    fallback: fallBack,
  });
}
// A paired workbench must not display the idle lab pose as a live activity
// while waiting for the first snapshot. The normal feed handles reconnection.
let waitingSince=0;
function reveal() {
  ready = true;
  $("#loading").hidden = true;
  rain?.intro();
  focusRoom();
}
function loop(ms) {
  requestAnimationFrame(loop);
  if (!active || document.hidden) return;
  if (lastTick && ms - lastTick < 1000 / config.fps - 1.2) return;
  const dt = clamp(lastTick ? (ms - lastTick) / 1000 : 0.017, 0.0001, 0.072);
  lastTick = ms;
  boundary.optional("frame", () => render(dt));
  if (!ready && waitingSince) {
    if (s?.house?.revision>=0 && !s.house.local) reveal();
    else if (ms-waitingSince>10000) {
      $("#loading p").textContent="还没连上，正在重试…";
      waitingSince=Infinity;
    }
  }
  if (ms - measured >= 1000) {
    rate = (frames * 1000) / (ms - measured);
    frames = 0;
    measured = ms;
    boundary.optional("metrics", () => { if (!panel.hidden) $("#metrics").textContent = report(); });
  }
  frames++;
}
async function main() {
  env = await setup(canvas, mount);
  bindEyeAssets(env);
  provideLens(scene=>scene===s && !lensBlock(env,active,scene));
  await patch(true);
  resize();
  addEventListener("resize", resize);
  boundary.optional("weatherStart", () => feed.start());
  boundary.optional("initial", () => render(0.016));
  if (document.documentElement.dataset.parent && sharedRoom && !(s?.house?.revision>=0)) {
    waitingSince=performance.now();
    $("#loading p").textContent="正在同步房间…";
  } else reveal();
  window.snowStatus = () => ({
    rev: active.seq,
    mode: s.mode,
    cue: s.cue,
    called: s.called,
    now: s.now,
    game: s.game,
    p: { ...s.p },
    a: { ...s.a },
    ...roomControls.cameraState(),
    view: view.mode,
    cam: env.cam.position.toArray(),
    pan: view.pan.toArray(),
    fov: env.cam.fov,
    feet: active.rig.rigs.map((r) => [r.pos("FootL").toArray(), r.pos("FootR").toArray()]),
    changes: changeCount,
    frames: drawn,
    faults: boundary.status(),
    motion: active.rig.motionStatus?.(),
    connected: sceneState.connected,
    rig: active.rig.actors.length,
    speed: config.speed,
    hold: updater.held,
  });
  if(!sharedRoom)api("status", {})
    .then((m) => {
      updateLink(m.connected);
      if (!m.configured) notice("没有可用的会话绑定，仍可在原 Chat 讨论。");
    })
    .catch(() => notice("聊天状态未确认。"));
  requestAnimationFrame(loop);
  if(studio&&!mount){
    const resume=()=>{if(!document.hidden&&sharedRoom.canSend!==false)dialogue?.resume();};
    if(document.hidden)document.addEventListener("visibilitychange",resume,{once:true});
    else resume();
  }
  if (!mount) setInterval(() => patch(), 1950);
  if (mount) return;
  setInterval(pollReplies, 2400);
  setInterval(async () => {
    if (!sceneState.connected || sceneState.waiting) return;
    try {
      const check = await api("status", {});
      if (sceneState.connected && !check.connected && !sceneState.waiting) {
        updateLink(false);
        notice("连接已断开。重新连接不会自动发送。");
      }
    } catch {}
  }, 25000);
  addEventListener("pagehide", () => {
    if (!sceneState.connected || sceneState.waiting) return;
    updateLink(false);
    fetch("disconnect", {
      method: "POST",
      keepalive: true,
      headers: { "Content-Type": "application/json", "x-snow-live": "1" },
      body: JSON.stringify({ client }),
    }).catch(() => {});
  });
}
function notifyParent(message) {
  const origin=document.documentElement.dataset.parent;
  if (origin && window.parent!==window) window.parent.postMessage(message,origin);
}
main().then(()=>notifyParent("ema-room-ready")).catch((e) => {
  notifyParent("ema-room-failed");
  $("#loading p").textContent = "房间启动失败。请检查本机模型、WebGL 和启动窗口。";
  mount?.failed?.();
  console.error(e);
});
