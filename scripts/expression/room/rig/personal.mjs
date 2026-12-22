import { gripTarget } from "./grip.ts";
import { sampleLeaf } from "../../../../packages/ema/src/expression/contact.ts";
import { handoff } from "../scene/book-contact.mjs";
import { bookAside } from "./tea.mjs";
import { sharedBook } from "./shared-book.mjs";
import { landing } from "./shelves.mjs";
import { books as covers } from "./shelf-parts.mjs";
import {
  V,
  PI,
  arm,
  pitch,
  bank,
  yaw,
  rot,
  around,
  blend,
  slerp,
  smooth,
  ease,
  mix,
} from "./math.mjs";
import { pillowFrame } from "./sofa-pillow.mjs";

export function createPersonal(makeBook, profiles) {
  const books = [];
  return function pose(s, poses) {
    const c = s.activities?.shared;
    const rest =
      c?.id === "read" && c.blend > 0 && s.activities.actors[c.owner].book
        ? poses.map((g) => [...g.arms])
        : null;
    for (const j of [0, 1]) {
      const actor = s.activities?.actors[j];
      if (actor?.book || actor?.displayTransfer) books[j] ??= makeBook("personal.book." + j);
      read(s, j, poses[j], books[j], profiles[j]);
    }
    if (rest) sharedBook(s, poses, rest, books[c.owner].group);
  };
}

// A temporary support is not a shelf transfer. The adapter supplies a frozen
// seat frame, not the actor's current hand. Coordinates in metres: +z in the
// room becomes -z in the renderer. Leave room for the spine below the cover.
function supported(rest) {
  if (!rest || !(rest.k > 0)) return;
  const { seat, slot, x, z, yaw: face } = rest;
  if (![x, z, face].every(Number.isFinite)) return;
  let at, side = -1;
  if (seat === "sofa") {
    side = slot ? -1 : 1; // outer cushion, away from a seated neighbour
    at = V(x - .024, slot ? .447 : .478, -z + side * .245);
  } else if (seat === "desk") {
    // Rest sideways on the strip in front of the keyboard.
    at = V(x - .049, .736, -z + .246);
  } else if (seat === "bed") {
    at = V(x - .215, .501, -z + .067);
  } else return;
  const q = yaw(face + (seat === "desk" ? 1.5 : 1) * PI).multiply(pitch(-PI / 2));
  return { at, q, side, k: rest.k, desk: seat === "desk" };
}

function read(s, j, g, book, profiles) {
  const listener = s.activities?.actors[j],
    r = listener?.displayTransfer?.book ?? listener?.book?.displayTurn ?? listener?.book;
  const seat = s.places?.roles[j],
    onSeat = seat?.seat === "sofa",
    desk = seat?.site === "desk",
    bed = seat?.site === "bed";
  const visit = j === 1 && s.house?.affection;
  const support = r && supported(visit?.reading ? visit.rest : listener?.bookRest);
  // No blend toward a distant IK target, even on a route or at full contact.
  if (book && support?.k >= 1) {
    book.show(r);
    book.group.quaternion.copy(support.q);
    book.group.position.copy(around(support.at, support.q, -.052, 0, 0));
    book.group.scale.setScalar(.79);
    return;
  }
  const music = !onSeat && listener?.listening && s.vinyl?.phase === "playing";
  const pulse = music ? 0.031 * Math.sin(3.47 * s.vinyl.seconds + j) : 0;
  if (music && g.head) g.head.multiply(pitch(pulse));
  if (!book) return;
  book.show(r);
  if (!r) return;
  const u = smooth(r.open),
    b = g.q;
  const drink = bookAside(s, j);
  const side = ((seat?.slot ?? j) ? -1 : 1) * (drink ? -1 : 1);
  const sway = 0.015 * Math.sin(s.now * 1.3 + j);
  const obj = book.group;
  // A pillow host still has to leave the inside hand free for a pat.
  const frame = pillowFrame(s);
  const carry = frame?.host === j ? frame.carry : drink;
  const precision = profiles?.every(Boolean) && profiles.length === 2 && !carry;
  const offset = side * ((onSeat ? (s.sofa?.near ?? 0) : 0) * 0.014 + carry * 0.166);
  const lap = onSeat ? (s.sofa?.people[j].cloth ?? 0) : 0;
  const at = around(
    g.hip,
    b,
    offset,
    mix(desk ? 0.19 : bed ? 0.191 : (precision ? .174 : .13) + 0.026 * lap, 0.164, carry),
    precision ? .181 : desk ? .166 : .193 - .044 * carry,
  );
  // Use the moving torso frame, not a fixed point beside a piece of furniture.
  // The right half of the volume stays in one hand as the other folds over it.
  // Clear bent knees while seated, before the cover opens and after it closes.
  const tuck = bed ? ease(0.22, 0.86, seat.down) : 0;
  obj.position
    .copy(around(g.hip, b, .008, (precision ? .165 : .122) + .078 * tuck, (precision ? .105 : .114) + .025 * tuck))
    .lerp(at, u);
  obj.position.y += 0.027 * Math.sin(PI * u);
  obj.quaternion
    .copy(b)
    .multiply(yaw(PI + carry * 0.34 * side))
    .multiply(pitch(mix(-0.13, -0.78 + sway, u)))
    .multiply(bank(-side * 0.084 * (onSeat ? (s.sofa?.lean ?? 0) : 0)));
  obj.scale.setScalar(0.79 - 0.18 * carry);
  if (!onSeat && u) {
    g.spine = slerp(g.spine, b.clone().multiply(pitch(0.093 + sway)), u);
    g.head = slerp(
      g.head,
      b
        .clone()
        .multiply(
          rot((desk || bed ? 0.32 : 0.42) + pulse + sway, 0.044 * Math.sin(s.now * 1.71), 0),
        ),
      u,
    );
    g.low = mix(g.low ?? 0, 0.73, u);
    g.eye = mix(g.eye ?? 0, 0.062 * Math.sin(2 * s.now), u);
    g.sleep = (g.sleep ?? 0) * (1 - u);
  }
  const flow = listener?.displayTransfer ?? s.activities?.flow;
  let slip = 0, guide = 0, land = 0,
    release = 0;
  if (flow?.actor === j && ["lowering", "lifting"].includes(flow.phase)) {
    const transfer = handoff(flow);
    const { reach, tip } = transfer;
    land = transfer.travel;
    release = transfer.withdraw;
    slip = transfer.slide;
    guide = transfer.guide;
    const p = landing(s.library, r.id, flow.site);
    const table = flow.site === "table";
    const chest = table ? 1.03 : 0.86;
    g.hip.copy(
      around(g.hip, b, 0, -(table ? 0.121 : 0.084) * reach, (table ? .158 : .119) * reach),
    );
    g.spine = slerp(g.spine, b.clone().multiply(pitch(chest)), reach);
    g.head = slerp(g.head, b.clone().multiply(pitch(0.67)), reach);
    // The book's origin is the spine, while a shelved volume is centered.
    // Meet the footprint of the actual stack. Land the far edge first,
    // slide the fingers out, then let the near edge settle flat.
    const [, , , width, height, depth] = covers[r.id];
    const tilt = precision ? .39 * tip : 0;
    // Match the destination's heading, not the last yaw of a walking actor.
    const flat = table || flow.site === "night"
      ? p.q.clone().multiply(pitch(-tilt))
      : b.clone().multiply(yaw(PI)).multiply(pitch(-PI / 2 - tilt));
    const center = around(obj.position, obj.quaternion, .066*obj.scale.x, 0, 0);
    center.lerp(p.at, land);
    center.y += .045 * Math.sin(PI * land) + .5 * p.k * height * Math.sin(tilt) * land;
    obj.quaternion.slerp(flat, land);
    obj.scale.lerp(V(width/.137,height/.195,depth/.029).multiplyScalar(p.k),land);
    obj.position.copy(around(center, obj.quaternion, -.066*obj.scale.x, 0, 0));
  }
  // Don't let the ordinary closed-book grip take an arm back from a hug.
  // In a side embrace the lap supports the volume. For a standing hug it
  // travels with the wrapping wrist, outside the pair, not between chests.
  if (support) {
    const { at, q, side, k, desk } = support;
    const handoff = ease(.015, .225, k);
    land = ease(.18, .80, k);
    release = ease(.81, 1, k);
    const reach = ease(.08, .67, k) * (1 - release);
    // Lift clear of knees or the leading desk edge. Reversing k first
    // restores the grip and then lifts the very same closed volume.
    const center = around(obj.position, obj.quaternion, .052, 0, 0);
    center.lerp(at, land);
    center.y += (desk ? .116 : .058) * Math.sin(PI * ease(.06, .80, k));
    obj.quaternion.slerp(q, ease(.085, .77, k));
    obj.position.copy(around(center, obj.quaternion, -.052, 0, 0));
    const turn = desk ? -.28 : side * .57;
    if (g.spine) g.spine = slerp(g.spine, b.clone().multiply(rot(desk ? .22 : .31, turn, -.13 * side)), reach);
    if (g.head) g.head = slerp(g.head, b.clone().multiply(rot(.52, turn, 0)), reach);
    // At k=0 the left hand still holds the closed book. On the far
    // cushion transfer to the nearer hand before reaching to the side.
    for (let i = 0; i < 2; i++) {
      const sign = i ? -1 : 1;
      const weight = mix(+(sign === -1), +(sign === side), handoff) * (1 - release);
      if (!weight) continue;
      const edge = around(obj.position, obj.quaternion, .076, -.032, -.01);
      edge.lerp(around(center, obj.quaternion, -.03 * side, -.025, .018), handoff);
      const grip = arm(b, sign, edge, -sign * .46, .18 - .61 * handoff, .85,
        V(sign * .83, -.86, -.45), V(sign, .5, -.35), .69);
      g.arms[i] = blend(g.arms[i], grip, weight);
    }
    return;
  }
  if (visit?.reading && !r.open) {
    if (visit.side) {
      const k = ease(0, .39, visit.weight);
      const outer = (seat?.slot ?? j) ? -1 : 1;
      obj.position.lerp(around(g.hip, b, .052 + outer * .064, .082 + .03 * lap, .119), k);
      obj.quaternion.slerp(b.clone().multiply(yaw(PI)).multiply(pitch(-PI / 2)), k);
      release = k;
    } else if (s.hug) {
      const k = ease(.01, .72, s.hug.upper);
      const wrist = g.arms[1].p;
      const cover = b.clone().multiply(yaw(PI + .3 * (1 - s.hug.wrap)));
      obj.position.lerp(around(wrist, cover, -.041, -.016, -.036), k);
      obj.quaternion.slerp(cover, k);
      release = k;
    }
  }
  const fold = r.newLines ? Math.sin(PI * r.fold) : 0;
  for (let i = 0; i < 2; i++) {
    const sign = i ? -1 : 1;
    const turning = sign === -r.dir ? fold : 0;
    const edge = around(
      obj.position,
      obj.quaternion,
      -sign * (0.105 - 0.12 * turning),
      -0.031 + 0.034 * turning,
      -0.02 + 0.067 * turning,
    );
    if (sign < 0) edge.lerp(around(obj.position, obj.quaternion, 0.076, -0.032, -0.01), 1 - u);
    if (sign < 0 && land) {
      const front = around(obj.position, obj.quaternion, 0.083, -0.062, 0.005);
      edge.lerp(front, land);
    }
    if (carry) {
      if (sign !== side && carry === 1) continue;
      // The thumb holds the lower edge beside the spine, not the far corner.
      edge.lerp(
        around(
          obj.position,
          obj.quaternion,
          -side * (0.023 - 0.023 * fold),
          -0.042 + 0.008 * fold,
          -0.009,
        ),
        carry,
      );
    }
    const grip = arm(
      b,
      sign,
      edge,
      -sign * 0.46,
      0.18,
      0.85,
      V(sign * 0.83, -0.86, -0.45),
      V(sign, 0.5, -0.35),
      0.69,
    );
    if (precision) {
      const side = -sign;
      const panel = book.contact(side, false, .078);
      const close = side === 1 ? 1 - ease(0, .16, u) : 0;
      panel.edge.addScaledVector(V(0,-1,0).applyQuaternion(obj.quaternion), (.0007 * close + .006 * Math.sin(PI*close)) * (1 - slip));
      gripTarget(grip,profiles[i],side,panel.edge,panel.q,panel.thickness,close,panel.lip,slip,guide);
      if (side === r.dir && r.newLines) {
        // Clear the lower edge before changing from a stack to a single
        // leaf. The hand on the other side continues to support the load.
        const t = r.turn?.progress ?? r.fold;
        const page = book.contact(side, true, .078);
        const { follow, clearance } = sampleLeaf(t);
        const turn = {...grip, p:grip.p.clone(), dir:grip.dir.clone(), n:grip.n.clone()};
        if (gripTarget(turn,profiles[i],side,page.edge,page.q,page.thickness)) {
          Object.assign(grip,blend(grip,turn,follow));
          grip.p.addScaledVector(V(0,-1,0).applyQuaternion(obj.quaternion), clearance * .042);
        }
      }
    }
    if (precision && i === 0 && u < 1) {
      grip.p.addScaledVector(V(0,-1,0).applyQuaternion(obj.quaternion), .043*(1-ease(.86,1,u)));
    }
    g.arms[i] = blend(
      g.arms[i],
      grip,
      (sign < 0 ? 1 : precision ? ease(.57, .95, u) : ease(0, 0.69, r.open)) * (sign === side ? 1 : 1 - carry) * (1 - release),
    );
  }
}
