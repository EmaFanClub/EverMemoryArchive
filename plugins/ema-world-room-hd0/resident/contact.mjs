import { randomBytes } from "node:crypto";
import { accessReady } from "@prism-shadow/EverMemoryArchive/scene";
import { hd0Remark } from "../src/hd0-view.ts";
import { copies } from "@prism-shadow/EverMemoryArchive/actor";
// Public-line validation is shared with the publishing boundary.

export function copiesPrivate(text,q,note) {
  return copies(text,[q.onMind,q.lines,q.items,q.book,q.previous,q.memories,q.review,q.events,q.call,note]);
}

// A line of speech is optional, independent of any gesture.
export function publicLine(q,raw,note) {
  if (!hd0Remark(raw) || /\p{Z}/u.test(raw.replaceAll(" ","")) || /[\x60]|\p{Nd}{6}/u.test(raw)) return null;
  const text = raw.trim();
  if (/^[（(]/u.test(text)) return null;
  if ([...text].length >= 4 && copiesPrivate(text,q,note)) return null;
  return text;
}

// The home owns the equipment and its journal, not the address or message.
export function contactMedia(l) {
  return {
    presence(now) {
      if (l.room.capture()?.busy || l.dwelling.current?.id==="sleep") return "occupied";
      const away=now-l.awaySince;
      return l.awaySince>0 && away>=300 && away<86400 ? "away" : "unknown";
    },
    offers(label) {
      return l.view.media.map(via=>({via,label:(via==="phone"?"用手机":"到书桌前用电脑")+label}));
    },
    async open(via,revision,at) {
      const j=l.journal, key=j.key, started=Math.floor(at);
      if (!key) return;
      const token=randomBytes(32).toString("hex");
      const medium=(phase,now)=>l.command({op:"medium",revision,req:{via,token,phase}},now);
      const opening=await medium("opening",at);
      if (!opening?.ok) return;
      const trace={via,started};
      j.safe(j.openDevice,trace);
      l.outbound={key,phase:"opening"};
      return {
        at:Math.max(started+1,at+opening.delay/1000),
        get pending() { return !trace.opened; },
        async advance(live,inspect) {
          const taken=!!trace.taken;
          if (taken && (!live(l.clock()) || !await inspect().catch(()=>false))) return;
          const now=l.clock();
          if (!live(now) || !(await medium(taken?"opened":"active",now))?.ok) return;
          trace[taken?"opened":"taken"]=Math.floor(now);
          j.safe(j.access,key,trace);
          return Math.floor(now)+1;
        },
        async proof() {
          const result=await medium("proof",l.clock());
          return now=>accessReady(result?.proof,"message",started,now);
        },
        submitting() { l.outbound.phase="submitting"; },
        finish(result,done) {
          l.outbound=null;
          j.safe(j.delivery,key,result,Math.floor(done));
        },
        release(result,done) { return medium(result==="sent"?"posted":"cancelled",done); },
      };
    },
  };
}
