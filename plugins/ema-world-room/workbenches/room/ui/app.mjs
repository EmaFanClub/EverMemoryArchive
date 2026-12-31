import { library } from "./library.mjs";
import { HomeNotice, requestHome, visit } from "./home.mjs";
import { paintEvening } from "./evening.mjs";
import { contents, openPackage } from "../../../runtime/contracts/assets.mjs";
import { ownerApi } from "./bridge.mjs";

// Room registrations point at shipped, audited code. Never navigate to a
// path from a package. Additional layouts can use independent clients.
const rooms = new Map([["hd0-v1", "./dist/hd0/index.html"]]);
const $ = id => document.getElementById(id);
const owner = ownerApi(location.pathname);
let at = location.hash.slice(1), revision = 0;
const feedback = message => { $("feedback").textContent = message; };
paintEvening($("evening"));
$("author").href=__HD0_SOURCE__;
$("author").onclick=()=>feedback("在 BOOTH 确认作者条款，下载后回到这里导入原文件。");
const files={world:null, partner:null, player:null};
const name=f=>f?.name.replace(/\.ema-(room|avatar)$/i,"");
const selected={actor:"",share:false};
let draft,loaded=false,loading=false;
const imported=()=>files.world || files.partner || files.player;
const appearance=file=>name(file)||"星猫（内置）";

async function openSlot(file, kind) {
  if (file) return openPackage(file, kind);
  const { starter } = await import("../../../tools/starter.ts");
  const { adapter, files } = starter(kind);
  return contents({ kind, id:"star", adapter }, files);
}

async function openHD0(source) {
  const folder=Array.isArray(source);
  try {
    const { acquireHD0, acquireHD0Folder }=await import("../../../../ema-world-room-hd0/src/acquire.ts");
    const blocks=folder ? await acquireHD0Folder(source) : await acquireHD0(source);
    return contents({kind:"room",id:"hd0",adapter:"hd0-v1"},blocks);
  } catch {
    if(folder) throw Error("请选择完整的 HD0 文件夹，不要选择上层 Assets。");
    throw Error("无法打开 HD0，请选择作者提供的原始 ZIP 或 .unitypackage 文件。");
  }
}

function caption(id,text) {
  const node=$(id).querySelector("small");
  node.textContent=text || "";
  node.title=text || "";
}
function highlight(button) {
  for(const item of button.closest(".menu").children) item.toggleAttribute("data-current",item===button);
}
function refresh() {
  $("live").hidden=!paired;
  caption("live",paired?.label);
  $("enter").textContent=files.world ? (paired ? "进入本地房间" : "进入房间") : "体验示例房间";
  $("change").querySelector("span").textContent=files.world ? "换房间" : "从本机导入";
  caption("change",name(files.world)||"ZIP / .unitypackage");
  caption("looks",appearance(files.partner));
  caption("list",selected.actor ? $("actor").selectedOptions[0]?.textContent : "");
  $("forget").hidden=!imported();
  highlight(paired?$("live"):$("enter"));
}
function home(target="enter") {
  $("home").hidden=false;
  $("detail").hidden=true;
  feedback("");
  refresh();
  $(target).focus();
}
function renderSkins() {
  caption("setPartner",appearance(draft.partner));
  caption("setPlayer",name(draft.player)||"和 EMA 一样");
  $("clear").hidden=!draft.player;
}
$("looks").onclick=()=>{
  draft={partner:files.partner,player:files.player};
  feedback("");
  $("home").hidden=true;
  $("detail").hidden=false;
  renderSkins();
  $("setPartner").focus();
};
$("setPartner").onclick=()=>$("partner").click();
$("setPlayer").onclick=()=>$("player").click();
$("clear").onclick=()=>{
  draft.player=null;
  renderSkins();
  $("setPlayer").focus();
};
function choose(id,f) {
  if (!/\.ema-avatar$/i.test(f.name)) return feedback("请选择 .ema-avatar 外观包");
  draft[id]=f;
  renderSkins();
  feedback("");
}
function receive(batch) {
  if(!batch.length || at || $("choices").disabled) return;
  if(!$("detail").hidden) {
    if (batch.length===1) choose(document.activeElement===$("setPlayer")?"player":"partner",batch[0]);
    else feedback("请先返回主菜单");
    return;
  }
  const worlds=batch.filter(f=>/\.(?:zip|unitypackage|ema-room)$/i.test(f.name));
  const avatars=batch.filter(f=>/\.ema-avatar$/i.test(f.name));
  if (batch.length!==worlds.length+avatars.length) return feedback("请选择 HD0 原始 ZIP、.unitypackage、.ema-room 或 .ema-avatar");
  if (worlds.length>1 || avatars.length>1) return feedback("一次选一个房间和一份角色外观");
  // Originals belong only to this visit, never to the installed slots.
  if(worlds.length && !/\.ema-room$/i.test(worlds[0].name)) return enter(worlds[0],avatars[0]);
  if(worlds.length) files.world=worlds[0];
  if(avatars.length) files.partner=avatars[0];
  home();
}
$("change").onclick=()=>$("world").click();
$("openFolder").hidden=!("webkitdirectory" in $("folder"));
$("openFolder").onclick=()=>$("folder").click();
for(const id of ["world","folder","partner","player"]) {
  $(id).onchange=()=>{
    const batch=Array.from($(id).files);
    $(id).value="";
    if(id==="folder") return batch.length && enter(batch);
    if(id==="world") receive(batch);
    else if(batch.length) choose(id,batch[0]);
  };
}
const landing=$("landing");
landing.ondragover=e=>{
  e.preventDefault();
  if (!$("choices").disabled) landing.toggleAttribute("data-drag",true);
};
landing.ondragleave=e=>{
  if (!landing.contains(e.relatedTarget)) landing.removeAttribute("data-drag");
};
landing.ondrop=e=>{
  e.preventDefault();
  landing.removeAttribute("data-drag");
  if(!at && !$("choices").disabled) receive(Array.from(e.dataTransfer.files));
};

async function actors() {
  if(loading) return;
  loading=true;
  $("actor").hidden=true;
  $("retry").hidden=$("pickActor").hidden=true;
  $("actorStatus").textContent="正在读取伙伴…";
  let message="";
  try {
    const list=await owner.list();
    if(list.size) {
      const names=Array.from(list.values());
      for(const [id,label] of list) {
        const duplicate=names.indexOf(label)!==names.lastIndexOf(label);
        $("actor").add(new Option(duplicate ? label+" · "+id : label,id));
      }
      $("actor").size=Math.min(list.size+1,5);
      loaded=true;
    } else message="还没有伙伴。请先到 EMA Studio 创建伙伴，再回来重新加载。";
  } catch {
    message="无法连接 EMA Studio。请检查 Penguin 和 EMA Studio 是否已启动，再重新加载。";
  } finally {
    loading=false;
    $("actor").hidden=$("pickActor").hidden=!loaded;
    $("retry").hidden=loaded;
    $("actorStatus").textContent=message;
    if($("studio").open) $(loaded?"actor":"retry").focus();
  }
}
function chooseActor(apply) {
  $("actor").value=selected.actor;
  $("share").checked=selected.share;
  $("share").disabled=!selected.actor;
  $("pickActor").onclick=()=>{
    selected.actor=$("actor").value;
    selected.share=!!selected.actor && $("share").checked;
    $("studio").close();
    apply();
  };
  if(!loaded) actors();
  $("studio").showModal();
}
$("list").onclick=()=>chooseActor(refresh);
$("cancelActor").onclick=()=>$("studio").close();
$("studio").onclose=()=>{
  $("actor").value=selected.actor;
  $("pickActor").onclick=null;
};
$("retry").onclick=actors;
$("actor").onchange=()=>{
  $("share").checked=false;
  $("share").disabled=!$("actor").value;
};
$("done").onclick=()=>{
  Object.assign(files,draft);
  home();
};
$("back").onclick=()=>home("looks");
for(const menu of document.querySelectorAll(".menu")) {
  const items=Array.from(menu.children);
  for(const item of items) {
    item.addEventListener("pointerenter",()=>highlight(item));
    item.addEventListener("focus",()=>highlight(item));
  }
  menu.addEventListener("pointerleave",()=>highlight(items.includes(document.activeElement)?document.activeElement:items.find(x=>!x.hidden)));
}
document.addEventListener("keydown",e=>{
  if (landing.hidden || $("studio").open || $("choices").disabled || e.isComposing || e.altKey || e.ctrlKey || e.metaKey) return;
  if(e.key==="Escape" && !$("detail").hidden) {
    e.preventDefault();
    $("back").click();
    return;
  }
  if(e.target.tagName==="SELECT") return;
  if(e.key==="Enter" && e.target===document.body) {
    e.preventDefault();
    if(!e.repeat && (at || !$("home").hidden)) $(at?"retryHome":paired?"live":"enter").click();
    return;
  }
  if(e.key!=="ArrowDown" && e.key!=="ArrowUp") return;
  const items=[...$("choices").querySelectorAll("button,a[href],select,input[type=checkbox]")].filter(x=>x.getClientRects().length);
  const current=items.indexOf(document.activeElement===document.body ? $(paired?"live":"enter") : document.activeElement);
  const index=current<0 ? 0 : (current+items.length+(e.key==="ArrowDown"?1:-1))%items.length;
  e.preventDefault();
  items[index]?.focus();
});
// Park unsent text in this workbench only. The unaddressed slot uses undefined.
const chatDrafts=new Map();
let unmount;
function leave(message="") {
  unmount?.();
  unmount=undefined;
  $("preview").hidden=true;
  $("landing").hidden=false;
  $("stage").hidden=true;
  $("choices").disabled=false;
  refresh();
  feedback(message||saveNotice);
  $(at?"retryHome":paired?"live":"enter").focus();
}
$("leave").onclick=()=>leave();
addEventListener("pagehide",()=>{interrupted=true;leave();});
$("setup").onsubmit = event => {
  event.preventDefault();
  return enter();
};
async function enter(original,companion=files.partner) {
  if (at || unmount || $("choices").disabled || !$("detail").hidden) return;
  const current=revision;
  $("choices").disabled=true;
  const urls = new Map();
  let frame;
  const acquire = Symbol.for("ema.room.acquire");
  try {
    let actor=owner.select(selected.actor,selected.share);
    let composer;
    function saveDraft() {
      if(composer?.value) chatDrafts.set(actor?.id,composer.value);
    }
    function switchDraft(id) {
      const words=chatDrafts.get(id);
      if(!words) return;
      saveDraft();
      composer.value=words;
      chatDrafts.delete(id);
    }
    feedback(original ? "正在本机打开 HD0，退出后不保存…" : "正在打开房间…");
    // Empty slots use the built-in assets. Invalid imports still surface their original error.
    const world=original ? await openHD0(original) : await openSlot(files.world,"room");
    if(interrupted || current!==revision) return;
    const partner=await openSlot(companion,"avatar");
    const player=files.player ? await openSlot(files.player,"avatar") : null;
    const client=rooms.get(world.adapter);
    if(!client) throw Error("请安装对应的房间适配器");
    saveNotice="";
    try { if(!original && imported()) await installed.install(files); }
    catch { saveNotice="本机空间不足或存储不可用，本次资源未保存"; }
    if(interrupted || current!==revision) return;
    world.texture = name => {
      if (!name.startsWith("tex/") || !world.files.has(name)) throw Error("未打包的贴图");
      if (!urls.has(name)) urls.set(name,URL.createObjectURL(new Blob([world.files.get(name)],{type:"image/png"})));
      return urls.get(name);
    };
    frame=document.createElement("iframe");
    frame.title="EMA 房间";
    frame.allow="fullscreen";
    frame.referrerPolicy="no-referrer";
    let claimed=false;
    const timer=setTimeout(()=>{if(!claimed)leave("房间加载超时");},20000);
    unmount=()=>{
      clearTimeout(timer);
      saveDraft();
      $("connect").hidden=true;
      $("connect").onclick=null;
      delete window[acquire];
      frame.remove();
      for (const url of urls.values()) URL.revokeObjectURL(url);
      urls.clear();
    };
    function bindChat(input,open) {
      composer=input;
      switchDraft(actor?.id);
      const button=$("connect");
      const label=()=>{ button.title=button.textContent=actor ? "聊天 · "+actor.name : "只看房间 · 选择对话伙伴"; };
      const call=()=>actor ? open() : chooseActor(()=>{
        const next=owner.select(selected.actor,selected.share);
        if(!next) return;
        switchDraft(next.id);
        actor=next;
        label();
        open(actor.name);
      });
      label();
      button.hidden=false;
      button.onclick=call;
      return call;
    }
    window[acquire] = caller => {
      if (claimed || caller!==frame.contentWindow) throw Error("无效的房间会话");
      claimed=true;
      delete window[acquire];
      return {world,partner,player,get actor(){return actor;},bindChat,failed:()=>{if(frame.isConnected)leave("房间启动失败，请检查外观包和 WebGL。");}};
    };
    $("landing").hidden=true;
    $("preview").hidden=!original;
    $("stage").hidden=false;
    frame.src=client;
    $("stage").append(frame);
  } catch (err) {
    if(!interrupted && current===revision) leave(err instanceof SyntaxError ? "资源清单损坏" : err.message || "无法读取资源");
  }
}

const installed = library(owner.room + ":" + owner.project);
let paired = false, interrupted = false, saveNotice = "";
$("forget").onclick=async()=>{
  if(!confirm("移除已保存的房间与外观副本？")) return;
  $("choices").disabled=true;
  try {
    await installed.clear();
    files.world=files.partner=files.player=null;
    draft=null;
    home();
  } catch { feedback("未能移除本机资源"); }
  finally { $("choices").disabled=false; }
};
$("live").onclick=$("retryHome").onclick=()=>startHome();

async function startHome() {
  if (unmount || interrupted) return;
  const current=revision;
  $("choices").disabled=true;
  feedback("正在回家…");
  try {
    const connection=await requestHome(owner,"open",at);
    if (interrupted || current!==revision) return;
    if (!connection) throw Error();
    $("landing").hidden=true;
    $("stage").hidden=false;
    unmount=visit($("stage"),connection.url,leave);
  } catch (e) {
    if(current===revision) leave(e instanceof HomeNotice ? e.message : "实况暂时连不上，请重试。");
  }
}
async function restore(auto=true) {
  const current=++revision;
  $("choices").disabled=true;
  $("home").hidden=!!at;
  $("destination").hidden=!at;
  $("detail").hidden=true;
  let warning="";
  try {
    const result=at ? null : await requestHome(owner,"status");
    if(current!==revision) return;
    paired=result;
  } catch {
    if(current!==revision) return;
    paired={};
    warning="房间入口暂时连不上";
  }
  if(interrupted) return;
  if(paired || at) {
    refresh();
    if(warning || !auto) return leave(warning);
    // Preloaded/background workbenches are not visits.
    if (document.hidden) await new Promise(resolve=>{
      function show() {
        if (!document.hidden) {
          removeEventListener("visibilitychange",show);
          resolve();
        }
      }
      addEventListener("visibilitychange",show);
    });
    if(current===revision) return startHome();
    return;
  }
  try { Object.assign(files,await installed.load()); }
  catch { warning="本机资源暂时无法读取"; }
  if(current!==revision) return;
  refresh();
  $("choices").disabled=false;
  if (auto && !interrupted && imported()) $("setup").requestSubmit();
  else feedback(warning);
}
// Penguin starts an iframe with #<at> and reuses it with a same-origin
// location message. A failed directed visit never restores a local scene.
function navigate(location) {
  if ($("studio").open) $("studio").close();
  leave();
  at=location;
  restore(!!at);
}
addEventListener("message",e=>{
  if(parent===window || e.source!==parent || e.origin!==location.origin ||
     e.data?.type!=="penguin:location" || typeof e.data.at!=="string" || !e.data.at) return;
  navigate(e.data.at==="/"?"":e.data.at);
});
$("roomMenu").onclick=()=>{
  navigate("");
  if(parent!==window) parent.postMessage({type:"penguin:location",at:"/"},location.origin);
};
addEventListener("pageshow",e=>{ if(e.persisted){interrupted=false;restore();} });
restore();
