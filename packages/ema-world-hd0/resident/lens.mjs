// Standalone Studio adapter only. Importing it must never open an actor writer,
// provision a budget, or lend another installation this resident's grant.
import { join, resolve } from "node:path";
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
export { roomEntities, details } from "../src/hd0-vision.ts";
export { visualDigest } from "../../ema/src/cognition/vision.ts";
import { owned } from "../../ema/runtime/io.mjs";
import { installation, privateGrant } from "../../ema/runtime/actor/identity.mjs";
import { visualPacket } from "../../ema/src/cognition/vision.ts";
import { roomEntities } from "../src/hd0-vision.ts";
import { Energy } from "../../ema/runtime/actor/energy.mjs";

export function bindLens(actor,service,directory) {
  const root=homedir(), state=join(".local/share",service,"state");
  const home=join(root,state), active=join(root,".local/share",service,"current/life");
  const here=realpathSync(active);
  function current() {
    try {
      if (realpathSync(active)!==here || realpathSync(home)!==home) return false;
      const entry=installation(here);
      if (!entry.installed || entry.actor!==actor || entry.state!==state || resolve(directory)!==join(root,entry.persona))
        return false;
      const file=join(here,"eye-actor"), marker=lstatSync(file);
      return marker.isFile() && marker.nlink===1 && marker.size<=128 && readFileSync(file,"utf8").trim()===actor &&
        owned(join(home,"energy.sqlite"),false,null) && !!privateGrant(home,root,entry);
    } catch { return false; }
  }
  if (!current()) return;
  let ledger, ticket, exposed=false;
  return {
    current,
    frame(input) {
      if (exposed || !current()) return;
      const packet=eyePacket(input);
      exposed=!!packet;
      return packet;
    },
    hold() {
      if (!exposed || ledger || !current()) return;
      ledger=new Energy(home,{existing:true});
      ticket=ledger.hold(Date.now()/1000);
      return ticket??undefined;
    },
    // Settle reported usage even after revocation, without reopening a
    // possibly different database. Unknown usage leaves the original hold.
    settle(id,counts) {
      if (!ticket || id!==ticket) throw Error("invalid reservation");
      ledger.settle(ticket,counts);
      ticket=undefined;
    },
    close() { ledger?.close(); },
  };
}

const prefix = "data:image/jpeg;base64,";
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
