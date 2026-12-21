import { residentDevice, liveNow } from "../scene/household-state.mjs";

// Text lives in a foreground DOM close-up, never on a material the resident
// cameras (or an exported scene) can see. No transcript is kept on dismissal.
export function qqScreen(api,name){
  function node(tag,parent,css,text=""){
    const el=document.createElement(tag);
    el.style.cssText=css;
    el.textContent=text;
    parent.append(el);
    return el;
  }
  const chip=node("button",document.body,"position:fixed;z-index:43;background:#10182df2;color:#bdeeff;border:1px solid #92cef96b;border-radius:24px;padding:9px 15px;font:600 14px system-ui;cursor:pointer;transform:translate(-50%,-100%)");
  chip.hidden=true;
  const panel=node("dialog",document.body,"padding:0;color:#eff5ff;background:#101a30;border:1px solid #afcaee66;box-shadow:0 15px 90px #030915aa;overflow:hidden;max-width:93vw;max-height:87vh;font:15px/1.6 system-ui;user-select:text");
  panel.id="resident-qq";
  const top=node("div",panel,"display:flex;align-items:center;gap:14px;padding:13px 18px;background:#1b2944");
  const title=node("strong",top,"flex:1");
  const button="background:none;color:#bdeeff;border:none;cursor:pointer;padding:5px;font:inherit";
  const refresh=node("button",top,button,"刷新"), close=node("button",top,button+";font-size:20px","×");
  close.setAttribute("aria-label","收起 QQ");
  panel.setAttribute("aria-label","QQ 群聊");
  const body=node("div",panel,"padding:16px 21px;overflow:auto;overscroll-behavior:contain;scrollbar-width:thin;box-sizing:border-box");
  const time=new Intl.DateTimeFormat("zh-CN",{month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit"});
  let current,request,scene,expiry,anchor;
  function dismiss(){
    request?.abort();
    request=null;
    body.replaceChildren();
    if(panel.open)panel.close();
  }
  function hide(){
    dismiss();
    chip.hidden=true;
    current=scene=anchor=null;
    clearTimeout(expiry);
  }
  function show(rows){
    body.replaceChildren();
    for(const row of rows){
      const me=row.side==="peer";
      const line=node("div",body,"display:flex;flex-direction:column;margin-bottom:13px;align-items:"+(me?"end":"start"));
      node("small",line,"color:#a9bcd7;margin-bottom:4px",(me?"你":name)+" · "+time.format(row.at));
      node("div",line,"white-space:pre-wrap;overflow-wrap:anywhere;max-width:82%;padding:8px 13px;border-radius:14px;"+(me?"background:#a8e3e2;color:#102335;border-top-right-radius:3px":"background:#263855;border-top-left-radius:3px"),row.text);
    }
    if(!rows.length)body.textContent="还没有可显示的群消息。";
    body.scrollTop=body.scrollHeight;
  }
  async function load(){
    if(!current||document.hidden||!panel.open)return;
    const {via,begin}=current;
    request?.abort();
    const r=request=new AbortController();
    body.textContent="正在读取群消息…";
    const page=await api("qq-screen",{via,begin},r.signal).catch(()=>null);
    if(request!==r||document.hidden||!panel.open)return;
    if(page?.ok&&page.via===via&&page.begin===begin&&Array.isArray(page.rows))show(page.rows);
    else body.textContent="暂时读不到这段会话。";
  }
  chip.onclick=e=>{
    if(!e.isTrusted||!current||document.hidden||panel.open)return;
    const phone=current.via==="phone";
    panel.style.width=phone?"355px":"664px";
    panel.style.borderRadius=phone?"28px":"14px";
    body.style.height=phone?"min(87vh - 72px,590px)":"min(87vh - 72px,420px)";
    title.textContent=name+"的"+(phone?"手机":"电脑")+" · QQ";
    panel.showModal();
    void load();
  };
  refresh.onclick=e=>{if(e.isTrusted)void load()};
  close.onclick=dismiss;
  panel.oncancel=e=>{e.preventDefault();dismiss()};
  panel.onclose=()=>{if(!panel.open)dismiss()};
  for(const type of ["pointerdown","pointerup","click","wheel","keydown"])
    for(const el of [panel,chip])el.addEventListener(type,e=>e.stopPropagation());
  document.addEventListener("visibilitychange",()=>{if(document.hidden)hide()});
  window.addEventListener("pagehide",hide);
  function sync(s,env){
    const d=residentDevice(s);
    if(!d||d.phase==="opening"||document.hidden||env.r.xr?.isPresenting){
      if(current)hide();
      return;
    }
    const phone=d.via==="phone";
    if(scene!==s||current?.begin!==d.begin||current?.via!==d.via){
      hide();
      scene=s;
      chip.textContent=(phone?"手机":"电脑")+" · 查看 QQ";
    }
    if(current?.until!==d.until){
      clearTimeout(expiry);
      expiry=setTimeout(hide,Math.min(32000,d.until-liveNow(s)*1000));
    }
    const posted=current?.phase==="active"&&d.phase==="posted";
    current=d;
    chip.hidden=false;
    if(posted&&panel.open)void load();
    if(!anchor?.parent)anchor=env.scene.getObjectByName(phone?"bedside-phone":"daily.desk");
    const p=anchor?.visible&&anchor.getWorldPosition(env.cam.position.clone()).project(env.cam);
    const on=p&&Math.abs(p.z)<1&&Math.abs(p.x)<1&&Math.abs(p.y)<1;
    chip.style.left=on?Math.max(76,Math.min(innerWidth-76,(1+p.x)*innerWidth/2))+"px":"50%";
    chip.style.top=on?Math.max(98,Math.min(innerHeight-100,(1-p.y)*innerHeight/2-28))+"px":"105px";
  }
  return {sync};
}
