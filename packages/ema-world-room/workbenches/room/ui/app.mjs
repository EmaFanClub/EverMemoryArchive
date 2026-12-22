import { library } from "./library.mjs";
import { HomeNotice, requestHome, visit } from "./home.mjs";
import { paintEvening } from "./evening.mjs";
import { openPackage } from "./packages.mjs";
import { ownerApi } from "./bridge.mjs";

// Room registrations point at shipped, audited code. Never navigate to a
// path from a package. Additional layouts can use independent clients.
const rooms = new Map([["hd0-v1", "./dist/hd0/index.html"]]);
const $ = id => document.getElementById(id);
const owner = ownerApi(location.pathname);
const feedback = message => { $("feedback").textContent = message; };
paintEvening($("evening"));
const files={world:null, partner:null, player:null};
const name=f=>f?.name.replace(/\.ema-(room|avatar)$/i,"");
const selected={actor:"",share:false};
let draft,returnTo,enterAfter=false,loaded=false,loading=false;

function caption(id,text) {
  const node=$(id).querySelector("small");
  node.textContent=text || "";
  node.title=text || "";
}
function highlight(button) {
  for(const item of button.closest(".menu").children) item.toggleAttribute("data-current",item===button);
}
function refresh() {
  $("enter").querySelector("span").textContent=files.world ? "进入房间" : "打开房间";
  $("enter").title=files.world ? name(files.world) : "可同时选择房间包和外观包";
  $("change").hidden=!files.world;
  caption("change",name(files.world));
  caption("looks",name(files.partner));
  caption("list",selected.actor ? $("actor").selectedOptions[0]?.textContent : "");
  state();
  highlight(paired?$("live"):$("enter"));
}
function home(target="enter") {
  $("home").hidden=false;
  $("detail").hidden=true;
  feedback("");
  refresh();
  $(target).focus();
}
function detail(panel,origin) {
  $("done").hidden=false;
  feedback("");
  returnTo=origin;
  $("home").hidden=true;
  $("detail").hidden=false;
  $("skins").hidden=panel!=="skins";
  $("studio").hidden=panel!=="studio";
  $("done").textContent="完成";
}
function renderSkins() {
  caption("setPartner",name(draft.partner)||"选择外观");
  caption("setPlayer",name(draft.player)||"和 EMA 一样");
  $("clear").hidden=!draft.player;
  $("done").hidden=enterAfter && !draft.partner;
  $("done").textContent=enterAfter ? "进入房间" : "完成";
}
function skins(start=false) {
  enterAfter=start;
  draft={partner:files.partner,player:files.player};
  detail("skins",start?"enter":"looks");
  renderSkins();
  $("setPartner").focus();
}
$("looks").onclick=()=>skins();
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
  if(enterAfter && draft.partner) $("done").focus();
}
function receive(batch) {
  if(!batch.length) return;
  if(!$("detail").hidden) {
    if (!$("skins").hidden && batch.length===1) choose(document.activeElement===$("setPlayer")?"player":"partner",batch[0]);
    else feedback("请先返回主菜单");
    return;
  }
  const worlds=batch.filter(f=>/\.ema-room$/i.test(f.name));
  const avatars=batch.filter(f=>/\.ema-avatar$/i.test(f.name));
  if (batch.length!==worlds.length+avatars.length) return feedback("请选择 .ema-room 房间包或 .ema-avatar 外观包");
  if (worlds.length>1 || avatars.length>1) return feedback("一次选一个房间和一份角色外观");
  if(worlds.length) files.world=worlds[0];
  if(avatars.length) files.partner=avatars[0];
  home();
  if (!files.partner) skins(true);
  else if (!files.world) feedback("再选一个房间");
}
$("change").onclick=()=>$("world").click();
for(const id of ["world","partner","player"]) {
  $(id).onchange=()=>{
    const batch=Array.from($(id).files);
    $(id).value="";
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
  if(!$("choices").disabled) receive(Array.from(e.dataTransfer.files));
};

async function actors() {
  if(loading) return;
  loading=true;
  $("actor").hidden=true;
  $("retry").hidden=$("done").hidden=true;
  feedback("读取中…");
  let message="";
  try {
    const list=await owner.list();
    if(list.size) {
      const names=Array.from(list.values());
      for(const [id,label] of list) {
        const duplicate=names.indexOf(label)!==names.lastIndexOf(label);
        $("actor").add(new Option(duplicate ? label+" · "+id : label,id));
      }
      loaded=true;
    } else message="工坊里还没有角色";
  } catch {
    message="工坊连接失败";
  } finally {
    loading=false;
    if(!$("detail").hidden && !$("studio").hidden) {
      $("actor").hidden=$("done").hidden=!loaded;
      $("retry").hidden=loaded;
      feedback(message);
      $(loaded?"actor":"retry").focus();
    }
  }
}
$("list").onclick=()=>{
  detail("studio","list");
  $("actor").value=selected.actor;
  $("share").checked=selected.share;
  $("actions").hidden=!selected.actor;
  $("back").focus();
  if(!loaded) { $("done").hidden=true;return actors(); }
  $("actor").hidden=$("done").hidden=false;
  $("actor").focus();
};
$("retry").onclick=actors;
$("actor").onchange=()=>{
  $("share").checked=false;
  $("actions").hidden=!$("actor").value;
};
$("done").onclick=()=>{
  if(!$("skins").hidden) {
    if(enterAfter && !draft.partner) return;
    Object.assign(files,draft);
    home();
    if(enterAfter) $("setup").requestSubmit();
  } else {
    selected.actor=$("actor").value;
    selected.share=!!selected.actor && $("share").checked;
    home();
  }
};
$("back").onclick=()=>{
  $("actor").value=selected.actor;
  home(returnTo);
};
for(const menu of document.querySelectorAll(".menu")) {
  const items=Array.from(menu.children);
  for(const item of items) {
    item.addEventListener("pointerenter",()=>highlight(item));
    item.addEventListener("focus",()=>highlight(item));
  }
  menu.addEventListener("pointerleave",()=>highlight(items.includes(document.activeElement)?document.activeElement:items.find(x=>!x.hidden)));
}
document.addEventListener("keydown",e=>{
  if (landing.hidden || $("choices").disabled || e.isComposing || e.altKey || e.ctrlKey || e.metaKey) return;
  if(e.key==="Escape" && !$("detail").hidden) {
    e.preventDefault();
    $("back").click();
    return;
  }
  if(e.target.tagName==="SELECT") return;
  if(e.key==="Enter" && e.target===document.body) {
    e.preventDefault();
    if(!$("home").hidden && !e.repeat) $(paired?"live":"enter").click();
    return;
  }
  if(e.key!=="ArrowDown" && e.key!=="ArrowUp") return;
  const items=[...$("choices").querySelectorAll("button,select,input[type=checkbox]")].filter(x=>x.getClientRects().length);
  const current=items.indexOf(document.activeElement===document.body ? $(paired?"live":"enter") : document.activeElement);
  const index=current<0 ? 0 : (current+items.length+(e.key==="ArrowDown"?1:-1))%items.length;
  e.preventDefault();
  items[index]?.focus();
});
let unmount;
function leave(message="") {
  unmount?.();
  unmount=undefined;
  $("landing").hidden=false;
  $("stage").hidden=true;
  $("choices").disabled=false;
  refresh();
  feedback(message||saveNotice);
  $(paired?"live":"enter").focus();
}
$("leave").onclick=()=>leave();
addEventListener("pagehide",()=>{interrupted=true;leave();});
$("setup").onsubmit = async event => {
  event.preventDefault();
  if (unmount || $("choices").disabled || !$("detail").hidden) return;
  if (!files.world) return $("world").click();
  if (!files.partner) return skins(true);
  $("choices").disabled=true;
  const urls = new Map();
  let frame;
  const acquire = Symbol.for("ema.room.acquire");
  try {
    const actor=owner.select(selected.actor,selected.share);
    feedback("正在打开房间…");
    // No fallback on parsing errors. Only a deliberately empty player slot
    // inherits the EMA appearance; an invalid selection must stay visible.
    const world=await openPackage(files.world,"room");
    const partner=await openPackage(files.partner,"avatar");
    const player=files.player ? await openPackage(files.player,"avatar") : null;
    const client=rooms.get(world.adapter);
    if(!client) throw Error("请安装对应的房间适配器");
    saveNotice="";
    try { await installed.install(files); }
    catch { saveNotice="本机空间不足或存储不可用，本次资源未保存"; }
    if(interrupted) return;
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
      delete window[acquire];
      frame.remove();
      for (const url of urls.values()) URL.revokeObjectURL(url);
      urls.clear();
    };
    window[acquire] = caller => {
      if (claimed || caller!==frame.contentWindow) throw Error("无效的房间会话");
      claimed=true;
      delete window[acquire];
      return {world,partner,player,actor,failed:()=>{if(frame.isConnected)leave("房间启动失败，请检查外观包和 WebGL。");}};
    };
    $("landing").hidden=true;
    $("stage").hidden=false;
    frame.src=client;
    $("stage").append(frame);
  } catch (err) {
    leave(err instanceof SyntaxError ? "资源清单损坏" : err.message || "无法读取资源");
  }
};

const installed = library(owner.room + ":" + owner.project);
let paired = false, interrupted = false, saveNotice = "";
function state() {
  $("live").hidden=!paired;
  $("live").querySelector("small").textContent=paired?.label || "";
  $("forget").hidden=!files.world;
  if (paired) $("enter").querySelector("span").textContent = files.world ? "进入本地房间" : "打开其他房间";
}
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
$("live").onclick=()=>startHome();

async function startHome() {
  if (unmount || interrupted) return;
  $("choices").disabled=true;
  feedback("正在回家…");
  try {
    const connection=await requestHome(owner,"open");
    if (interrupted) return;
    if (!connection) throw Error();
    $("landing").hidden=true;
    $("stage").hidden=false;
    unmount=visit($("stage"),connection.url,leave);
  } catch (e) { leave(e instanceof HomeNotice ? e.message : "实况暂时连不上，点「回家」重试"); }
}
async function restore() {
  $("choices").disabled=true;
  let warning="";
  try {
    paired=await requestHome(owner,"status");
  } catch {
    paired={};
    warning="房间入口暂时连不上";
  }
  if(interrupted) return;
  if(paired) {
    refresh();
    if(warning) return leave(warning);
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
    return startHome();
  }
  try { Object.assign(files,await installed.load()); }
  catch { warning="本机资源暂时无法读取"; }
  refresh();
  $("choices").disabled=false;
  if (!interrupted && files.world && files.partner) $("setup").requestSubmit();
  else feedback(warning);
}
addEventListener("pageshow",e=>{ if(e.persisted){interrupted=false;restore();} });
restore();
