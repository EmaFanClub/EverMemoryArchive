import { openEncounterLink } from "./encounter-link.mjs";
import { residentLabel } from "../scene/label.mjs";
import {homeTitle} from "../scene/household-state.mjs";
import {placeLabel, readHabitat} from "../scene/resident-state.mjs";
import {editions} from "../scene/editions.mjs";
const labels={
  resting:[`${residentLabel}在休息`,"正在看她的独处状态，位置和姿态为房间示意。"],
  reading:[`${residentLabel}在读书`,"只同步阅读状态，书页内容不在这里显示。"],
  browsing:[`${residentLabel}在浏览`,"只同步浏览状态，不会打开或共享你的浏览器。"],
  connecting:[`正在查看${residentLabel}的近况`,"只读取活动，不会叫醒她。"],
  deciding:["正在等她的决定","暂不显示之前的动作。"],
  offline:["暂时连不上独处服务","可以重新连接；不会代她做决定。"],
  stale:["还没有新近况","上次的状态已经过期，等新的记录再显示她。"],
  deferred:["自主决定暂缓","还没有新的有效决定。这里只跟随状态，不会替她选择活动。"],
  auth:[`暂时看不到${residentLabel}的活动`,"独处服务在线，但模型验证未通过。请在 Penguin 检查独处模型的授权。"],
  blocked:["自主决定已暂停","独处服务暂停了请求。房间不会替她行动。"],
  off:["已离开探访",`${residentLabel}的独处服务不受影响。`],
};

export function describe(frame){
  const live=["resting","reading","browsing"].includes(frame?.activity);
  const h=live&&readHabitat(frame.habitat);
  const book=h&&h.hand!==null?editions[h.hand]:null;
  if(h && ((book&&(book.version!==h.version||h.page>book.paper.length))||
    (frame.activity==="reading"&&["shelf","table","night"].includes(h.at))))return describe({status:"stale"});
  const state=live?frame.activity:frame?.status==="deferred"&&frame.reason==="auth"?"auth":
    ["stale","blocked","deciding","connecting","offline","off","deferred"].includes(frame?.status)?frame.status:"stale";
  const online=["ready","blocked","deciding","deferred"].includes(frame?.status)&&state!=="stale";
  let [title,detail]=labels[state];
  if(h){
    const place=placeLabel[h.at];
    if(state==="reading"){
      title=book?`${residentLabel}在读《`+book.title+"》":title;
      detail=place+(book?"　/　第 "+h.page+" 页":"　/　阅读器 · 正文仅她可见");
    }else if(state==="browsing"){
      detail=place+"　/　没有调用你的浏览器";
    }else{
      title=book?`${residentLabel}拿着《`+book.title+"》":`${residentLabel}在`+place+(["shelf","table","night"].includes(h.at)?"":"休息");
      detail=book?place+"　/　书还合着":h.at==="shelf"?"她能看到近处的书名，不必立即挑一本。":"房间正在同步她的独处活动。";
    }
  }
  if(h&&homeTitle(frame.home)){
    title=homeTitle(frame.home);
    const left=frame.home.active[2]-frame.timing?.at-frame.age;
    detail=frame.home.glance?"短暂醒来，放下手机后继续原来的睡眠":left>0?"预计还需 "+(left>90?Math.ceil(left/60)+" 分钟":left+" 秒"):"等待生活服务确认结果";
  }
  if(live&&["deciding","deferred","blocked"].includes(frame.status))detail+=" · "+labels[frame.status][0];
  return {title,detail,activity:live?state:null,
    stamp:online?"独处服务在线 · "+(Number.isInteger(frame.age)&&frame.age>0?frame.age+" 秒前更新":"刚刚更新"):
    state==="off"?"已断开":state==="connecting"?"正在连接":"等待同步"};
}

// A public picture and any private interaction belong to the same connection.
// Losing the private role does not close the public picture or try to reclaim it.
export function observeResident({client,connect=openEncounterLink,observe,connected,disconnected,replaced,receive}) {
  let link, enabled=false;
  function open(){
    if (!enabled || document.hidden || link) return;
    observe?.({status:"connecting"});
    const owner=connect({client,url:"encounter",
      observe(frame){if (owner===link) observe?.(frame);},
      receive(frame){if (owner===link) receive?.(frame);},
      connected(){if (owner===link) connected?.();},
      replaced(){if (owner===link) replaced?.();},
      disconnected(reason){
        if (owner!==link) return;
        link=undefined;
        disconnected?.(reason);
        observe?.({status:"offline"});
      },
    });
    link=owner;
  }
  function close(){
    if (!link) return;
    const old=link;
    link=undefined;
    disconnected?.("closed");
    observe?.({status:"off"});
    void old.close();
  }
  addEventListener("pagehide",close);
  addEventListener("pageshow",open);
  addEventListener("online",open);
  document.addEventListener("visibilitychange",()=>document.hidden?close():open());
  return {
    start(){enabled=true;open();},
    stop(){enabled=false;close();},
    retry(){if (link?.stream===null) close();enabled=true;open();},
    restart(){close();enabled=true;open();},
    get stream(){return link?.stream;},
    send:frame=>link?.send(frame)===true,
  };
}
