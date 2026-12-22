import { residentJob } from "./household-state.mjs";
import { personalNightCue } from "./night-model.mjs";

// Ports belong to this mounted view, not a save, structuredClone or hot-patch preview.
const clients = new WeakMap();
export function bindVisit(s, ports) {
  if (s?.house) clients.set(s, ports);
}
export const debugRoom = () => globalThis.location?.hash === "#debug";
export const visiting = s => !!s?.house && !s.rehearsal && !debugRoom();
export const ordinaryUI = () => !debugRoom() && !!globalThis.document?.documentElement?.hasAttribute?.("data-together");

// One visitor -> resident request for both the live wheel and old controls.
// These are editable words, not grants. The reverse direction stays distinct.
export const askResident = Object.freeze({
  hug:"你可以抱抱我吗？", pat:"你可以摸摸我的头吗？", kiss:"你可以亲一下我的脸颊吗？",
});
const invitations = {
  ...askResident,
  patHer:"我可以摸摸你的头吗？", kissHer:"我可以亲一下你的脸颊吗？",
  patBoth:"要互相摸摸头吗？", kissBoth:"要互相亲一下脸颊吗？",
  read:"要不要一起看书？", listen:"想一起听听吗？", tv:"要一起看电视吗？",
  web:"想一起上网吗？", game:"想一起玩一会儿吗？", sleep:"现在和我一起去睡觉，好吗？",
  sofa:"过来和我坐一会儿吗？", walk:"想一起走走吗？", tea:"要一起喝茶吗？",
  wash:"要一起洗漱吗？", meal:"想一起吃饭吗？", pillow:"想一起在沙发上休息吗？",
  desk:"想去书桌那儿坐坐吗？", up:"想一起起身走走吗？", bed:"要过来床边坐坐吗？",
  give:"要我把这个递给你吗？", cover:"要一起盖毯子吗？",
};
export function inviteVisit(s, key, text) {
  const ports = clients.get(s);
  if (residentJob(s)?.[0] === "sleep") return feedback(s, "她正在休息，先做自己的事吧");
  // The user still edits/sends. Choosing a draft is never a motor grant.
  if (ports?.compose) ports.compose(text ?? invitations[key]);
  else feedback(s, "和她说一声，等她自己决定");
}
export function feedback(s, text) {
  if (s.house) s.house.pairNote = { text, at:s.now };
  clients.get(s)?.toast?.(text);
}

// Legacy panel verbs are resolved to a *currently offered* writer edge.
// A missing permission, stale object or offline writer is never a simulator.
function worldSkill(cue) {
  const [family, op, who, item] = cue.split(":");
  if (family === "plant" && who === "0" && ["check","water","wipe"].includes(op))
    return op+"_"+item;
  if (family === "climate" && who === "0") return op === "off" ? "climate_off" : op === "apply" ? "climate" : null;
  // The shared rack protocol describes exactly one white towel. Personal
  // garments and the other linens never alias that writer edge.
  if (cue === "laundry:wash:0:towel") return "laundry";
  if (cue === "laundry:collect:0:towel") return "collect";
  return ({
    "meal:manual:0":"cook", "tea:read:0":"brew",
    "tea:brew:0":"brew", "tea:sip:0":"drink", "tea:refill:0":"refill",
    "meal:cook:0":"cook", "meal:bite:0":"meal", "meal:wash:0":"clear",
    "home:curtain:open":"curtain_open", "home:curtain:closed":"curtain_close",
    "home:curtain:close":"curtain_close", "home:curtain:auto":"curtain_auto",
    "home:light:floor:0":"lamp_off", "home:light:floor:1":"lamp_dim", "home:light:floor:2":"lamp_bright",
  })[cue];
}
function serve(s, skill) {
  const h = s.house, w = h.dwelling, ports = clients.get(s);
  if (!h.local && h.objectsGranted && w?.visitor?.includes(skill) && ports?.serve &&
      s.now - h.receivedAt <= 32) {
    ports.serve({ skill, revision:h.revision, serial:w.rev });
  } else feedback(s, "当前物件不可用，请看星盘里的实况选项");
}
export function ownCue(cue) {
  if (typeof cue !== "string") return false;
  return /^(?:my[A-Z]\w*|walkOut|nextWorld|personal:(tv|web))$/.test(cue) ||
    /^laundry:(?:(?:wash|hang|collect):0:(?:shirt|kitchen|mat)|use:0:(?:kitchen|mat)|air)$/.test(cue) ||
    /^(?:vinyl:[^\n]+|home:light:(?!floor:)[a-z]+:(?:[012]|toggle))$/.test(cue) ||
    /^prop:(?:lamp:[01]|night:0|take:0|water:0|refill|cancel)$/.test(cue) ||
    /^folio:(?:select:\d+|cancel|drawer|frame|candle|light)$/.test(cue) ||
    /^(?:activity|sofa):(?:task:0:(?:idle|game|read|nap|window|sleep|wash)|(?:listen|prev|next|pin|ribbon):0|go:0:(?:sofa|bed|desk|up))$/.test(cue) ||
    /^activity:(?:take|put|hold|continue):0$/.test(cue) ||
    /^activity:(?:pause|resume|break|finish|cancel):0(?::[a-zA-Z0-9_-]+){0,2}$/.test(cue) ||
    /^sofa:(?:(?:seat|lap|back):0:[01]|(?:cover|up|put):0)$/.test(cue);
}
export function handleVisit(s, cue) {
  if (typeof cue !== "string") return;
  if (s.house.local) { feedback(s,"请先回到实况"); return; }
  if (s.house.revision < 0 && !/^(?:my[A-Z]\w*|walkOut)$/.test(cue)) { feedback(s,"房间正在同步"); return; }
  // offerHug has already been selected and authorised; only its approach is internal.
  if (cue==="come" && s.house.affection?.kind==="hug" && s.wantHug) return cue;
  if (cue.startsWith("orbit:")) {
    clients.get(s)?.orbit?.(cue.slice(6));
    return;
  }
  if (cue.startsWith("invite:")) return inviteVisit(s,cue.slice(7));
  if (s.laundry?.job?.maker === 0 && ["release","laundry:stop","laundry:retry"].includes(cue))
    return cue === "release" ? "laundry:stop" : cue;
  const skill = worldSkill(cue);
  if (skill) { serve(s,skill); return; }
  const [family,op,who] = cue.split(":");
  const active = residentJob(s)?.[0];
  if (family === "laundry" && op !== "air" && ownCue(cue) &&
      (["laundry", "collect"].includes(active) || (cue.endsWith(":kitchen")
        ? ["cook", "clear"].includes(active) : ["wash","shower"].includes(active)))) {
    feedback(s, "她正在用这里，等空出来再来吧"); return;
  }
  if ((op === "groom" && active === "wash") || (cue.endsWith(":0:wash") && active === "shower")) {
    feedback(s, "她正在用这里，等空出来再来吧"); return;
  }
  if (family === "folio" && ["read","returnPin"].includes(op)) cue="activity:take:0";
  if (cue === "nextPage" || cue === "prevPage") cue="activity:"+cue.slice(0,4)+":0";
  if (cue === "closeRead" && !s.house.pair)
    cue = Number.isInteger(s.activities?.actors[0]?.book?.id) ? "activity:put:0" : "activity:task:0:idle";
  if (cue === "release" && !s.daily && !s.night && !s.objects?.job) cue="walkOut";
  if (cue === "life:end" && s.night?.slots[1]?.visitRemainder)
    return s.night.slots[0] ? "activity:leave:0" : undefined;
  if (cue === "life:end" && !s.daily && !s.night) return;
  if (ownCue(cue) || personalNightCue(s,cue) ||
      (["prop:put","prop:sip"].includes(cue) && s.objects?.owner===0) ||
      (["release","life:end","life:side","life:press","life:finishWash"].includes(cue) &&
       (s.daily || s.night || s.objects?.job)) ||
      (s.activities?.shared && family==="activity" && who==="0" && ["exit","leave","rejoin"].includes(op))) {
    s.house.present=true;
    return cue;
  }
  if (cue === "read") return inviteVisit(s,"read");
  if (family === "meal") return inviteVisit(s,"meal");
  if (family === "tea") return inviteVisit(s,"tea");
  if (family === "life" && Object.hasOwn(invitations,op)) return inviteVisit(s,op);
  if (family === "activity" && ["join","rejoin"].includes(op)) return inviteVisit(s,cue.split(":")[3]);
  if (cue === "sofa:share" || cue === "sofa:fold") return inviteVisit(s,"cover");
  if (/^sofa:(?:give|pass)|^prop:give/.test(cue)) return inviteVisit(s,"give");
  if (cue.startsWith("sofa:pillow")) return inviteVisit(s,"pillow");
  if (cue.startsWith("sofa:lean") || cue.startsWith("sofa:pair") || cue==="togetherSofa") return inviteVisit(s,"sofa");
  if (/^together/.test(cue)) return inviteVisit(s,"walk");
  if (/^her[A-Z]|^(?:activity|sofa):\w+:1\b/.test(cue)) return inviteVisit(s,"ask");
  if (/^(?:hug|pat|kiss)/.test(cue)) return inviteVisit(s, cue.replace(/Me$/, ""));
  feedback(s, "这个操作不能代她执行，请从星盘选择");
}

// Reduce only rendered / confirmed activity. Do not infer an intention from
// an unopened invitation, a selected control, a destination or draft text.
const effects = {brew:"tea",drink:"drink",refill:"refill",meal:"meal",cook:"cook",clear:"clear",
  laundry:"laundry",collect:"laundry",climate:"climate",climate_off:"climate"};
export function confirmedVisit(s, skill) {
  const activity = effects[skill] ?? (/^(check|water|wipe)_/.test(skill) ? "plant" :
    skill.startsWith("lamp_") ? "lamp" : skill.startsWith("curtain_") ? "curtain" : null);
  if (activity && visiting(s) && !s.house.local) s.house.recentUse={activity,at:s.now};
}
export function visitorActivity(s, a, seat, reading, music) {
  const n=s.night?.slots?.[0], obj=s.objects, j=obj?.job, daily=s.daily;
  if (n?.phase==="doing") return n.groom ? "groom" : n.id;
  if (s.laundry?.job?.maker === 0)
    return s.laundry.job.action === "collect" ? "collect" : "laundry";
  const claim=s.itemTrip?.claim;
  if(claim && ["grasp","carry","use","place","commit"].includes(claim.phase)){
    if(claim.verb==="move")return claim.phase==="carry"?"carry":"shelf";
    if(effects[claim.verb])return effects[claim.verb];
  }
  const hit=s.house.recentUse;
  if (hit && s.now>=hit.at && s.now-hit.at<6) return hit.activity;
  if (j?.actor===0) {
    if (j.kind==="memo") return "memo";
    if (j.kind==="sip") return "sip";
    if (j.kind==="pour" || j.serial) return "water";
  }
  if (daily?.phase==="doing" && s.activities?.shared?.away!==0 &&
      ["tv","game","web","sleep"].includes(daily.id)) return daily.id;
  if (s.library?.job) return "shelf";
  if (reading) return "read";
  if (a.book) return "carry";
  if (s.p?.speed>.06 || s.p?.lift) return "walk";
  if (["game","window","nap"].includes(a.task)) return a.task;
  if (obj?.owner===0) return "cup";
  if (s.vinyl?.move) return "record";
  if (music) return "listen";
  if (s.sofa?.pads?.some(p=>p.who===0&&p.at==="lap")) return "cushion";
  if (s.sofa?.people?.[0]?.cover) return "blanket";
  return ["sofa","desk","bed"].includes(seat) && s.places?.roles?.[0]?.down>.93 ? "sit" : "free";
}
