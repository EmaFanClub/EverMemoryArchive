import { lifeInterval, lifeDeadline, pageDeadline } from "../../src/life-cycle.ts";
import { Book, habitat as h, perception, lingering, node, LIST, recent } from "./reading.mjs";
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

export function question(l,now) {
  const r=l.r, desk=l.habitat.at==="desk" && online(l) ? r.window() : null, m=l.energy?.meter(now);
  const readable=h.has_book(l)&&!l.lost;
  const habitat=h.summary(l);
  habitat.changes=perception.compare(l.sight,perception.snapshot(l.habitat));
  const q={
    habitat,time:new Date((now+28800)*1000).toISOString().slice(0,16).replace("T"," "),
    ...(m&&{budgetCNY:{剩余元:m.left,饥饿百分比:m.hunger,本次上限元:l.energy.ceiling,距重置分钟:Math.floor((m.renew-now)/60)}}),
    current:l.activity,home:d.summary(l.dwelling,now),allowed:l.actions(now),
    book:readable?[r.book.title,r.book.section]:null,position:readable?[r.cursor.number,r.cursor.row+1]:null,
    atEndOfSpread:readable?r.end:null,
    lines:readable&&(habitat.hand==null||l.activity==="reading")?r.lines.map(line=>line.s):[],
    desk:desk?clip(desk.title,70):null,
    items:desk?desk.links.map((x,i)=>[i,clip(x.label,60),clip(x.by,25)]):[],
    previous:readable?l.memo:null,notice:l.notice,onMind:lingering.question(l,now),
  };
  l.contact.observe(l,q,now);
  l.pulse.observe(l,q,now);
  q.event=q.contact?"presence":"clock";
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
      l.pause="正在打开 B 站";
      l.persist();
      l.emit(now);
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
      l.memo=null;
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
function memo(r,text,line,at) {
  const ref=Number.isInteger(line) && r.lines[line];
  if (!ref || typeof text!=="string" || /[<>]|https?:|www\./iu.test(text)) return;
  const chars=[...text];
  if (chars.length<2 || chars.length>52) return;
  const span=r.span();
  for (let i=0;i<=chars.length-12;i++) if (span.includes(chars.slice(i,i+12).join(""))) return;
  return {text:short(text),n:ref.number,row:ref.row,at,a:ref.a,b:ref.b};
}

export async function runPlan(l,p,now,{offered,interval}={}) {
  const {action:a}=p, r=l.r;
  if (!l.actions(now).includes(a)) throw Error("not offered");
  let delay=interval??lifeInterval(p);
  h.validate_target(l,p);
  const before=perception.snapshot(l.habitat), thoughts=lingering.before(l,p,now,offered);
  const seen=l.habitat.hand==null || l.activity==="reading";
  l.notice="";
  l.until=false;
  if (d.IDS.includes(a)) d.begin(l,a,now,delay,{key:l.journal.key});
  else if (["shelf","bili","open","later"].includes(a)) await browse(l,a,p.index,now);
  else if (a==="rest") { l.pose(now,"resting"); l.event(now,"停一会儿"); }
  else if (a==="next" || a==="read") {
    if (a==="next") {
      if (!r.turn(1)) throw Error("last page");
      l.memo=null;
    } else if (r.end) { r.line=0; r.clock=0; r.end=false; r.mark(); }
    l.pose(now,"reading");
    l.event(now,"读《"+r.book.title+"》 · 第 "+r.cursor.number+" 页");
    if (seen && a==="read") l.memo=memo(r,p.note,p.line,now)??l.memo;
  } else if (!h.commit(l,p,now)) throw Error("not handled");
  if (["rest","read","next"].includes(a) && p.to) l.habitat.at=p.to;
  l.habitat.revision++;
  h.mark(l);
  l.until=l.activity==="reading" && p.untilEnd===true;
  if (l.until) {
    const seconds=r.lines.slice(r.line).reduce((s,{s:text})=>s+.6+[...text].length/6.3+
      .1*(text.match(/[，！？、。；]/g)?.length??0),0);
    delay=Math.max(delay,Math.round(seconds)+8);
  }
  l.next=lifeDeadline(delay,{now});
  l.outcome=a;
  lingering.commit(l,thoughts,now);
  perception.remember(l.sight,before);
  if (["take","put","lower","moveVase"].includes(a)) perception.remember(l.sight,perception.snapshot(l.habitat));
  return interval==null ? thoughts[3] : [thoughts[3],l.until?delay:undefined];
}

export function advanceWorld(l,now,elapsed) {
  const changed=d.finish(l,now), r=l.r;
  if (l.activity!=="reading" || r.end) return changed;
  const old=r.line;
  for (let left=Math.min(3,elapsed);left>.0001;left-=.2) r.follow(Math.min(.2,left));
  if (r.end) {
    l.event(now,"视线停在第 "+r.cursor.number+" 页末");
    l.record("read",r.can_next?"page_end":"last_line",now,"life");
    if (l.until) { l.next=pageDeadline(now,l.next,l.last_call); l.until=false; }
  }
  if (r.line===old&&!r.end) return changed;
  l.persist();
  return true;
}
