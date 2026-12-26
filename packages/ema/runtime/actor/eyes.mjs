// One private view per live lease. No image files, timers, queues or wakeups.
import { randomBytes } from "node:crypto";
import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { chooseView, createVision, visualPacket } from "../../src/cognition/vision.ts";
import { details, roomEntities } from "../../src/worlds/hd0-vision.ts";
import { ACTOR, INSTALLED } from "./identity.mjs";
import { exact, key, reject } from "../io.mjs";

const targets = ["desk","sofa","bed","shelf","table","window","visitor"];
const prefix = "data:image/jpeg;base64,";
const fields = (value,names) => Object.fromEntries(names.filter(k => Object.hasOwn(value,k)).map(k => [k,value[k]]));

// The shared visual contract validates entities and planes. This provider
// additionally requires a real 896 x 576, three-channel JPEG frame header.
function jpeg(url) {
  if (typeof url !== "string" || url.length > 180000 || !url.startsWith(prefix)) return false;
  const encoded = url.slice(prefix.length);
  const bytes = Buffer.from(encoded,"base64");
  if (bytes.length <= 512 || bytes.toString("base64") !== encoded ||
      bytes.readUInt16BE(0) !== 0xffd8 || bytes.readUInt16BE(bytes.length-2) !== 0xffd9) return false;
  for (let i=2; i < bytes.length-9 && bytes[i] === 255;) {
    const tag = bytes[i+1], n = bytes.readUInt16BE(i+2);
    if (n < 2 || i+n+2 >= bytes.length) return false;
    if (tag === 192 || tag === 194)
      return n === 17 && bytes[i+4] === 8 && bytes.readUInt16BE(i+5) === 576 &&
        bytes.readUInt16BE(i+7) === 896 && bytes[i+9] === 3;
    if (tag === 218 || tag === 217) return false;
    i += n+2;
  }
  return false;
}

export function eyePacket(input) {
  if (jpeg(input.image)) return visualPacket(input,roomEntities);
}

// The host supplies the grant, never a viewer packet. Tests can instantiate
// an independent lease without writing or changing the installed grant.
export function createEyes(enabled) {
  function allowed(l,t) {
    const c = l.contact;
    return enabled && c.lens && c.client && c.until > t && c.place === l.habitat.at &&
      ["arrival","near","beside","room"].includes(c.cue) &&
      !["sleep","shower"].includes(l.dwelling.current?.id);
  }

  function sweep(l,t) {
    const c = l.contact, e = c.eye;
    if (!e) return null;
    if (!allowed(l,t) || c.session !== e.session || t < e.at || t-e.at > 150) return c.eye = null;
    if ((e.phase === "chosen" && t-e.at > 20) || (e.image && t-e.stamp >= 120)) {
      delete e.image;
      delete e.marks;
      e.phase = "expired";
    }
    return e;
  }

  function offer(l,q,t) {
    const c = l.contact, e = sweep(l,t);
    c.view_session = null;
    if (!q.contact || !allowed(l,t) || e?.phase === "chosen") return q;
    const eyeFrame = {targets:[...targets]};
    if (e?.image) {
      Object.assign(eyeFrame,{id:e.id, image:e.image, marks:e.marks, focus:e.focus, age:Math.trunc(t-e.stamp)});
      delete e.image;
      delete e.marks;
      e.phase = "spent";
    }
    c.view_session = c.session;
    return {...q, eyeFrame};
  }

  function resolve(l,q,answer,t) {
    const c = l.contact, session = c.view_session, e = sweep(l,t);
    c.view_session = null;
    if (!allowed(l,t) || session !== c.session || !q.contact) return;
    if (e?.phase === "spent") {
      if (answer.imageAccepted === true && answer.imageId === e.id && key(answer.imageProof)) {
        Object.assign(e,{phase:"used", proof:answer.imageProof});
        if (answer.keepPhoto === true) e.keepPhoto = true;
      } else if (answer.imageSkipped === e.id) e.phase = "skipped";
    }
    if (e?.phase === "chosen" || e?.phase === "queued") return;
    const choice = chooseView(createVision(),answer.eyeChoice,{
      world:"hd0", actor:ACTOR, now:t*1000, available:true, visible:targets, details,
    });
    if (!choice) return;
    c.eye = {id:randomBytes(12).toString("hex"), at:t, session:c.session, action:choice.action,
      target:choice.target ?? null, focus:choice.focus ?? null, phase:"chosen"};
    if (["used","spent","skipped"].includes(e?.phase))
      c.eye.previous = fields(e,["id","phase","proof","keepPhoto"]);
  }

  function publicView(l,client,t) {
    const e = sweep(l,t);
    if (!e || client !== l.contact.client) return null;
    return fields(e,["id","phase","action","target","previous","proof","focus","keepPhoto"]);
  }

  function deliver(l,x,t) {
    const e = sweep(l,t);
    if (e?.phase !== "chosen" || !exact(x,["op","client","id","image","marks"]) ||
        x.op !== "eye" || e.id !== x.id || l.contact.client !== x.client) return reject("stale");
    const packet = eyePacket({image:x.image, marks:x.marks, focus:e.focus});
    if (!packet) return reject("stale");
    Object.assign(e,{phase:"queued", image:x.image, marks:packet.marks, stamp:t});
    return {ok:true};
  }

  return {sweep,offer,resolve,publicView,deliver};
}

const grant = join(import.meta.dirname,"eye-actor");
export function eyeGrant() {
  const file=INSTALLED && lstatSync(grant,{throwIfNoEntry:false});
  return !!file && file.isFile() && file.nlink===1 && file.size<=128 && readFileSync(grant,"utf8").trim()===ACTOR;
}
export const {sweep,offer,resolve,publicView,deliver} = createEyes(eyeGrant());
