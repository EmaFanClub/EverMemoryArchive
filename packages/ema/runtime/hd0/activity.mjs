import { Book, habitat as h, node, LIST, recent } from "./reading.mjs";
import * as d from "./dwelling.mjs";
import * as device from "./device.mjs";
import { hd0Fixture, hd0SkillObject } from "../../src/worlds/hd0-actions.ts";
import { reject } from "../io.mjs";

const clip=(s,n)=>Array.from(s).slice(0,n).join("");
const online=l=>l.habitat.hand==null && typeof l.r.fetch==="function";
const mediaReady=(l,now)=>l.can_browse && now>=l.failed_until;
export const short=s=>clip(s.replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu," ").trim(),90);

// A desk slot names only the current window. Home shortcuts reach exactly
// the same sources as the computer; a caption or URL alone grants nothing.
export function entryAction(link) {
  if (link?.op==="recent" && link.url===LIST) return "shelf";
  if (link?.op==="bili") return "bili";
  if (link?.op==="chapter" || link?.op==="contents" || link?.op==="inspect") return "open";
}
function deskRequest(l,action,index) {
  if (action!=="open") return {action};
  if (l.habitat.at!=="desk" || !Number.isInteger(index) || index<0) return {};
  const link=l.r.window().links[index];
  return {action:entryAction(link),link};
}

// Bind one request to a concrete object in the observation. This is not
// authorization: only the owner can check the live state and apply the step.
export function resolve(q,action,object,{local=false}={}) {
  if (typeof action!=="string" || object!==undefined && typeof object!=="string") return;
  const {hand,at,near}=q.habitat;
  const step={id:action,label:d.LABEL[action],action};
  if (action==="move") {
    if (!object || !Object.hasOwn(h.PLACES,object) || object===at) return;
    step.to=object;
    step.label="走到"+h.PLACES[object];
    step.target=hd0Fixture(object).id;
  } else if (action==="take" || action==="lower") {
    const book=near.find(b=>"book."+b.id===object);
    if (!book) return;
    step.index=book.id;
    step.target=object;
  } else if (action==="open") {
    const link=q.items.find(([i])=>"link."+i===object);
    if (!link) return;
    step.index=link[0];
  } else if (action==="read" || action==="next" || action==="put") {
    if (action!=="put") {
      step.untilEnd=true;
      if (!h.SEATS.includes(at)) {
        if (!h.SEATS.includes(object)) return;
        step.to=object;
      }
    }
    if (object!==undefined && !step.to && object!==(hand==null?"reader":"book."+hand)) return;
    if (hand!=null) step.target="book."+hand;
  } else if (d.IDS.includes(action) || action==="moveVase") {
    step.target=hd0SkillObject(action).id;
    if (object!==undefined && object!==step.target) return;
  } else if (["shelf","bili","later","reader"].includes(action)) {
    if (object!==undefined && object!==(action==="reader"?"reader":"computer")) return;
  } else if (object!==undefined || !(action==="rest" || local && action==="break_activity")) return;
  const suffix=step.to??step.index;
  if (suffix!=null) step.id+="."+suffix;
  return step;
}

// Apply all physical and scope constraints to the one requested operation.
// The same check serves a direct write and an optional object inspection.
export function can(l,p,now,{held,local=false,rows}={}) {
  if (!p || device.busy(device.project(l,now*1000,held)) || !h.reachable(l,p)) return false;
  const {action:a,index}=p;
  if (rows!==undefined) return d.canRespond(l,a,now,rows);
  if (l.dwelling.current) return local && a==="break_activity" && l.dwelling.current.end>now;
  if (d.IDS.includes(a)) return (!local || d.local(a)) && d.can(l,a,now);
  if (a==="rest") return !local || l.activity!=="resting";
  if (a==="move" || a==="put") return true;
  if (a==="read") return !local || !p.to && l.activity!=="reading" && !l.r.end;
  if (local) return false;
  if (["next","take","lower","moveVase","reader"].includes(a)) return true;
  if (!online(l)) return false;
  const {action,link}=deskRequest(l,a,index);
  if (action==="shelf") return now-l.last_shelf>=1800;
  if (action==="bili") return mediaReady(l,now) && now-l.last_web>=1800;
  if (action==="open") return link.op!=="inspect" || mediaReady(l,now);
  return action==="later" && l.habitat.at==="desk" && l.r.tab.offset+5<l.r.tab.links.length;
}

// A request binds only to visible objects and desk slots. It never needs
// to render the current page, the actor's notices or a second observation.
export function surroundings(l) {
  const desk=l.habitat.at==="desk" && online(l) ? l.r.window() : null;
  return {
    habitat:h.summary(l),
    desk:desk?clip(desk.title,70):null,
    items:desk?desk.links.map((x,i)=>[i,clip(x.label,60),clip(x.by,25)]):[],
  };
}

export function question(l,now) {
  const {r}=l, {habitat,desk,items}=surroundings(l);
  const readable=h.has_book(l)&&!l.lost;
  return {
    habitat,time:new Date((now+28800)*1000).toISOString().slice(0,16).replace("T"," "),
    current:l.activity,home:d.summary(l.dwelling,now),
    book:readable?[r.book.title,r.book.section]:null,position:readable?[r.cursor.number,r.cursor.row+1]:null,
    atEndOfSpread:readable?r.end:null,
    lines:readable&&(habitat.hand==null||l.activity==="reading")?r.lines.map(line=>line.s):[],
    desk,items,notice:l.notice,
  };
}

async function browse(l,action,idx,now) {
  const r=l.r, rev=r.rev;
  const {action:a,link}=deskRequest(l,action,idx);
  if (a==="later") r.navigate("later");
  else {
    let result;
    if (a==="bili" || link?.op==="inspect") {
      if (a==="bili") l.last_web=now;
      try {
        const page=await r.bili(a==="bili"?{op:"bili"}:link);
        if (!page?.links?.length) throw Error("empty");
        l.bili="authenticated";
        l.failed_until=0;
        result=[page,null];
      } catch (e) {
        const expired=e.code==="auth"||e.name==="PermissionError";
        l.failed_until=now+(expired?21600:1800);
        l.bili=expired?"expired":"offline";
        l.notice=expired?"B 站登录待确认，未使用游客页":"B 站暂时未连接，保留上次位置";
        throw e;
      }
    } else if (a==="shelf") {
      l.last_shelf=now;
      result=[node("百合会  /  原创小说",LIST,await recent(r.fetch)),null];
    } else result=await r.fetch_link(rev,idx);
    r.commit(rev,result);
    if (result[0] instanceof Book) {
      l.habitat.mounted=null;
      delete l.habitat.readerParked;
      delete l.lost;
      delete l.lostEdition;
    }
  }
  l.habitat.at="desk";
  if (r.shot===1 && a==="open") {
    l.pose(now,"reading");
    l.event(now,"翻开《"+r.book.title+"》 · "+r.book.section);
  } else {
    l.pose(now,"browsing");
    l.event(now,(r.tab.links[0]?.op==="text"?"查看视频资料 · ":"浏览 · ")+r.tab.title);
  }
}
// Opening a spread takes effect immediately. Reading it can outlive the turn.
function applied(l,action,clock) {
  const revision=++l.habitat.revision;
  return {stage:action==="read" || action==="next" ? "started" : "completed",
    execution:{action,stage:"applied",at:Math.trunc(clock()),revision}};
}

// Studio and the actor apply the same validated physical operation.
// WorldOwner.select can roll this synchronous subset back with its checkpoint.
export function enact(l,p,now,trace,clock) {
  const {action:a}=p;
  if (a==="break_activity" || d.IDS.includes(a)) return d.control(l,a,now,trace);
  if (!h.commit(l,p,now)) throw Error("not handled");
  return applied(l,a,clock);
}

export async function perform(l,p,now,key,clock) {
  const {action:a}=p, r=l.r;
  if (!can(l,p,now)) return reject("unavailable");
  l.notice="";
  let result;
  if (["shelf","bili","open","later"].includes(a)) {
    // A failed fetch is a World result, not a lost inference. Return the
    // updated connection state without moving the actor or advancing a page.
    try { await browse(l,a,p.index,now); }
    catch { return {stage:"failed",execution:{action:a,stage:"failed",at:Math.trunc(clock())}}; }
    result=applied(l,a,clock);
  } else result=enact(l,p,now,{origin:"timer",key},clock);
  h.mark(l);
  if (l.activity==="reading" && p.untilEnd===true) {
    result.reading=Math.round(r.lines.slice(r.line).reduce((s,{s:text})=>s+.6+[...text].length/6.3+
      .1*(text.match(/[，。；：、！？]/g)?.length??0),0))+8;
  }
  return result;
}

export function advanceWorld(l,now,elapsed) {
  const changed=d.finish(l,now), r=l.r;
  if (l.activity!=="reading" || r.end) return changed;
  const old=r.line;
  for (let left=Math.min(3,elapsed);left>.0001;left-=.2) r.follow(Math.min(.2,left));
  if (r.end) {
    l.event(now,"视线停在第 "+r.cursor.number+" 页末");
    l.events.push({id:"read",status:r.can_next?"page_end":"last_line",at:now});
  }
  return changed || r.end || r.line!==old;
}
