// Only a fresh, explicitly enabled heartbeat may open or accept an opportunity.
// Shared object writes supply evidence, never messages, commands or model calls.
import { Window, permitted, SETTLE } from "./observation-window.mjs";
import { pick, length, publicLine } from "./contact.mjs";
import { record } from "../io.mjs";
import * as dwelling from "../hd0/dwelling.mjs";
import * as association from "./association.mjs";
import * as course from "./course.mjs";

const MAX_AGE = 21;
const nearby = cue => cue === "near" || cue === "beside";

export class Pulse {
  buffer = new Window();
  tickets = new Map();
  job = null;
  session = null;
  phase = null;
  stamp = 0;
  generation = 0;

  discard(now,phase = null) {
    this.generation++;
    this.buffer.clear();
    this.tickets.clear();
    this.phase = phase;
    this.stamp = now;
  }

  open(l,now) {
    const c = l.contact;
    return c.enabled && (c.cue === "room" || (nearby(c.cue) && !!c.visitor)) && c.until > now &&
      c.place === l.habitat.at && !l.prevent && !l.errors && l.dwelling.current?.id !== "sleep";
  }

  changed(l,client,prior,now,changes) {
    const c = l.contact;
    if (c.cue === "room" || !this.open(l,now) || c.client !== client || now-c.sampled > 11) return;
    if (this.session !== c.session) {
      this.discard(now);
      this.session = c.session;
    }
    if (!this.buffer.view(now).length) this.tickets.clear();
    for (const delta of changes) {
      if (!this.buffer.add(delta,now,l.dwelling.rev)) continue;
      const ticket = association.take(prior,l.dwelling,delta,l);
      if (ticket) this.tickets.set(delta.fixture,ticket);
      if (delta.after > delta.before && delta.field === "otherCupMl") this.tickets.delete(delta.fixture);
      this.generation++;
      this.phase = this.buffer.facts.size ? "batch" : null;
      this.stamp = now;
    }
  }

  observe(l,q,now) {
    if (this.session !== l.contact.session || !nearby(q.contact) || !this.open(l,now)) return;
    const rows = this.buffer.view(now);
    if (!rows.length) return;
    q.nearbyChanges = rows;
    association.annotate(l,q,association.match(l,rows,this.tickets,now),now);
  }

  status(l,now) {
    if (l.contact.cue === "room" || this.job?.rows.length === 0 || !this.open(l,now) ||
        this.session !== l.contact.session || !this.phase || now-this.stamp > 45) return null;
    const rows = this.phase === "thinking" && this.job ? this.job.rows : this.buffer.view(now);
    if (this.phase === "batch" && !rows.length) return null;
    return {phase:this.phase, count:rows.reduce((n,x) => n+x.count,0),
      objects:[...new Set(rows.map(x => x.object))]};
  }

  valid(l,j,now) {
    const c = l.contact;
    return this.open(l,now) && j.generation === this.generation && this.session === c.session &&
      j.rev === l.habitat.revision && j.serial === l.dwelling.rev && now >= j.start && now-j.start < MAX_AGE &&
      !l.pause && l.next-now >= 12 && j.cue === c.cue &&
      j.q.visitor?.seat === c.visitor?.seat && j.q.visitor?.activity === c.visitor?.activity;
  }

  // Polling never starts work. Settle a completed request once, even if its
  // context went stale; wait for a fresh sample before applying any decision.
  async poll(l,now,fresh = false) {
    const j = this.job;
    if (this.session !== l.contact.session || !this.open(l,now)) {
      if (this.phase || this.buffer.facts.size) this.discard(now);
    }
    if (!j?.done) return;
    const {log,q,answer} = j;
    if (!j.settled) {
      try {
        if (j.failure) throw j.failure;
        if (!record(answer) || !answer.usage) throw Error("usage");
        l.energy?.settle(j.rid,answer.usage);
        if (answer.error) throw Error("decision failed");
        log.safe(log.context,answer);
        j.settled = true;
      } catch (error) {
        if (error?.blocked === true) {
          l.prevent = true;
          l.persist();
        }
        return this.finish(l,now,l.prevent ? "blocked" : "failed");
      }
    }
    if (!this.valid(l,j,now)) return this.finish(l,now,"expired");
    if (!fresh) return;
    const p = answer.plan;
    if (!record(p) || !q.allowed.includes(p.action) || ("revision" in p && p.revision !== j.rev) ||
        p.touch || p.to || (p.action === "attention" && !pick(p)) ||
        (p.skill && (!q.socialWindow || !q.nearbySkills?.includes(p.skill) || !l.contact.local.includes(p.skill) ||
          !["glance","listen"].includes(pick(p)) || l.dwelling.current || l.habitat.hand !== null || p.action !== "attention")))
      return this.finish(l,now,"failed");
    const clean = {action:p.action, focus:pick(p), hold:length(p)};
    const line = publicLine(q,p);
    if (line) clean.publicLine = line;
    if (p.skill) clean.skill = p.skill;
    log.safe(log.selected,clean);
    if (p.action !== "attention") {
      if (!dwelling.responses(l,now,j.rows).includes(p.action)) return this.finish(l,now,"expired");
      const res=await l.command({op:"respond",key:log.key,serial:j.serial,req:{action:p.action,revision:j.rev,rows:j.rows}},now);
      if (!res.ok) return this.finish(l,now,"expired");
      l.persist();
    }
    l.contact.commit(l,q,clean,now,{key:log.key});
    l.contact.view.resolve(l,q,answer,now);
    if (q.socialWindow) course.finish(l,q,answer,clean,log,now,false);
    this.finish(l,now,"ok");
    l.emit(now);
  }

  finish(l,now,status) {
    const {log,generation} = this.job;
    this.job = null;
    log.safe(log.finish,l,now,status);
    if (generation === this.generation)
      this.discard(now,status === "ok" ? "judged" : status === "expired" ? "expired" : "failed");
  }

  sample(l,now) {
    if (!this.open(l,now)) {
      this.discard(now);
      return this.poll(l,now);
    }
    if (this.job) return this.poll(l,now,true);
    const c = l.contact;
    const idea = course.idea(l,now);
    const social = idea && idea !== l.offeredIdea && c.freeSince !== null && now-c.freeSince >= 6;
    if (this.session !== c.session) {
      if (!social) return;
      this.discard(now);
      this.session = c.session;
    }
    const rows = this.buffer.view(now);
    if (rows.length && now-this.buffer.last < SETTLE) return;
    if (!rows.length && !social) return;
    const links = association.match(l,rows,this.tickets,now);
    if (!social && !links.length && !this.buffer.ready(now)) return;
    // An imminent ordinary turn gets these observations for free.
    if (l.next-now < 45) {
      this.phase = "routine";
      return;
    }
    if (l.pause || now-Math.max(l.last_visit,l.last_attention,l.last_call) < 15) return this.discard(now,"busy");
    if (!permitted(l.pulseSlots,now)) return this.discard(now,"cooldown");

    const q = l.question(now);
    const observed = q.nearbyChanges ?? [];
    if (!observed.length && !social) return;
    q.window = true;
    // Narrow the current offer, never turn an object change into a new grant.
    // Poll repeats the check against live deadlines and occupancy before use.
    q.allowed = ["attention", ...dwelling.responses(l,now,observed,q.allowed)];
    delete q.touches;
    delete q.nearbySkills;
    delete q.review;
    if (social) {
      q.socialWindow = true;
      // Only independently executable movements already offered by this world.
      if (c.visitor && nearby(c.cue) && !l.dwelling.current && l.habitat.hand === null)
        q.nearbySkills = c.local.filter(k => ["sofa","bed","desk","stand"].includes(k));
    }

    // Separate journal cursor, not a second writer or a recovery sweep.
    const log = l.journal.fork();
    log.safe(log.begin,l,now,"ambient");
    if (log.key == null) return this.discard(now,"failed");
    const rid = l.energy?.hold(now);
    if (l.energy && rid == null) {
      log.safe(log.finish,l,now,"budget");
      return this.discard(now,"limited");
    }
    if (social) {
      l.offeredIdea = idea;
      course.attach(l,q,now,log.key,false);
    }
    // Reserve before inference. Interruption or restart cannot re-arm a link.
    l.pulseSlots = [...l.pulseSlots.filter(t => now-t < 3600),Math.ceil(now)];
    l.attended = [...l.attended.filter(v => v.until > now),
      ...links.filter(v => v.kind !== "delivery").map(({key,until}) => ({key,until}))].slice(-24);
    l.persist();
    log.safe(log.offered,l,q);
    this.buffer.clear();
    this.tickets.clear();
    this.phase = "thinking";
    this.stamp = now;
    const frame = c.view.offer(l,structuredClone(q),now);
    const job = this.job = {start:now, generation:this.generation, rev:l.habitat.revision, serial:l.dwelling.rev,
      cue:c.cue, log, rid, rows:observed, q, done:false, settled:false};
    // Promise callbacks can fill only a private result slot. All effects
    // (including accounting and invalidation) run through the owner's poll.
    job.future = Promise.resolve().then(() => l.brain(frame)).then(
      answer => { job.answer = answer; job.done = true; },
      error => { job.failure = error; job.done = true; });
    l.emit(now);
  }

  async close(l,now) {
    if (!this.job) return;
    this.discard(now);
    await this.job.future;
    await this.poll(l,now);
  }
}
