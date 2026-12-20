// Two occupants, two physical cushions, one throw. A request for company
// changes spacing, never the other person's task, reading progress or music.
import { residentJob } from "./household-state.mjs";
import { seatedZ, sofaClaimed } from "./sofa-layout.mjs";
import { personalSnapshot } from "./personal.mjs";
import { actors } from "./activity-model.mjs";
import { pillowView } from "./sofa-activities.mjs";
import { requestPillow, sitUp, tickPillow, patPillow } from "./sofa-pillow.mjs";
const pair = [0, 1];
const roles = ["我", "Astra"];
export const colors = ["雾蓝", "陶红"];
export const sides = ["窗边", "过道"];
const slide = (v, target, t) => (v < target ? Math.min(target, v + t) : Math.max(target, v - t));
const smooth = (t) => t * t * (3 - 2 * t);
const isHere = (r) => r?.seat === "sofa" && r.phase === "idle" && r.want === "sofa";
export function lounge(s) {
  if (s.sofa) return s.sofa;
  return (s.sofa = {
    requested: false,
    pillow: null,
    near: 0,
    lean: 0,
    note: "",
    until: 0,
    people: pair.map(() => ({
      window: 0,
      nap: 0,
      cover: false,
      cloth: 0,
    })),
    pads: pair.map((id) => ({ id, who: -1, at: "home", old: -1, from: "home", t: 1 })),
  });
}
const notice = (s, text) => {
  const f = lounge(s);
  f.note = text;
  f.until = s.now + 2.6;
  return true;
};
const busy = (pads, j) => pads.some((p) => p.t < 1 && (p.who === j || p.old === j));
const held = (pads, j) => pads.find((p) => p.who === j);
export const sofaLocked = (s) =>
  !!(
    s.library?.job ||
    s.daily ||
    s.reading ||
    s.wantBook ||
    s.hug ||
    s.nearPair ||
    s.wantHug ||
    s.objects?.job ||
    s.objects?.owner >= 0 ||
    s.placeQueue?.some((k) => !k.includes("Sofa"))
  );
const returned = (p) => p.at === "home" && p.t === 1;

// Reserve the actual side as soon as someone starts walking. The first
// occupant keeps their seat even if the second requests that exact spot.
export function reserveSofa(s, j, requested) {
  const [r, o] = [s.places.roles[j], s.places.roles[1 - j]];
  if (sofaClaimed(r) && r.slot != null) return;
  const side = requested ?? j;
  const rest = j === 0 && (s.house?.affection?.rest ?? s.activities?.actors[1]?.bookRest);
  const reserved = rest?.seat === "sofa" && rest.slot === side;
  const taken = reserved || (sofaClaimed(o) && (o.slot ?? 1 - j) === side);
  r.slot = taken ? 1 - side : side;
  if (taken && requested != null)
    notice(s, sides[side] + (reserved ? "放着书，坐到" : "已经有人，坐到") + sides[r.slot]);
}

function move(p, who, at) {
  if (p.who === who && p.at === at) return;
  Object.assign(p, { old: p.who, from: p.at, who, at, t: 0 });
}
export function sofaIntent(s, cmd, perform) {
  if (!cmd.startsWith("sofa:")) return false;
  const [, op, n, value] = cmd.split(":"),
    j = Number(n);
  const f = lounge(s),
    r = s.places?.roles;
  if (sofaLocked(s)) return notice(s, "先结束正在进行的共同活动或取物");
  if (["pillow", "pat"].includes(op) && !["0", "1"].includes(n)) return true;
  if (f.pillow && ["share", "cover", "fold"].includes(op))
    return notice(s, "膝枕时搭毯会跟着躺下的人，坐起后恢复");
  if (op === "pillow" && pair.includes(j)) {
    if (s.pat && !f.pillow) return notice(s, "先收手，再慢慢躺下");
    f.until = 0;
    requestPillow(s, j);
    if (!r?.every((q) => q.want === "sofa")) perform("togetherSofa");
    return true;
  }
  if (op === "rise") {
    f.until = 0;
    sitUp(f);
    return true;
  }
  if (op === "pat" && pair.includes(j)) {
    if (!patPillow(s, j, value)) return notice(s, "等躺稳了再摸摸头");
    return true;
  }
  if (op === "pair" || op === "lean" || op === "space") {
    sitUp(f);
    f.requested = op === "lean";
    if (op !== "space" && !r?.every((q) => q.want === "sofa")) perform("togetherSofa");
    return true;
  }
  if (op === "fold" || op === "share") {
    if (op === "share" && !r?.every(isHere)) return notice(s, "等两个人坐稳，再一起盖");
    for (const a of f.people) a.cover = op === "share";
    return true;
  }
  if (!pair.includes(j)) return true;
  if (op === "seat") {
    if (!["0", "1"].includes(value)) return true;
    perform((j ? "her" : "my") + "Sofa" + value);
    return true;
  }
  if (op === "up") {
    perform(j ? "herUp" : "walkOut");
    return true;
  }
  if (!isHere(r?.[j])) return notice(s, "等" + roles[j] + "坐稳再试");
  const a = f.people[j],
    p = held(f.pads, j);
  if (op === "cover") {
    a.cover = !a.cover;
    return true;
  }
  if (busy(f.pads, j)) return notice(s, "等抱枕放稳");
  if (f.pillow && ["give", "pass", "lap", "back", "put"].includes(op))
    return notice(s, "先坐起来再换抱枕");
  if (op === "put") {
    if (p) move(p, -1, "home");
    return true;
  }
  if (op === "give" || op === "pass") {
    const other = 1 - j;
    if (!p || !isHere(r[other])) return notice(s, "等两个人都坐稳，再把抱枕递过去");
    if (held(f.pads, other) || busy(f.pads, other)) return notice(s, "对方已经有抱枕了");
    const back = op === "pass" || actors(s)[other].book;
    move(p, other, back ? "back" : "lap");
    return true;
  }
  if ((op === "lap" || op === "back") && ["0", "1"].includes(value)) {
    const pad = f.pads[Number(value)];
    if (p && p !== pad) return notice(s, "先把现在这只放回去");
    if (pad !== p && !returned(pad)) return notice(s, "这只抱枕正在使用");
    if (op === "lap" && actors(s)[j].book) return notice(s, "先合上书，或用抱枕垫背");
    move(pad, j, op);
  }
  return true;
}

// Free the aisle only after both occupants have shifted back and this
// person's hands and knees are clear. Nothing belongs to the pair by default.
export function settling(s, j) {
  const f = s.sofa;
  if (!f) return false;
  const a = f.people[j];
  return !!(
    f.pillow?.k ||
    f.near ||
    f.lean ||
    a.cloth ||
    held(f.pads, j) ||
    busy(f.pads, j) ||
    a.nap ||
    a.window
  );
}

export function tickSofa(s, dt) {
  const r = s.places?.roles;
  if (!s.sofa && !r?.some((q) => q.site === "sofa" || q.want === "sofa")) return;
  const f = lounge(s);
  const free = (!s.daily || !!s.daily.lounge) && !s.reading;
  const both = free && !!r?.every(isHere);
  if (!free || (!r?.every((q) => q.want === "sofa") && !s.placeQueue?.includes("togetherSofa")))
    f.requested = false;
  tickPillow(s, dt, both, move);
  const reading = s.activities?.shared?.id === "read" && s.activities.shared.members.length === 2;
  const visit = s.house?.affection;
  const side = !!visit?.side && !visit.stopping;
  // Unlean to reach the two outside trays. Preserve the user's spacing request.
  const dining = s.itemTrip?.claim.verb === "meal" || residentJob(s)?.[0] === "meal";
  const want = !!(!dining && both && (f.requested || reading || side) && (!s.pat || reading && visit) && !f.pillow);
  // Move hips first, then incline the shoulders; reverse before standing.
  f.lean = slide(f.lean, +(want && !reading && !side && f.near > 0.69), dt / 0.71);
  if (want || f.lean < 0.34) f.near = slide(f.near, +!!want, dt / (want ? 1.14 : 0.9));
  for (const p of f.pads) {
    if (p.t < 1)
      p.t = slide(p.t, 1, dt / (p.old >= 0 && p.who >= 0 && p.old !== p.who ? 1.57 : 1.1));
    if (p.t === 1 && p.who >= 0 && (!free || !isHere(r?.[p.who]))) move(p, -1, "home");
  }
  for (const j of pair) {
    const a = f.people[j],
      role = r?.[j];
    const { task } = actors(s)[j];
    if (!free || !isHere(role)) a.cover = false;
    a.cloth = slide(a.cloth, +a.cover, dt / 0.66);
    a.window = slide(a.window, +(task === "window"), dt / 0.82);
    a.nap = slide(a.nap, +(task === "nap"), dt / 1.04);
    if (role?.seat === "sofa" && role.phase === "idle") {
      const slot = role.slot ?? j;
      const w = j ? s.a : s.p;
      // Leave the host on their cushion. The visitor closes most of the gap.
      // Blend this offset both ways; it is never a camera command.
      const bias=(s.house?.pair?.kind==="read" || side) && !s.house.local ? (r[0].slot===0?-1:1) : 0;
      if(j===0){
        // Keep the host on the outer part of their own cushion all the
        // way out, not just until the arms begin to withdraw.
        if(side)f.hugBias=bias;
        if(!f.near)delete f.hugBias;
        f.bookBias=f.hugBias??slide(f.bookBias??0,bias,dt/.9);
      }
      w.z = seatedZ(slot, smooth(f.near)) + .115*(f.bookBias??0)*smooth(f.near);
    }
  }
}

export function sofaSnapshot(s) {
  const f = lounge(s),
    r = s.places?.roles;
  const view = personalSnapshot(s);
  const people = pair.map((j) => {
    const a = f.people[j],
      p = held(f.pads, j),
      role = r?.[j];
    const slot = role?.slot ?? j;
    return {
      ...view.people[j],
      slot,
      seated: isHere(role),
      going: role?.want === "sofa",
      pad: p ? colors[p.id] + (p.at === "lap" ? "抱枕" : "垫背") : "",
      id: p?.id,
      at: p?.at,
      busy: busy(f.pads, j),
      cover: a.cover,
    };
  });
  return {
    people,
    near: f.requested,
    pillow: pillowView(s),
    both: people.every((p) => p.seated),
    locked: sofaLocked(s),
    available: f.pads.map(returned),
    top: view.top,
    note: s.now < f.until ? f.note : view.note,
  };
}
