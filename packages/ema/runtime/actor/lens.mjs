// Standalone Studio adapter only. Importing it must never open an actor writer,
// provision a budget, or lend another installation this resident's grant.
import { join, resolve } from "node:path";
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { ACTOR, BINDING, INSTALLED, PERSONA, ROOT, stateHome } from "./identity.mjs";
import { owned, read } from "../io.mjs";
import { projection } from "./continuity.mjs";
import { eyeGrant, eyePacket } from "./eyes.mjs";
import { Energy } from "./energy.mjs";

export function bindLens(actor,service,directory) {
  if (!INSTALLED || actor!==ACTOR || service!==BINDING.service || resolve(directory)!==join(ROOT,PERSONA)) return;
  const here=import.meta.dirname, marker=join(here,"installed-resident");
  const active=join(ROOT,".local/share",service,"current/life");
  function current() {
    try {
      if (realpathSync(active)!==here) return false;
      const file=lstatSync(marker), entry=read(join(here,"identities.json"))[ACTOR];
      if (!file.isFile() || file.nlink!==1 || file.size>128 || readFileSync(marker,"utf8").trim()!==ACTOR ||
          entry?.service!==service || entry.root!==BINDING.root || !eyeGrant()) return false;
      const home=stateHome();
      return owned(join(home,"energy.sqlite"),false,null) && !!projection(home);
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
      ledger=new Energy(stateHome(),{existing:true});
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
