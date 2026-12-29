import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { createEncounterLinkServer } from "../server/encounter-link.mjs";
import { pairedRoom } from "../server/paired.mjs";
import { residentSource } from "../server/resident.mjs";

// Reopen one browser identity. Only the server can issue a stream or a private route.
export function encounterPages({ subscribe, ...options }) {
  const link = createEncounterLinkServer({
    subscribe: residentSource(null, { monitor: true, subscribe }),
    ...pairedRoom(options),
  });
  const req = { method: "POST", headers: { "x-snow-live": "1" } };
  const principal = "paired", client = randomUUID();

  async function openPage(push) {
    let stream;
    const res = Object.assign(new EventEmitter(), {
      writeHead(code) { assert.equal(code, 200); },
      write(line) {
        const packet = JSON.parse(line);
        if (stream) push(packet);
        else {
          assert.ok(packet.stream, "the first packet must open the page");
          stream = packet.stream;
        }
        return true;
      },
      end() { this.writableEnded = true; },
    });
    await link.handle({ op: "open", client }, { req, res, principal });
    assert.ok(stream, "no page handshake");

    // Tests can replay or skip a sequence number and inspect the actual HTTP status.
    async function send(seq, frame) {
      const reply = { writeHead(code) { this.code = code; }, end() {} };
      await link.handle({ op: "event", stream, seq, frame, client }, { req, res: reply, principal });
      return reply.code;
    }
    return { principal, client, stream, send, close: () => res.emit("close") };
  }
  return { link, openPage };
}
