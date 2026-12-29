import {blocks,clear,hdZone} from "../scene/floor.mjs";
import { residentLabel } from "../scene/label.mjs";
import { Visit } from "../../../../packages/ema/src/worlds/visit.ts";
import { hd0Nearby, isHD0Witness, roomPresence, roomReport } from "../../../../packages/ema/src/worlds/hd0-actions.ts";

const enabled = name => !!document.documentElement?.hasAttribute?.("data-" + name);
const revisionOK = n => Number.isSafeInteger(n) && n >= 0;
const choices = { glance: "看一眼", listen: "分心听你说", stay: "未要求转头" };

export function contactView(post, current, liveRevision, toast, clock = () => performance.now(),
  status = () => "ready", history, onRemark, entry) {
  const visit = new Visit(() => ({}));
  let page = 0, delivered = 0, guest, visibleSince, approach, arrived = false;
  let lastReport, lastRevision, departed, looking;
  let waitingUntil, calling = false, lastCall, label = "仅观察 · 按 E 叫" + residentLabel;

  async function request(name, body) {
    try { return await post(name, body); } catch { return null; }
  }

  function describe(call, again = false) {
    return "轨迹 #" + call.id + " · " + (again ? "上次选择：" : "") + choices[call.focus] +
      (call.note ? " · " + call.note : "");
  }

  function cooldown() {
    if (!lastCall) return null;
    const seconds = Math.ceil((lastCall.until - clock()) / 1000);
    return seconds > 0 ? { seconds, text: describe(lastCall, true) + " · " + seconds + " 秒后可再叫" } : null;
  }

  // A cold tab can recover a choice, never a movement or a new invitation.
  async function recall(owner) {
    const log = await history().catch(() => null);
    if (owner !== page || document.hidden || lastCall || calling) return;
    const row = log?.rows?.find(r => r.trigger === "call");
    const age = Date.now() - row?.start * 1000;
    if (row?.status !== "ok" || !Object.hasOwn(choices, row.plan?.focus) || !(age >= 0 && age < 45000)) return;
    lastCall = { id: row.id, focus: row.plan.focus, until: clock() + 45000 - age, note: row.shown ? "画面已响应" : "" };
    label = describe(lastCall, true);
  }

  function stopLooking(at) {
    if (looking && looking.house.attention === looking.pose) {
      const { house, pose } = looking;
      // On a natural end the rig can relax from its last painted pose. This
      // tail has no target, permission to follow, or render receipt.
      if (at !== undefined && pose.kind === "listen")
        house.settling = { id: pose.id, revision: pose.revision, at };
      delete house.attention;
    }
    looking = undefined;
  }

  function observation(s, ai, cue, visitor, available) {
    const sharing = enabled("attune");
    if (!cue && !(sharing && enabled("life-link"))) return;
    const scene = { revision: s.house.revision, cue: cue || "room" };
    if (visitor && !cue) scene.roomActivity = visitor.activity;
    if (visitor && cue) scene.visitor = { seat: visitor.seat, activity: visitor.activity };
    if (scene.visitor && available) {
      if (sharing && enabled("sky-link")) scene.allowSky = true;
      const touch = ai.scopeFor?.(s, false, undefined, "resident");
      if (touch === "gentle" || touch === "all") scene.touch = touch;
      const mask = ai.localMask?.(s);
      if (mask > 0) scene.localV2 = mask;
    }
    return roomReport(scene, { sharing, available });
  }

  // An interruption takes effect at once, even if the new position does
  // not last long enough to announce. A room report has no nearby controls.
  function sample(greeting = false) {
    const { s, ai } = current(), h = s?.house;
    const revision = liveRevision("near");
    const active = !document.hidden && h && !h.local && !s.rehearsal;
    const live = active && revisionOK(revision) && h.revision === revision;
    if (live && greeting) h.present = true;
    const present = live && h.present;
    const cue = active && h.present && proximity(s);
    const visitor = present && ai?.surroundings?.(s);
    // Sharing a seat or an activity is not a request for silence. The scene
    // separately limits the physical offers in scopeFor and localMask.
    const free = live && !(entry?.busy?.() || h.chatPending || h.ask || h.quietUntil > s.now || h.withdrawn ||
      s.speaking || s.night?.slots?.[0] || ["sleep", "nap", "wash", "groom"].includes(visitor?.activity));
    const report = present ? observation(s, ai, cue, visitor, free) : undefined;
    if (report || visit.current) visit.report(report?.presence);
    if (visit.current?.at !== "near") approach = undefined;
    else if (!approach?.offer.inPlace) approach = { offer: visit.offer(), since: clock() };
    // A listen follows the person, not their original seat. Moving closer
    // neither starts another turn nor extends the original deadline.
    if (looking) {
      const { pose } = looking, end = pose.start + pose.duration;
      if (!active || !h.present || looking.house !== h || pose.revision !== h.revision ||
        (hd0Nearby(pose.cue) && !cue)) stopLooking();
      else if (s.now >= end || clock() >= looking.until) stopLooking(Math.min(s.now, end));
    }
    return { s, ai, live, packet: report?.packet, free };
  }

  function witness(scene) {
    if (document.hidden || scene !== current().s) return;
    const { packet } = sample(), token = visit.shared?.token;
    if (!token) return;
    const { cue, visitor, ambient } = packet;
    return { cue, visitor, ambient, witness: token };
  }

  async function rendered(id) {
    if (!looking || document.hidden || id !== looking.pose.id || looking.sent) return;
    sample();
    if (!looking || looking.house.attention !== looking.pose) return;
    looking.sent = true;
    const owner = page, revision = looking.pose.revision;
    const ack = await request("contact", { op: "shown", revision, id });
    if (ack?.ok && owner === page && lastCall?.id === id) {
      lastCall.note = "画面已响应";
      label = describe(lastCall);
    }
  }

  async function seatReceipt(s, revision) {
    const { arrival, pair } = s.house;
    if (!arrival || document.hidden || s !== current().s) return;
    delete s.house.arrival;
    if (arrival.revision !== revision || pair?.id !== arrival.id) return;
    const result = await request("room-arrival", arrival);
    if (result?.ok && s.house.pair === pair) pair.confirmed = true;
  }

  // Motion, attention and words are independent. Neither a glance nor a
  // spoken reply starts a skill, and starting is not a completion receipt.
  function perform(s, ai, reply, offer, remaining) {
    const { id } = reply, skill = reply.skill ?? reply.touch;
    if (!skill) return;
    let done = false;
    const end = (status, detail) => {
      if (done || !enabled("outcomes")) return;
      done = true;
      void request("action-outcome", { source: "resident", id, status, ...(detail ? { detail } : {}) });
    };
    if (!(remaining > 0) || !offer.can(skill)) return end("rejected");
    if (!ai?.residentSkill?.(s, [skill], skill, id, end) && s.house.ask?.id !== id) end("rejected");
  }

  async function send(packet) {
    const { op, revision, cue } = packet;
    const start = clock(), owner = page, scene = current().s;
    const shared = visit.shared;
    const offer = visit.offer(op === "near" ? undefined : roomPresence(packet));
    const visible = scene.house.present && !scene.house.local && scene.house.revision === revision;
    if (visible) guest = scene;
    lastRevision = revision;
    departed = undefined;
    const reply = await request("contact", packet);
    if (owner !== page || document.hidden) return;
    if (op === "call") calling = false;
    if (!reply?.ok) {
      if (op !== "call") return;
      const recent = reply?.reason === "cooldown";
      if (recent && history) void recall(owner);
      return toast(label = recent ? "刚叫过 · 先等一会儿" : "没收到呼唤确认 · 不自动重发");
    }

    const { s, ai, live, free, packet: latest } = sample();
    if (s !== scene || (op === "visit" && !free)) return;
    if (op === "near" && shared && shared === visit.shared && isHD0Witness(reply.witness))
      shared.token = reply.witness;

    const { id, remark, focus } = reply;
    if (!Number.isSafeInteger(id) || id <= delivered || reply.revision !== revision) return;
    delivered = id;
    const here = visible && live && s.house.present && s.house.revision === revision && offer.valid &&
      (hd0Nearby(cue) ? hd0Nearby(latest?.cue) : cue !== "room");
    const elapsed = clock() - start;
    const remaining = here ? reply.remaining - elapsed : 0;
    stopLooking();
    if (!reply.touch && !reply.skill && remaining > 0 && (focus === "listen" || focus === "glance")) {
      const pose = { id, revision, cue, kind: focus, start: s.now, duration: remaining / 1000 };
      delete s.house.settling;
      s.house.attention = pose;
      looking = { house: s.house, pose, until: clock() + remaining };
    }
    if (op === "call") {
      const note = s.house.local ? "演练画面不变" : !here ? "未同步画面 · 不补演" : "";
      lastCall = { id, focus, until: start + 45000, note };
      toast(label = describe(lastCall));
    }
    if (op === "visit" && here)
      s.house.visit = { id, at: s.now, choice: choices[focus], speech: !!remark };
    if (hd0Nearby(cue)) perform(s, ai, reply, offer, here ? (reply.actionRemaining ?? reply.remaining) - elapsed : 0);

    if (!remark || !offer.can("say") || (op !== "call" && !free)) return;
    let read = false;
    onRemark?.({ id: "attention:" + id, say: remark, voice: reply.voice, started: start,
      displayed() {
        if (read) return;
        read = true;
        if (owner !== page || document.hidden || current().s !== scene) return;
        void request("contact", { op: "spoken", revision, id });
      } });
  }

  function cancel() {
    if (waitingUntil === undefined) return false;
    waitingUntil = undefined;
    toast("已取消等待 · 没有呼唤");
    return true;
  }

  // An explicit E may wait for an initial connection; it is not a retry
  // queue. It never joins a pending observation or a background decision.
  async function call() {
    const { s } = current();
    if (document.hidden || !s?.house || s.rehearsal) {
      waitingUntil = undefined;
      return;
    }
    if (calling) return;
    const recent = cooldown();
    if (recent) return toast(recent.text);
    lastCall = undefined;
    const now = clock(), state = status();
    if (waitingUntil !== undefined && (now >= waitingUntil || s.house.local)) {
      waitingUntil = undefined;
      return toast(s.house.local ? "已进入演练 · 没有呼唤" : "7 秒内未同步 · 没有呼唤");
    }
    const revision = liveRevision("call");
    if (!revisionOK(revision)) {
      if ((state === "connecting" || state == null) && !s.house.local) {
        if (waitingUntil === undefined) toast("等房间同步 · Esc 取消呼唤");
        waitingUntil ??= now + 7000;
        return;
      }
      waitingUntil = undefined;
      return toast("房间尚未同步 · 没有呼唤");
    }
    waitingUntil = undefined;
    calling = arrived = true;
    const { packet } = sample(true);
    const body = { op: "call", revision, cue: "voice", confirm: true };
    if (packet?.revision === revision && hd0Nearby(packet.cue) && state === "ready") {
      body.cue = packet.cue;
      for (const field of ["visitor", "touch", "localV2"])
        if (field in packet) body[field] = packet[field];
    } else if (!packet && lastReport) {
      const owner = page;
      await withdraw();
      if (owner !== page || document.hidden) return;
    }
    return send(body);
  }

  function withdraw(final = false) {
    const revision = lastRevision ?? departed;
    const depart = final && enabled("life-link");
    const sendGone = revisionOK(revision) && (depart || lastRevision !== undefined);
    departed = depart ? undefined : revision;
    lastRevision = lastReport = undefined;
    if (sendGone) return request("contact", { op: "gone", revision, ...(depart ? { depart: true } : {}) });
  }

  function clear({ reconnect, final } = {}) {
    page++;
    waitingUntil = visibleSince = approach = guest = undefined;
    calling = false;
    stopLooking();
    visit.report();
    if (reconnect) lastReport = lastRevision = departed = undefined;
    else void withdraw(final);
  }

  function tick() {
    if (document.hidden) return clear();
    if (guest && (guest !== current().s || !guest.house?.present)) clear();
    if (waitingUntil !== undefined) void call();
    const now = clock(), { s, ai, live, packet, free } = sample();
    const near = hd0Nearby(packet?.cue);
    ai?.samplePresence?.(s, near ? packet.cue : null, packet?.visitor?.activity);
    if (live) visibleSince ??= now;
    else visibleSince = undefined;

    if (packet && (!approach || now - approach.since >= 650)) {
      const key = JSON.stringify(packet), thinking = status() === "deciding";
      if (key !== lastReport?.key || now - lastReport.at >= (thinking ? 1000 : 6500) ||
        (lastReport.thinking && !thinking)) {
        lastReport = { key, at: now, thinking };
        void send(packet);
      }
    } else if (!packet && lastReport) void withdraw();

    const greet = entry?.visit === true;
    if (!arrived && waitingUntil === undefined && now - visibleSince >= 6000 && (greet || enabled("attune"))) {
      const revision = liveRevision("visit");
      if (!revisionOK(revision)) return;
      // Dwell establishes presence once. Only the resident knows when they
      // last greeted this visitor, including visits from another page.
      arrived = true;
      s.house.present = true;
      if (free && greet) void send({ op: "visit", cue: "arrival", confirm: true, revision });
    }
    for (const id of ["#rwContact", "#tiContact"]) {
      const node = document.querySelector?.(id);
      if (node && node.textContent !== label) node.textContent = label;
    }
  }

  return { tick, call, cancel, clear, rendered, witness, seatReceipt,
    get waiting() { return waitingUntil !== undefined; },
    get calling() { return calling; },
    get label() { return label; },
    get cooldown() { return cooldown(); },
  };
}

// Geometry stays in the room. A seat or a sustained, unobstructed approach is
// a cue, NOT a conclusion about where she is looking.
const occluders=blocks.filter(x=>x[6]>=.77);
export function proximity(s){
  const [p,a]=[s.p,s.a],roles=s.places?.roles;
  const d=Math.hypot(p.x-a.x,p.z-a.z);
  if(!Number.isFinite(d)||d>1.55)return null;
  if(roles?.[0]?.seat&&roles[0].seat===roles[1].seat&&roles[0].slot!==roles[1].slot&&
      roles.every(x=>x.down>.93&&x.phase==='idle'))return 'beside';
  const u=[p.x,p.z],v=[a.x,a.z];
  if(hdZone(u)!==hdZone(v)||!clear(u,v,occluders))return null;
  const front=Math.sin(a.yaw)*(p.x-a.x)-Math.cos(a.yaw)*(p.z-a.z);
  return front>-.15*d?'near':null;
}
