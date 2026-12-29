// A real Room port without graphics, a browser or SSH. Only the HTTP response
// is in memory; production code supplies the page stream, policy and fork IPC.
import { actorLink } from "../../../../scripts/expression/room/server/real-world.mjs";
import { encounterPages } from "../../../../scripts/expression/room/tests/encounter-pages.mjs";

const port = actorLink();
const { link, openPage } = encounterPages({
  transport: port, subscribe: port.subscribe, objects: true, ambient: true, noticeVisit: true,
});
const pages = new Map();
let active;
async function run({ op, label = active, frame }) {
  if (op === "open") {
    active = label;
    const page = await openPage(packet => {
      if (process.connected) process.send({ update: { label, ...packet } });
    });
    pages.set(label, { ...page, seq: 0 });
    return { ok: true };
  }
  const page = pages.get(label);
  if (op === "close") {
    page.close();
    return { ok: true };
  }
  if (op === "invite") {
    // Simulate the Studio receipt, not the subsequent grant check or the move.
    const { id, revision } = frame.request;
    const observer = link.page(page);
    observer.peer.grants.remember({ id, revision, room: { actions: ["tea"] } },
      { id, ok: true, motion: { skill: "tea" } }, observer.read());
  }
  return { ok: await page.send(++page.seq, frame) === 204 };
}
process.on("message",async ({probe})=>{
  if (!probe) return;
  if (probe.op==="chat") {
    const receipt=await port.chat("probe",probe.room,probe.id,false,undefined,motion=>process.send({motion}));
    if(process.connected)process.send({receipt});
    return;
  }
  const frame=await run(probe).catch(error=>({error:error.message}));
  if(process.connected)process.send({frame});
});
process.once("disconnect", () => link.close());
process.send({type:"ema-room-ready",port:0});
