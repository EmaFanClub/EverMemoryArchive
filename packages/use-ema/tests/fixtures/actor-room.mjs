// A real Room port without graphics, a browser or SSH. Same adapters as start.mjs.
import { actorLink } from "../../../../scripts/expression/room/server/real-world.mjs";
import { residentReader } from "../../../../scripts/expression/room/server/resident.mjs";
import { contactBridge } from "../../../../scripts/expression/room/server/contact.mjs";

const port=actorLink();
const observer=residentReader("@actor",{monitor:true,subscribe:port.subscribe});
const contact=contactBridge("@actor",{exchange:port.signal});
const client=crypto.randomUUID();
process.on("message",async ({probe})=>{
  if (!probe) return;
  if (probe.op==="chat") {
    const receipt=await port.chat("probe",probe.room,probe.id,false,undefined,motion=>process.send({motion}));
    if(process.connected)process.send({receipt});
    return;
  }
  const view=observer.read(client,"read");
  if (probe.op==="read") return process.send({frame:view});
  const action={...probe,revision:view.habitat.revision};
  if (action.op==="serve") action.serial=view.home.rev;
  process.send({frame:await contact.send(client,action)});
});
process.once("disconnect",()=>{contact.close(); observer.close();});
process.send({type:"ema-room-ready",port:0});
