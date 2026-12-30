import { describeWorldFacts } from "../../../../packages/ema/src/world-actions.ts";
import { hd0SceneFacts, hd0Company, hd0Gestures, hd0Join, hd0Stage, hd0Writes } from "../../../../packages/ema/src/worlds/hd0-actions.ts";
import { actors, placeOf } from "./activity-model.mjs";
import { tickAffection, visitorBoundary } from "./affection.mjs";
import { touches } from "./affection-policy.mjs";
import { jointPhase, nextSkills, openSkills, residentAllowed, startSkill, stillAvailable, stopSkill, watchSkill } from "./capabilities.mjs";
import { immediate } from "./receipts.ts";
import { cancelPreparation, choice, feedback, followThrough, withdraw, yieldFor } from "./intent.mjs";
import { answer, askToJoin, pending, samePlace, sameSource } from "./consent.ts";
import { residentLabel } from "./label.mjs";
import { releaseFocus, sceneSignal, stepFocus, voiceFocus } from "./parallel.mjs";
import { assignLeg, legReady, ownsLeg, retireJourney } from "./places.mjs";
import { cleanMotion } from "./room-policy.mjs";
import { sharedIntent } from "./shared.mjs";
import { teaBusy, teaIntent } from "./tea.mjs";
import { available } from "./transitions.mjs";
import { visitorActivity } from "./visit-actions.mjs";

const live = s => s?.house?.revision >= 0 && !s.house.local && !s.rehearsal;
const seated = (s, j) => placeOf(s, j) === "sofa" && s.places.roles[j].down > .93;
const notice = (s, text) => { s.house.pairNote = { text, at: s.now }; };

// Keep the actual people and their props local. An activity caption can
// change while a lamp fades without anyone changing seats or books.
function position(s, j) {
  const place = placeOf(s, j);
  const seat = ["sofa", "desk", "bed"].includes(place) ? place : "away";
  return { seat, slot: seat === "away" ? undefined : s.places?.roles[j]?.slot };
}

function visitorAt(s) {
  const me = actors(s)[0];
  const record = me.listening && s.vinyl?.phase === "playing" ? s.vinyl : null;
  return { ...position(s, 0), task: me.task, book: me.book?.id, record: record?.selected, side: record?.side };
}

export function surroundings(s, visitor) {
  if (!live(s)) return;
  const { seat } = visitor ?? position(s, 0), me = actors(s)[0];
  const reading = me.task === "read" && me.book?.phase === "read" && s.library.loans?.[0] === me.book.id;
  const music = me.listening && s.vinyl?.phase === "playing";
  return { seat, activity: visitorActivity(s, me, seat, reading, music) };
}

function scene(s) {
  if (!live(s)) return { live: false, revision: "absent" };
  const h = s.house, visitor = visitorAt(s), resident = position(s, 1);
  const resting = s.night?.slots?.some(Boolean);
  const phase = h.withdrawn ? "interrupted" : h.pair?.phase ?? jointPhase(s) ??
    (h.moving || h.affection || resting ? "blocked" : "solo");
  const free = available(s, 1) && !s.activities.shared && !teaBusy(s) && !h.pair && !h.affection
    && !resting && h.held == null && !actors(s)[1].book && !actors(s).some(a => a.task === "nap");
  return {
    ...surroundings(s, visitor), fish: resident.seat, phase, visitor, resident,
    live: !h.changed, revision: h.discontinuity ?? 0, free, seated: seated(s, 0),
  };
}

function facts(s, { seat, activity, fish }, near) {
  const awareness = sceneSignal(s, near), doing = s.house.dwelling?.active?.[0];
  return { seat, activity, fish, ...(awareness && { awareness }), ...(doing && { doing }) };
}

export function objectPreview(s) {
  return live(s) ? describeWorldFacts(hd0SceneFacts(facts(s, scene(s)))) : "";
}

// A draft, a recovered line and an autonomous action never become a visitor
// request. The room keeps only the current exchange, never the words.
const conversations = new WeakMap();

export function softenSpeech(s) {
  const h = s?.house;
  if (!h) return;
  conversations.delete(h);
  releaseFocus(s);
  if (h.beat && h.beat.out == null) h.beat.out = s.now;
}

export function commitVisitor(s, words) {
  if (!live(s) || typeof words !== "string") return;
  const h = s.house;
  softenSpeech(s);
  h.withdrawn = visitorBoundary(s, words);
  if (h.withdrawn) return pauseCompany(s);
  if (words.trim()) conversations.set(h, { incoming: true });
}

export function currentTurn(s, turn) {
  return live(s) && turn?.house === s.house && !s.house.changed && conversations.get(s.house) === turn.conversation;
}

function stillHere(s, before) {
  return before.revision === (s.house.discontinuity ?? 0) &&
    samePlace(before.visitor, position(s, 0)) && samePlace(before.resident, position(s, 1));
}

export function offerTurn(s, near) {
  if (!live(s)) return;
  const h = s.house, waiting = pending(s), selected = choice(s);
  const conversation = conversations.get(h) ?? {};
  conversations.set(h, conversation);
  const only = selected ? hd0Gestures.map(action => action.id) : undefined;
  let here;
  const { port, trace } = openSkills(s, () => (here = scene(s)), "studio", only);
  if (!selected && !waiting) conversation.open = here;
  const view = { v: 2, ...facts(s, here, near), phase: here.phase, actions: port.menu.available };
  if (waiting) view.pending = waiting.skill;
  else {
    const result = feedback(s);
    if (result) view.feedback = result;
    if (view.actions.includes("break_activity")) {
      const goals = nextSkills(s, here);
      if (goals.length) {
        view.goals = goals;
        trace.routes(goals);
      }
    }
  }
  const directed = conversation.incoming === true;
  conversation.incoming = false;
  return { house: h, scene: here, view, port, trace, conversation, directed, waiting, selected,
    revision: h.revision, serial: h.dwelling?.rev };
}

export function finishFocus(s, turn, focus) {
  if (!currentTurn(s, turn) || !stillHere(s, turn.scene)) return;
  const choice = cleanMotion(turn.view, { focus })?.focus;
  if (choice) voiceFocus(s, choice);
}

export function confirmCompany(s, yes) {
  return s?.house ? answer(s, yes === true) : false;
}

// All local motions, whether chosen in conversation, after an agreement or
// without a word, go through the same body and the same completion receipt.
function perform(s, port, skill, id, source = "studio") {
  const result = port.choose(skill, action =>
    startSkill(s, action, port, id, key => join(s, key, id), source));
  immediate(s, port);
  return result.stage === "started";
}

function propose(s, turn, skill, id, present) {
  const asked = askToJoin(s, {
    question: { skill, id },
    here() {
      if (!live(s) || s.house !== turn.house || !present(false) || !stillHere(s, turn.scene)) return false;
      const here = scene(s);
      return stillAvailable(s, here, skill) && sameSource(hd0Join[skill], turn.scene.visitor, here.visitor);
    },
    decide(reason) {
      if (!reason) return perform(s, turn.port, skill, id);
      turn.trace({ id: skill, stage: "cancelled", reason });
      return false;
    },
  });
  if (asked) turn.trace({ id: skill, stage: "pending" });
  return false;
}

// The owner already knows the chosen operation. Never submit an object,
// another action or a fabricated success in place of that opaque turn id.
function write(s, turn, skill, id, commit, present) {
  const { port, trace, house, serial, revision } = turn;
  const goal = turn.view.goals?.includes(skill);
  const result = port.choose(goal ? "break_activity" : skill, () => {
    if (!commit || house.dwelling?.rev !== serial || house.revision !== revision) return false;
    if (goal) {
      if (!nextSkills(s, scene(s)).includes(skill)) return false;
      return yieldFor(s, {
        goal: skill, trace, send: () => commit(id),
        here(waiting) {
          if (!live(s) || s.house !== house || house.moving || house.changed || house.withdrawn || !present(waiting)) return false;
          const me = actors(s)[0], before = turn.scene.visitor;
          if (touches.includes(skill) && (me.task !== before.task || me.book?.id !== before.book)) return false;
          return stillHere(s, turn.scene);
        },
        start(report) {
          const next = openSkills(s, () => scene(s), "studio", [skill], report);
          return perform(s, next.port, skill, id);
        },
      });
    }
    Promise.resolve(commit(id)).then(receipt => {
      if (receipt?.ok === true) trace({ stage: "registered" });
      else port.report("failed", receipt?.reason === "busy" ? "busy" : "unconfirmed");
    }, () => port.report("failed", "unconfirmed"));
    return true;
  });
  return result.stage === "started";
}

export function answerTurn(s, turn, motion, id, commit, present = () => true) {
  if (!turn?.port || turn.spent || turn.port.receipt.stage !== "offered") return false;
  turn.spent = true;
  if (turn.conversation.open === turn.scene) delete turn.conversation.open;
  const skip = () => { turn.port.choose(null, () => false); return false; };
  if (!currentTurn(s, turn) || s.house.withdrawn || !present(false)) return skip();
  const selected = cleanMotion(turn.view, motion);
  if (!selected) return skip();
  if (selected.cancelGoal) {
    skip();
    return withdraw(s, turn.selected, () => stopSkill(s, "interrupted", "resident"));
  }
  const { skill, reply, focus } = selected;
  if (!stillHere(s, turn.scene) || (reply && (!turn.directed || s.house.ask))) return skip();
  if (focus) {
    voiceFocus(s, focus);
    turn.trace({ stage: focus });
  }
  if (selected.answer) {
    skip();
    return turn.directed && !!turn.waiting && pending(s) === turn.waiting
      && confirmCompany(s, selected.answer === "accept");
  }
  if (!skill) return skip();
  if (turn.view.goals?.includes(skill) || (s.house.dwelling && hd0Writes(skill)))
    return write(s, turn, skill, id, commit, present);
  // Taking an empty seat moves only the resident. Entering the other
  // person's activity is different: it requires their independent choice.
  if (!reply && ((Object.hasOwn(hd0Join, skill) && skill !== "sit_with") || hd0Company.some(a => a.id === skill)))
    return propose(s, turn, skill, id, present);
  return perform(s, turn.port, skill, id);
}

export function residentActions(s) {
  if (!live(s)) return [];
  const here = scene(s), actions = [];
  for (const { id } of hd0Stage) {
    if (residentAllowed(s, here, id)) actions.push(id);
  }
  if (actions.includes("look") && !s.house.affection && !s.house.speechFocus) actions.push("glance", "listen");
  return actions;
}

export function residentSkill(s, skill, id, onEnd, signal) {
  if (signal?.aborted || !live(s) || !residentAllowed(s, scene(s), skill)) return false;
  const { port, trace } = openSkills(s, () => scene(s), "resident", [skill]);
  const cancel = () => stopSkill(s, "interrupted", "visitor", port);
  const detach = () => signal?.removeEventListener("abort", cancel);
  trace.onEnd = (...args) => { detach(); onEnd?.(...args); };
  signal?.addEventListener("abort", cancel, { once: true });
  const started = perform(s, port, skill, id, "resident");
  if (!started) detach();
  return started;
}

export function pauseCompany(s) {
  stopSkill(s);
  endCompany(s);
}

export function endCompany(s, reason = "已停下") {
  const h = s?.house;
  if (!h) return;
  softenSpeech(s);
  cancelPreparation(s);
  answer(s, false);
  const pair = h.pair;
  if (!pair) return;
  delete h.pair;
  delete h.arrival;
  retireJourney(s, pair);
  if (pair.tea && pair.tea === s.tea && teaBusy(s)) teaIntent(s, "release");
  if (pair.shared && s.activities.shared === pair.shared) {
    if (pair.kind === "listen") actors(s)[1].listening = pair.wasListening;
    sharedIntent(s, "life:end", () => {});
  }
  notice(s, reason);
}

// The existing book, record, drink and seat controllers own the physical
// work. Keep their actual instances so cancellation cannot end a later job.
function join(s, skill, id) {
  if (skill === "leave") {
    endCompany(s, residentLabel + "结束了共同活动");
    return true;
  }
  const kind = hd0Join[skill];
  const pair = { kind, id, phase: "joining", visitor: visitorAt(s) };
  if (kind === "read" || kind === "listen") {
    pair.wasListening = actors(s)[1].listening;
    sharedIntent(s, "activity:join:1:" + kind, () => {});
    const c = s.activities.shared;
    if (c?.id !== kind || c.owner !== 0 || c.job?.actor !== 1) return false;
    pair.shared = c;
  } else if (kind === "tea") {
    if (s.tea) return false;
    teaIntent(s, "tea:brew:1");
    if (s.tea?.maker !== 1) return false;
    pair.tea = s.tea;
    pair.tea.offerOnly = true;
  } else if (kind !== "sit" || !assignLeg(s, pair, "herSofa")) return false;
  s.house.pair = pair;
  notice(s, residentLabel + (kind === "tea" ? "去准备茶了" : "愿意一起坐"));
  return true;
}

function stepPair(s, pair) {
  const { kind, shared, tea } = pair;
  if (!seated(s, 0)) return endCompany(s);
  if (pair.phase === "joining") {
    const visitor = visitorAt(s);
    if (!samePlace(pair.visitor, visitor) || !sameSource(kind, pair.visitor, visitor))
      return endCompany(s, "现场有变化，已停下");
  }
  if (shared) {
    if (s.activities.shared !== shared || (kind === "listen" && s.vinyl?.phase !== "playing"))
      return endCompany(s);
    if (shared.members.length !== 2) {
      if (!shared.job) endCompany(s);
      return;
    }
    if (kind === "read" && shared.blend < 1) return;
  }
  if (tea) {
    if (s.tea !== tea || tea.stopped) return endCompany(s);
    if (!tea.delivered || tea.phase !== "served") return;
  }
  if (pair.travelId) {
    if (!ownsLeg(s, pair, 1) || s.places.blocked > s.now) return endCompany(s);
    if (!legReady(s, pair, 1)) return;
    retireJourney(s, pair);
  }
  if (!seated(s, 1)) {
    if (pair.phase === "joined" || s.places.blocked > s.now) endCompany(s);
    return;
  }
  if (pair.phase === "joined") return;
  const [visitor, resident] = s.places.roles;
  if (![0, 1].includes(resident.slot) || resident.slot === visitor.slot) return endCompany(s);
  pair.phase = "joined";
  notice(s, { read: "一起看书", listen: "一起听歌", sit: "一起坐着", tea: "两杯茶已送到" }[kind]);
  if (pair.id) s.house.arrival = {
    id: pair.id, revision: s.house.revision, kind,
    seat: resident.slot === 0 ? "sofaWindow" : "sofaInner",
  };
}

export function tickCompany(s) {
  const h = s.house;
  if (!h) return;
  stepFocus(s);
  if (h.affection) tickAffection(s);
  if (h.changed || !live(s)) {
    endCompany(s, residentLabel + "的安排有了变化");
    watchSkill(s);
    delete h.changed;
    return;
  }
  // Leaving the book and later returning to it cannot revive a reply
  // that was still being written. An accepted action owns its own journey.
  const open = conversations.get(h)?.open;
  if (open && !stillHere(s, open)) conversations.delete(h);
  pending(s);
  if (h.pair) stepPair(s, h.pair);
  watchSkill(s);
  followThrough(s);
}
