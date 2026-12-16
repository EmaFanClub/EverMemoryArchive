// Opt-in local fixture; intentionally not exported from the live expression package.
// Never attach this observer to OSC. All "responses" here are simulated.
import {
  pairScore,
  pairLandmarks,
  inspectPairPose,
  createPairLane,
} from "../../../packages/ema/dist/expression/index.js";

export const profile = Object.freeze({ actorEye: 0.999, partnerEye: 0.515 });
const d = (a, b) => Math.hypot(...a.map((x, i) => x - b[i]));
const contact = (a, b) => d(a, b) < 0.02;

function observe(id, pose, rig, marks) {
  const { miss, residual } = inspectPairPose(id, rig, pose);
  if (miss > 0.02 || residual > 0.006) return false;
  const { right, left, pelvis, eye, phones, book } = pose;
  switch (id) {
    case "P01":
      return Math.abs(pose.headYaw) < 0.01 && contact(pose.look, marks.eyes);
    case "P03":
      return Math.abs(marks.origin[2] - pelvis[2] - 0.6 * rig.actorEye) < 0.015;
    case "P05":
      return pelvis[0] < -0.3;
    case "P07":
      return right.palmUp > 0.9 && right.tip[2] > 0.3;
    case "P09":
      return contact(right.tip, marks.palm);
    case "P17":
      return contact(right.base, marks.cheek);
    case "P19":
      return right.tip[0] - left.tip[0] > 0.6 && Math.min(right.open, left.open) > 0.9;
    case "P20":
    case "P24":
      return contact(left.tip, marks.back[0]) && contact(right.tip, marks.back[1]);
    case "P25":
      return right.tip[2] > 0.28 && right.open > 0.94;
    case "P28":
      return contact(pose.lips, marks.forehead);
    case "P31":
      return contact(pelvis, marks.seat);
    case "W02":
      return book.turn > 0.99 && right.tip[0] < book.position[0] - 0.06;
    case "W03":
      return book.bookmark > 0.99 && d(right.tip, book.position) < 0.065;
    case "W04":
      return book.closed > 0.99 && contact(book.position, marks.shelf);
    case "W06":
      return phones.every((v, i) => v[1] < eye[1] - 0.15 && contact(v, [left, right][i].tip));
    case "W07":
      return contact(phones[1], marks.palm) && contact(right.tip, marks.palm);
    case "W13":
      return contact(right.tip, marks.lamp) && pose.switchDepth > 0.99;
    default:
      return false;
  }
}
function transact(room, effect) {
  switch (effect) {
    case "turn":
      return { ...room, page: room.page + 1 };
    case "mark":
      return { ...room, bookmark: room.page };
    case "shelve":
      return { ...room, shelved: true };
    case "remove":
      return { ...room, phones: "neck" };
    case "give":
      return { ...room, phones: "shared" };
    case "switch":
      return { ...room, light: !room.light };
    default:
      throw Error("unknown effect");
  }
}

export function rehearse(
  id,
  {
    rig = profile,
    stop = Infinity,
    silent = false,
    timeout = false,
    retreat = Infinity,
    intention,
    room: initial,
  } = {},
) {
  const entry = pairScore(id);
  const marks = pairLandmarks(id, rig);
  const lane = createPairLane();
  const ticket = lane.start(id, { ...rig, intention });
  const frames = [];
  let room = { page: 17, bookmark: null, shelved: false, phones: "worn", light: true, ...initial };
  let sent = false,
    ack,
    stable = 0,
    last;
  for (let index = 0; index <= 720; index++) {
    const at = index / 60;
    const held =
      last && ["verify", "hold"].includes(last.phase) && observe(id, last.pose, rig, marks);
    stable = held ? stable + 1 : 0;
    const proof =
      stable >= 4 ? { at, ticket, kind: entry.proof, left: true, right: true } : undefined;
    const yes = !silent && at >= 0.49 && at < retreat;
    const reset = last?.phase === "reset" && last.release === 1;
    const f = lane.tick(at, {
      allowed: true,
      tracked: true,
      accepted: yes ? ticket : undefined,
      stop: at >= stop,
      proof,
      neutral: reset ? { at, ticket } : undefined,
      applied: ack,
    });
    if (f.request) {
      if (sent || f.request !== entry.effect) throw Error("duplicate or wrong room request");
      sent = true;
      if (!timeout) {
        room = transact(room, f.request);
        ack = { ticket, at, effect: f.request };
      }
    }
    last = f;
    frames.push({ ...f, room, at });
    if (f.phase === "done") break;
  }
  return { entry, marks, frames, rig };
}
