// The authenticated Studio side of a real actor connection. Only a physical
// operation has a reply; test a retrospective by reading the actual archive.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

export async function openStudio(actor) {
  const frames=[];
  let sequence=0, pending;
  const link=await actor.open({client:randomUUID(),send(frame){
    frames.push(frame);
    pending?.resolve(frame);
  },close(){}});
  return {
    ...link,frames,
    async activate(fields) {
      const id=String(++sequence);
      pending=Promise.withResolvers();
      await link.onEvent({type:"activate",id,...fields});
      const reply=await pending.promise;
      pending=undefined;
      assert.equal(reply.type,"used");
      assert.equal(reply.id,id);
      return reply;
    },
  };
}
