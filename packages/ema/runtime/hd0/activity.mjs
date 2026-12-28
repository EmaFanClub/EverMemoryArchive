import { Book, habitat as h, node, LIST, recent } from "./reading.mjs";
import * as d from "./dwelling.mjs";

const clip=(s,n)=>Array.from(s).slice(0,n).join("");
const online=l=>l.habitat.hand==null && typeof l.r.fetch==="function";
const mediaReady=(l,now)=>l.can_browse && now>=l.failed_until;
const canOpen=(l,now,link)=>link?.op==="chapter" || link?.op==="contents" || link?.op==="inspect" && mediaReady(l,now);
export const short=s=>clip(s.replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu," ").trim(),90);

// World offers describe a reachable next step, not a path to be executed
// automatically. In particular opening a real page is never a fallback.
export function actions(l,now) {
  if (l.dwelling.current) return [];
  const r=l.r, t=r.tab, a=["rest",...h.choices(l)];
  if (h.has_book(l)&&!l.lost) {
    a.push("read");
    if (r.can_next && (l.habitat.hand==null || l.activity==="reading")) a.push("next");
  }
  if (online(l)) {
    if (now-l.last_shelf>=1800) a.push("shelf");
    if (mediaReady(l,now) && now-l.last_web>=1800) a.push("bili");
    if (l.habitat.at==="desk") {
      if (r.window().links.some(link=>canOpen(l,now,link))) a.push("open");
      if (t.offset+5<t.links.length) a.push("later");
    }
  }
  return a.concat(d.choices(l,now));
}

// Resolve concrete targets here, never from model-supplied coordinates or
// arguments. Studio sees the local subset of exactly these same offers.
export function offers(l,now,allowed=l.actions(now),local=false) {
  const out=[], at=l.habitat.at;
  function add(action,label=d.LABEL[action],arg) {
    const suffix=arg?.to??arg?.index;
    out.push({id:suffix==null?action:action+"."+suffix,label,action,...arg});
  }
  for (const a of allowed) {
    if (a==="move") {
      for (const [to,name] of Object.entries(h.PLACES))
        if (to!==at) add(a,"走到"+name,{to});
    } else if (a==="read" || a==="next") {
      if (local && (a==="next" || l.activity==="reading" || l.r.end)) continue;
      if (h.SEATS.includes(at)) add(a,d.LABEL[a],{untilEnd:true});
      else if (!local) for (const to of h.SEATS) add(a,"到"+h.PLACES[to]+d.LABEL[a],{to,untilEnd:true});
    } else if (a==="rest") {
      if (!local || l.activity!=="resting") add(a);
    } else if (a==="put" || d.local(a)) add(a);
    else if (!local) {
      if (a==="take" || a==="lower") {
        for (const b of h.nearby(l.habitat,l.catalog)) {
          if (a==="take" ? b.canTake : b.zone==="shelf" && h.HIGH.includes(b.id))
            add(a,d.LABEL[a]+"《"+short(b.title)+"》",{index:b.id});
        }
      } else if (a==="open") {
        l.r.window().links.forEach((x,index)=>{
          if (canOpen(l,now,x)) add(a,"打开"+short(x.label),{index});
        });
      } else add(a);
    }
  }
  return out;
}

export function question(l,now) {
  const r=l.r, desk=l.habitat.at==="desk" && online(l) ? r.window() : null;
  const readable=h.has_book(l)&&!l.lost;
  const habitat=h.summary(l), allowed=l.actions(now);
  const q={
    habitat,time:new Date((now+28800)*1000).toISOString().slice(0,16).replace("T"," "),
    current:l.activity,home:d.summary(l.dwelling,now),allowed,offers:offers(l,now,allowed),
    book:readable?[r.book.title,r.book.section]:null,position:readable?[r.cursor.number,r.cursor.row+1]:null,
    atEndOfSpread:readable?r.end:null,
    lines:readable&&(habitat.hand==null||l.activity==="reading")?r.lines.map(line=>line.s):[],
    desk:desk?clip(desk.title,70):null,
    items:desk?desk.links.map((x,i)=>[i,clip(x.label,60),clip(x.by,25)]):[],
    notice:l.notice,
  };
  return q;
}

async function browse(l,a,idx,now) {
  const r=l.r, rev=r.rev;
  if (a==="later") r.navigate("later");
  else {
    const link=a==="open" && Number.isInteger(idx) && idx>=0 ? r.window().links[idx] : null;
    if (a==="open" && !canOpen(l,now,link)) throw Error("not visible");
    let result;
    if (a==="bili" || link?.op==="inspect") {
      if (a==="bili") l.last_web=now;
      try {
        const page=await r.bili(link||{op:"bili"});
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

// Same physical operation for an offered Studio action and an observation.
// WorldOwner.select can roll this synchronous subset back with its checkpoint.
export function enact(l,p,now,trace,clock) {
  const {action:a}=p, r=l.r;
  if (a==="break_activity") {
    if (!d.finish(l,now,true)) throw Error("expired");
    return {stage:"cancelled"};
  }
  h.validate_target(l,p);
  if (d.IDS.includes(a)) {
    const execution=d.begin(l,a,now,undefined,trace);
    return {stage:execution.stage,execution};
  }
  if (a==="rest") { l.pose(now,"resting"); l.event(now,"停一会儿"); }
  else if (a==="next" || a==="read") {
    if (a==="next") {
      if (!r.turn(1)) throw Error("last page");
    } else if (r.end) { r.line=0; r.clock=0; r.end=false; r.mark(); }
    l.pose(now,"reading");
    l.event(now,"读《"+r.book.title+"》 · 第 "+r.cursor.number+" 页");
  } else if (!h.commit(l,p,now)) throw Error("not handled");
  if (["rest","read","next"].includes(a) && p.to) l.habitat.at=p.to;
  return applied(l,a,clock);
}

export async function perform(l,p,now,key,clock) {
  const {action:a}=p, r=l.r;
  if (!l.actions(now).includes(a)) throw Error("not offered");
  l.notice="";
  let result;
  if (["shelf","bili","open","later"].includes(a)) {
    h.validate_target(l,p);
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
  if (r.line===old&&!r.end) return changed;
  return true;
}
