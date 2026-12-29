import { hd0Remark } from "../../src/worlds/hd0-view.ts";
import { copies } from "../../src/cognition/private-quote.ts";
import { randomBytes } from "node:crypto";
import { reject } from "../io.mjs";
import { SEATS } from "../hd0/reading-habitat.mjs";
import { Visit } from "../../src/worlds/visit.ts";
import {
  hd0PresenceMenu, hd0SkillObject, isHD0Destination, roomPresence,
} from "../../src/worlds/hd0-actions.ts";

// Clocks at the actor boundary are Unix seconds. Only the window consumes milliseconds.
const fresh = 9, heartbeat = 25, caption = 22, day = 86400;
const focusSpan = {glance:3, listen:6};
const {touches} = hd0PresenceMenu({touch:"all"});
const remaining = (until, now) => Math.max(0, Math.min(9000, Math.floor((until - now) * 1000)));

/** One actor port. Presence, shared perception and continuity belong to Visit. */
export function createContact(l, createShared) {
  const visit = new Visit(() => ({ perception:createShared(), witness:randomBytes(16).toString("hex") }));
  const receipts = new Map();
  let peer, departure, waiting;
  const nearby = [];

  function disconnect() {
    visit.report();
    peer = waiting = undefined;
    nearby.length = 0;
    receipts.clear();
  }
  function clear() {
    disconnect();
    departure = undefined;
  }
  function expire(now) {
    if (peer?.report && now - peer.report.at >= heartbeat) disconnect();
    if (departure && now - departure.at >= 35) departure = undefined;
    if (waiting && now >= waiting.until) waiting = undefined;
    for (const [id, receipt] of receipts) {
      if (now >= receipt.until) receipts.delete(id);
    }
  }
  // Only an actual presence report occupies the room. A caller with no
  // report has a return address, not an exclusive claim on the next visit.
  function pair(client) {
    if (peer?.client === client) return true;
    if (peer?.report) return false;
    if (peer) clear();
    peer = {client};
    return true;
  }
  function recent(now) {
    return peer?.report && now - peer.report.at < fresh;
  }
  // The window knows the visitor's geometry. The resident can verify only
  // her own side: a shared seat is impossible while she is at the shelf.
  function matchesScene(packet) {
    return packet.revision === l.habitat.revision && (packet.cue !== "beside" || SEATS.includes(l.habitat.at));
  }
  function shared(now) {
    expire(now);
    return visit.shared?.perception;
  }
  function company(now) {
    expire(now);
    const job = l.dwelling.current;
    if (job?.id === "sleep" && job.start <= now && now < job.end) return "occupied";
    const current = visit.current;
    if (current?.sharing) {
      if (!current.available) return "occupied";
      if (!recent(now)) return "unknown";
      return current.at === "near" ? "near" : "present";
    }
    return l.departed > 0 && now - l.departed < day ? "away" : "unknown";
  }

  // A write can name the perception it started in. It cannot open or refresh one.
  function serve(packet, now) {
    const perception = shared(now);
    if (perception && peer.client === packet.client && packet.witness === visit.shared.witness && matchesScene(packet)) {
      // A visitor busy with the object may decline conversation here. Only
      // their next presence report can reopen it, or offer a new gesture.
      const here = visit.current;
      visit.report(roomPresence(packet, {...here, allows:here.allows.filter(visit.offer().can)}));
      return perception;
    }
  }

  function deliver({id, at, step, remark}, packet, now) {
    const { client, revision, cue } = packet;
    if (packet.op === "near" && !step && !remark) return {ok:true};
    const focus = step?.focus;
    const shown = focus && at + focusSpan[focus];
    const reply = {ok:true, id, revision, cue, focus:focus ?? "stay", remaining:shown ? remaining(shown, now) : 0};
    if (step?.skill || step?.touch) {
      reply.actionRemaining = remaining(at + fresh, now);
      if (step.skill) reply.skill = step.skill;
      if (step.touch) reply.touch = step.touch;
    }
    if (remark) reply.remark = remark;
    if (shown || remark) {
      // The window now owns presentation. A later change in availability
      // cannot rewrite a completed caption that is still being confirmed.
      receipts.set(id, {client, revision, until:now + caption, shown, displayed:remark});
    }
    return reply;
  }

  function confirm({op, client, id, revision}, now) {
    const sent = receipts.get(id);
    if (!sent || sent.client !== client || sent.revision !== revision) return reject("stale");
    const field = op === "shown" ? "shown" : "displayed";
    const proof = sent[field];
    if (!proof) return reject("stale");
    if (field === "shown" && (now >= proof || revision !== l.habitat.revision)) return reject("stale");
    const j = l.journal;
    if (!j.safe(j.shown, id, now, field)) return reject("unconfirmed");
    delete sent[field];
    if (!sent.shown && !sent.displayed) receipts.delete(id);
    if (field === "displayed") {
      const at = Math.trunc(now * 1000);
      l.displayed = [...l.displayed.filter(row => row.at > at - day * 1000), {at, text:proof}].slice(-4);
      l.persist();
    }
    return {ok:true};
  }

  function report(packet, now) {
    expire(now);
    const {op, client} = packet;
    if (op === "shown" || op === "spoken") return confirm(packet, now);
    if (op === "gone") {
      if (peer && peer.client !== client) return reject("stale");
      const leaving = packet.depart && departure?.client === client;
      if (!leaving && !peer) return {ok:true};
      disconnect();
      if (leaving) {
        departure = undefined;
        l.departed = Math.trunc(now);
        l.persist();
      }
      return {ok:true};
    }
    if (op !== "near") return reject("invalid");
    if (!matchesScene(packet)) return reject("stale");
    if (!pair(client)) return reject("busy");
    // Three coarse changes are enough to describe how someone arrived here.
    // Repeated identical heartbeats must not keep a past activity alive.
    const before = peer.report;
    const presence = roomPresence(packet);
    if (presence.at === "near") {
      const activity = packet.visitor?.activity;
      if (packet.cue !== before?.cue) nearby.push({at:now, fact:packet.cue});
      if (before?.visitor && activity && activity !== "free" && activity !== before.visitor.activity) {
        nearby.push({at:now, fact:activity});
      }
      if (nearby.length > 3) nearby.splice(0, nearby.length - 3);
    } else nearby.length = 0;
    const {cue, visitor, sky, roomActivity} = packet;
    peer.report = {at:now, cue, visitor, sky, roomActivity};
    visit.report(presence);
    departure = presence.sharing ? {client, at:now} : undefined;
    if (departure && l.departed) {
      l.departed = 0;
      l.persist();
    }
    const reply = waiting ? deliver(waiting.read(), packet, now) : {ok:true};
    waiting = undefined;
    if (visit.shared) reply.witness = visit.shared.witness;
    return reply;
  }

  function begin(kind, packet, now) {
    expire(now);
    const explicit = kind === "visit" || kind === "call";
    if (explicit) {
      if (!matchesScene(packet)) return reject("stale");
      const last = kind === "visit" ? "last_visit" : "last_attention";
      if (l[last] && now - l[last] < (kind === "visit" ? 900 : 45)) return reject("cooldown");
      if (!pair(packet.client)) return reject("busy");
      l[last] = Math.trunc(now);
      l.persist();
    }
    const source = explicit ? packet : peer?.report;
    const presence = explicit ? roomPresence(packet) : visit.current;
    const cue = source?.cue;
    const offer = visit.offer(explicit ? presence : undefined);
    const original = explicit ? undefined : visit.shared;
    const address = (explicit || recent(now)) && offer.can("say");
    const maySpeak = () => address && offer.can("say") && (!original || original === visit.shared);
    const visitor = source?.visitor;
    const recentNearby = nearby.filter(row => now - row.at < 18).map(row => row.fact);
    const companyNow = company(now);
    const seen = {
      event:explicit ? (kind === "visit" ? "arrival" : "call") : source ? "presence" : "clock",
      cue, contact:address ? cue : undefined, company:companyNow,
      sky:companyNow === "near" ? peer.report.sky : undefined,
      ...(visitor ? {visitor} : {}),
      ...(source?.roomActivity ? {roomActivity:source.roomActivity} : {}),
      ...(recentNearby.length ? {recentNearby} : {}),
    };
    let done = false;

    function valid(at) {
      expire(at);
      if (done) return false;
      if (explicit) return offer.valid && at - now < heartbeat;
      if (kind === "ambient") return !!original && offer.inPlace && maySpeak();
      return !source || offer.valid && (!original || original === visit.shared);
    }

    // Attention is distinct from physical action. A voice can ask to be
    // listened to, but can never grant permission to touch a visitor.
    function attentive() {
      return maySpeak() && (explicit && presence.at !== "near" || offer.inPlace);
    }
    function choices(at) {
      if (!valid(at)) return [];
      const list = attentive() ? ["glance", "listen"].map(focus =>
        ({verb:focus, target:{id:"visitor"}, step:{id:"room." + focus, focus}})) : [];
      if (kind === "ambient") return list;
      for (const id of presence?.allows ?? []) {
        if (!offer.can(id)) continue;
        if (touches.includes(id)) {
          list.push({verb:id, target:{id:"visitor"}, step:{id, touch:id}});
        } else if (explicit || id === "stand") {
          const target = hd0SkillObject(id);
          list.push({verb:isHD0Destination(id) ? "move" : id, target, step:{id, skill:id}});
        }
      }
      return list;
    }

    function inspect({action, object, scene}, at) {
      const available = choices(at);
      const objects = new Map((scene?.objects ?? []).map(o => [o.id, o]));
      const verbs = new Set(scene?.verbs);
      for (const {target,verb} of available) {
        verbs.add(verb);
        if (!target) continue;
        const {id} = target;
        const ref = objects.get(id) ??
          (id === "visitor" ? {id, label:"访客", state:cue} : {...target, state:""});
        objects.set(id, {...ref, verbs:[...(ref.verbs ?? []), verb]});
      }
      if (object) return objects.get(object);
      const view = {objects:[...objects.values()], verbs:[...verbs]};
      if (action !== "inspect") view.description = scene?.description ?? "房间";
      return view;
    }

    function act(action, object, at) {
      return choices(at).find(option => option.verb === action &&
        (option.target?.id === object || object === undefined && option.step.focus))?.step;
    }

    function permitted(step) {
      if (step && (step.focus ? attentive() : offer.can(step.id))) return step;
    }

    function finish(turn, answer, clock) {
      const at = clock();
      const expired = {status:"expired", reply:explicit ? reject("expired") : undefined};
      if (!valid(at)) return turn.receipt ? {status:"ok"} : expired;
      done = true;
      const remark = maySpeak() && publicLine(turn.q, answer.speech, answer.note);
      const step = permitted(turn.pending);
      const j = l.journal;
      if (!turn.receipt) {
        // Only a standalone remark survives a changed object in an otherwise
        // unchanged physical scene. A completed World action already has its own row.
        if (!l.currentFrame(turn) && (turn.revision !== l.habitat.revision || turn.pending || !remark)) return expired;
        if (!remark && !step && (turn.pending || answer.speech && address && !maySpeak())) return expired;
        if (remark || step) j.safe(j.selected, {...step, publicLine:remark}, l, at);
      }
      const id = j.key;
      if (!explicit && (!id || !step && !remark)) return {status:"ok"};
      if (!id) return {status:"failed", reply:reject("unconfirmed")};
      if (explicit) return {status:"ok", reply:deliver({id, at, step, remark}, packet, at)};
      // A later poll can revoke either part independently, never add a choice.
      waiting = {until:at + fresh, read:() => ({id, at, step:permitted(step), remark:maySpeak() && remark})};
      return {status:"ok"};
    }

    return {observe:() => seen, valid, inspect, act, finish};
  }
  return {begin, report, serve, shared, company, clear};
}

// Public-line validation is shared with the publishing boundary.

export function copiesPrivate(text,q,note) {
  return copies(text,[q.onMind,q.lines,q.items,q.book,q.previous,q.memories,q.review,q.events,note]);
}

// A line of speech is optional, independent of any gesture.
export function publicLine(q,raw,note) {
  if (!q.contact || !hd0Remark(raw) || /\p{Z}/u.test(raw.replaceAll(" ","")) || /[\x60]|\p{Nd}{6}/u.test(raw)) return null;
  const text = raw.trim();
  if (/^[（(]/u.test(text)) return null;
  if ([...text].length >= 4 && copiesPrivate(text,q,note)) return null;
  return text;
}
