// Only the small button crosses a scene snapshot. A different tab, a
// restored snapshot or a replaced room has no corresponding conversation.
const waiting = new WeakMap();

export function offer(house, proposal) {
  if (house.ask) return false;
  const button = { id: proposal.id };
  waiting.set(house, { ...proposal, button });
  house.ask = button;
  return true;
}

export function answer(house, yes) {
  const request = waiting.get(house);
  const agreed = yes === true && request && request.button === house.ask && request.possible();
  waiting.delete(house);
  delete house.ask;
  if (!request) return false;
  if (agreed) return request.start();
  request.cancel(yes ? "changed" : "declined");
  return false;
}

export function pending(house) {
  const request = waiting.get(house);
  if (request && request.button === house.ask && request.possible()) return request;
  if (request || house.ask) answer(house, false);
}

// 'away' means standing in this room. Leaving means no person at all.
export function samePlace(before, now) {
  return !!before && !!now && before.seat === now.seat && before.slot === now.slot;
}

// Only an activity that shares a prop belongs to that prop. A page turn
// leaves the volume in hand; a record changing sides ends that listening offer.
export function sameSource(kind, before, now) {
  if (kind === "read") return before.book === now.book;
  if (kind === "listen") return before.record === now.record && before.side === now.side;
  return true;
}
