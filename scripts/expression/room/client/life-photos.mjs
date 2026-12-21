import {acceptPhotograph,isLocalPhotograph} from "../../../../packages/ema/src/cognition/photo-memory.ts";

// Local to this browser origin and installed resident. No fallback to the
// network, telemetry, session history, caches or transferable room packages.
const limit=24;
function scope(){
  const root=globalThis.document?.documentElement;
  const actor=root?.dataset?.resident;
  if(!root?.hasAttribute?.("data-life-link")||!root.hasAttribute("data-studio-chat")||
     !actor||!/^[a-z][a-z0-9_-]{0,63}$/.test(actor))return;
  return "ema-photos-v1:default_project:hd0:"+actor;
}
function transact(name,write,work){
  return new Promise((resolve,reject)=>{
    const req=indexedDB.open(name,1);
    req.onupgradeneeded=()=>{
      req.result.createObjectStore("settings");
      req.result.createObjectStore("photos",{keyPath:"proof"});
    };
    req.onerror=()=>reject(req.error);
    req.onsuccess=()=>{
      const db=req.result;
      let result;
      try{
        const tx=db.transaction(["settings","photos"],write?"readwrite":"readonly");
        tx.oncomplete=()=>resolve(result);
        tx.onabort=()=>reject(tx.error);
        const settings=tx.objectStore("settings"),photos=tx.objectStore("photos");
        const key=settings.get("enabled");
        key.onsuccess=()=>{
          try{
            if(name!==scope()||document.hidden)return tx.abort();
            work(key.result,settings,photos,value=>{result=value;});
          }catch{tx.abort();}
        };
      }catch(e){reject(e);}
      finally{db.close();}
    };
  });
}

// A permission change cannot reach backwards to already exposed frames.
export function photoLease(){
  const name=scope();
  if(!name||document.hidden)return;
  return transact(name,false,(grant,_s,_p,end)=>end(grant?{name,grant}:null)).catch(()=>null);
}
export async function keepPhotograph(row,receipt){
  const lease=await row.lease;
  if(!lease||lease.name!==scope()||receipt.keepPhoto!==true||document.hidden)return;
  try{
    return await transact(lease.name,true,(grant,_s,photos,end)=>{
      const valid=()=>row.packet&&row.phase==="matched"&&!document.hidden&&scope()===lease.name;
      if(!valid())return;
      const photo=acceptPhotograph({id:row.id,grant:lease.grant,digest:row.verified,
        jpeg:row.packet.part.image_url,capturedAt:row.capturedAt},receipt,grant,Date.now());
      if(!photo)return;
      const seen=photos.getKey(photo.proof);
      seen.onsuccess=()=>{
        if(seen.result)return end("saved");
        const count=photos.count();
        count.onsuccess=()=>{
          if(!valid())return;
          if(count.result>=limit)return end("full");
          photos.add(photo);
          end("saved");
        };
      };
    });
  }catch{return "unavailable";}
}

function node(tag,css,text=""){
  const item=document.createElement(tag);
  item.className=css;item.textContent=text;return item;
}
function button(label,fn){
  const b=node("button","",label);
  b.type="button";b.onclick=fn;return b;
}

// Deliberately no "save this frame" button. Only the observer can choose.
export function showAlbum(host){
  const name=scope();
  let selected,closed=false,seq=0;
  function clear(){seq++;selected=undefined;host.replaceChildren();}
  function visibility(){if(document.hidden)clear();else void draw();}
  async function draw(action){
    const n=++seq;
    if(closed||document.hidden)return;
    if(!name){host.replaceChildren(node("p","vl-empty","连接正式房间后，可为住在这里的她开启本机相册。"));return;}
    try{
      const data=await transact(name,!!action,(grant,settings,photos,end)=>{
        if(action?.toggle){
          if(action.enable)settings.put(grant=crypto.randomUUID(),"enabled");
          else{settings.delete("enabled");grant=undefined;}
        }
        if(action?.forget)photos.delete(action.forget);
        const list=photos.getAll(null,limit);
        list.onsuccess=()=>end({enabled:!!grant,items:list.result.filter(isLocalPhotograph)});
      });
      if(closed||n!==seq||document.hidden||name!==scope())return;
      const photos=data.items.sort((a,b)=>b.capturedAt-a.capturedAt);
      const bar=node("div","vl-bar");
      const toggle=button(data.enabled?"停止珍藏":"开启本机相册",()=>void draw({toggle:true,enable:!data.enabled}));
      bar.append(node("strong","", "她的生活照 · "+photos.length+" / "+limit),toggle);
      const info=node("p","lp-note",data.enabled?
        "她可以挑选以后亲眼看过的画面。照片只在这个浏览器中，关闭后已存照片仍在。":
        "已关闭。开启后由她选照片，只存在这个浏览器，不会补存以前的画面。");
      host.replaceChildren(bar,info);
      if(photos.length===limit)host.append(node("p","lp-note","相册已满。删除旧照后才能珍藏新的照片。"));
      const photo=photos.find(x=>x.proof===selected)??photos[0];
      if(!photo){host.append(node("p","vl-empty","还没有珍藏的瞬间。"));return;}
      const time=x=>new Date(x.capturedAt).toLocaleString("zh-CN",{hour12:false});
      const stage=node("div","vl-stage"),pic=node("img","");
      pic.src=photo.jpeg;pic.draggable=false;pic.alt="过去的视野 · "+time(photo);
      stage.append(pic);
      const meta=node("div","vl-info");
      const forget=button("删除这张",()=>{
        if(globalThis.confirm("从本机相册中永久删除这张照片？"))void draw({forget:photo.proof});
      });
      meta.append(node("time","","拍摄于 "+time(photo)+" · 非实时"),forget);
      const strip=node("div","lp-strip");
      for(const x of photos){
        const link=button("",()=>{selected=x.proof;void draw();});
        link.setAttribute("aria-pressed",String(x===photo));
        const thumb=node("img","");thumb.alt=time(x);thumb.src=x.jpeg;thumb.draggable=false;
        link.append(thumb);strip.append(link);
      }
      host.append(stage,meta,strip);
    }catch{
      if(!closed&&n===seq&&!document.hidden)host.replaceChildren(node("p","vl-empty","本机相册暂时不可用，请检查浏览器的站点存储权限。"));
    }
  }
  document.addEventListener("visibilitychange",visibility);
  void draw();
  return {reload:()=>void draw(),close(){closed=true;document.removeEventListener("visibilitychange",visibility);clear();}};
}
