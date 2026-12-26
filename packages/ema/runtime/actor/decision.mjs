import { planInterval, planDeadline, retryAttention } from "../../src/cognition/attention.ts";
import { key, record, reject } from "../io.mjs";
import { midnight } from "./energy.mjs";
import { FAULTS, reflection } from "./memory.mjs";
import { publicLine } from "./contact.mjs";
import * as course from "./course.mjs";
import * as d from "../hd0/dwelling.mjs";

// Change frames, a foreground invitation, and an autonomous deadline all
// enter one session. A visible change never calls the model directly.
export async function focus(actor,kind,now,clock,idea=null) {
  if (actor.turn || actor.closed || actor.prevent || actor.attention.foreground.size) return reject("busy");
  const normal=kind==="timer", direct=kind==="visit" || kind==="call";
  const j=actor.journal, c=actor.contact, prior=actor.fault;
  const turn=actor.turn={kind,start:now,idea,session:c.session,serial:actor.dwelling.rev,revision:actor.habitat.revision};
  let status="interrupted", failure="transport", renew;
  j.safe(j.begin,actor,now,normal?null:kind);
  try {
    if (!normal && j.key==null) { status="failed"; return reject("unconfirmed"); }
    if (kind==="visit") actor.last_visit=Math.trunc(now);
    if (kind==="call") actor.last_attention=Math.trunc(now);
    const rid=actor.energy?.hold(now);
    if (actor.energy && rid==null) {
      renew=midnight(now);
      status="budget";
      return reject("budget");
    }
    if (normal) {
      actor.last_call=Math.floor(now);
      actor.pause="在想下一件事";
    }
    const q=turn.q=actor.question(now,turn);
    if (normal) {
      reflection.offer(actor,q,now);
      turn.offered=new Set(Object.keys(q.onMind));
      const bank=q.associationBook={now:Math.floor(now),graph:actor.associations};
      if (c.sky && c.enabled && c.visitor && ["near","beside"].includes(q.contact) &&
          now>=c.sampled && now-c.sampled<9 && c.until>now) bank.sky=c.sky;
      course.attach(actor,q,now,j.key,true);
    } else c.offer(actor,turn,now);
    actor.persist();
    actor.emit(now);
    j.safe(j.offered,actor,q);
    const answer=await actor.brain(structuredClone(c.view.offer(actor,q,now)));
    if (actor.closed && actor.active) return;
    if (actor.active && !actor.active()) throw Error("invalid_binding");
    j.safe(j.context,answer);
    const cause=answer?.cause??answer?.error;
    failure=FAULTS.includes(cause)?cause:"usage";
    if (answer?.error && answer.renew) {
      status="budget";
      renew=answer.renew;
      return reject("budget");
    }
    if (actor.energy) actor.energy.settle(rid,answer?.usage);
    if (answer?.error) throw Error("decision failed");
    failure=normal?"action":"format";
    if (!record(answer?.plan)) throw Error("invalid decision");
    if (normal) {
      const interval=planInterval(answer.plan);
      actor.pause="正在翻看";
      const result=await applyPlan(actor,answer,interval,clock);
      actor.next=planDeadline(interval,result);
      actor.fault=null;
      actor.errors=0;
      status="ok";
    } else {
      const done=clock();
      status=await c.accept(actor,turn,answer,done);
      if (direct) return status==="ok" ? c.reply(actor,done) : reject(status==="expired"?"expired":"unconfirmed");
    }
  } catch (err) {
    if (actor.closed && actor.active) return;
    if (actor.binding && ["invalid_binding","disconnected","budget_limit","pricing_missing","model_missing"].includes(err.message)) throw err;
    status=err.blocked?"blocked":"failed";
    return reject(err.blocked?"budget":"unconfirmed");
  } finally {
    const at=clock();
    if (status!=="interrupted") {
      if (status==="blocked") actor.prevent=true;
      if (normal) {
        actor.pause="";
        if (status!=="ok") {
          const result=retryAttention(actor.errors,{now:at,renew,error:failure,blocked:actor.prevent});
          status=result.stage;
          actor.fault=result.fault;
          actor.errors=result.errors;
          actor.next=result.next;
          actor.until=false;
          if (status==="budget") actor.notice="今日额度预留不足，明天再想";
          else {
            actor.outcome="deferred";
            if (actor.prevent) actor.notice="用量超出预留，已暂停自主请求";
            else if (!actor.notice || failure!=="action") actor.notice="自主决定暂时不可用，保留上次位置";
          }
        }
      } else {
        if (status==="failed" || status==="blocked") actor.fault=failure;
        // No retry loop for an unaffordable or unrecordable glance.
        if (kind==="ambient" && !turn.q) actor.attention.skip(actor,idea);
      }
      j.safe(j.finish,actor,at,status,turn.edit);
      if (!normal && !actor.prevent) actor.fault=prior;
      actor._continuous_at=undefined;
      actor.turn=null;
      actor.persist();
      actor.emit(at);
    } else actor.turn=null;
  }
}

async function applyPlan(actor,answer,interval,clock) {
  const {q,offered,serial,session}=actor.turn, plan=answer.plan, j=actor.journal;
  if (Object.hasOwn(plan,"publicLine")) {
    const line=publicLine(q,plan);
    if (line) plan.publicLine=line;
    else delete plan.publicLine;
  }
  if (typeof plan.note==="string" && reflection.copies(plan.note,[...actor.retrospect.memories.map(m=>m.feeling),plan.review]))
    delete plan.note;
  const proposal=reflection.accept(actor,q,answer,j.key);
  j.safe(j.selected,plan,answer.lifeUpdate?.audit);
  const [edit,reading]=await actor.run_plan(plan,clock(),{offered,interval,serial});
  actor.turn.edit=edit;
  const now=clock();
  if (actor.contact.session===session) {
    actor.contact.commit(actor,q,plan,now);
    actor.contact.view.resolve(actor,q,answer,now);
  }
  const audit=course.finish(actor,q,answer,plan,j,now,true);
  const info=reflection.commit(actor,proposal,edit,now,q);
  if (info) j.safe(j.reviewed,info);
  if (!d.IDS.includes(plan.action)) actor.record(plan.action,"applied",now,"life",j.key);
  const linked=answer.associationUpdate, graph=linked?.graph;
  if (graph?.v===1 && Array.isArray(graph.links) && graph.links.length<=32 && key(graph.scope) &&
      Buffer.byteLength(JSON.stringify(graph))<=32768) {
    actor.associations=graph;
    j.safe(j.associated,linked.audit);
  }
  const job=actor.dwelling.current;
  return job && job.key===j.key && job.id===plan.action ? {now,reading,duration:job.end-job.start,audit}:{now,reading};
}
