import {
  advanceContact,
  placePath,
  takePath,
  turnPath,
  sampleTransfer,
  sampleLeaf,
  startContact,
} from "../../../../packages/ema/src/expression/contact.ts";

// World-space endpoints come from the shelf / actor adapter. The inverse
// transfer and its visual projection use the very same displacement curve.
export { placePath };
export const transferPath = (f) => (f.phase === "lifting" ? takePath : placePath);
export function handoff(f) {
  const u = f.contact?.progress ?? Math.min(1, f.t / placePath.seconds);
  return sampleTransfer(u, f.phase === "lifting");
}

export function turnStep(b, dt, command) {
  b.turn = advanceContact(turnPath, b.turn ?? startContact(), dt, command);
  b.fold = sampleLeaf(b.turn.progress).fold;
  return b.turn.state;
}

// A reported action is already committed. Animate only adjacent observations;
// this transient projection cannot edit a bookmark, acquire a loan or enqueue
// a second action. A missed interval, new owner or other action supersedes it.
export function observedLeaf(previous, next) {
  if (
    previous?.id == null ||
    previous.id !== next?.id ||
    previous.open !== 1 ||
    next.open !== 1 ||
    Math.abs(previous.page - next.page) !== 1
  )
    return;
  next.displayTurn = {
    id: previous.id,
    title: previous.title,
    color: previous.color,
    open: 1,
    page: previous.page,
    lines: previous.lines,
    fold: 0,
    dir: Math.sign(next.page - previous.page),
    next: next.page,
    newLines: next.lines,
  };
}

export function tickObserved(actor, dt, interrupted = false) {
  const leaf = actor.book?.displayTurn;
  if (leaf && (interrupted || actor.book.open !== 1 || turnStep(leaf, dt) === "arrived"))
    delete actor.book.displayTurn;
  const f = actor.displayTransfer;
  if (!f) return;
  f.contact = advanceContact(transferPath(f), f.contact, dt);
  if (interrupted || f.contact.state === "arrived") delete actor.displayTransfer;
}

// A pause parks the object and vacates the hands. A hold freezes only the
// current contact; speech, gaze, time and the other actor remain independent.
export function contactState(s, j) {
  const f = s.activities?.flow;
  if (f?.actor === j) return f.contact?.state;
  return s.activities?.actors[j]?.book?.turn?.state;
}

export function contactCommand(s, j, command) {
  const f = s.activities?.flow;
  if (f?.actor === j) {
    if (!f.contact) return false;
    f.contact = advanceContact(transferPath(f), f.contact, 0, command);
    if (command === "cancel") {
      f.auto = false;
      f.cancelled = true;
    }
    return true;
  }
  const b = s.activities?.actors[j]?.book;
  if (!b?.newLines) return false;
  turnStep(b, 0, command);
  return true;
}
