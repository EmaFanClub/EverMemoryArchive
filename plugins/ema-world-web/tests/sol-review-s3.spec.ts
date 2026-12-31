import { describe, expect, it } from "vitest";
import { SimpleEmaInputBatcher } from "@prism-shadow/ema-cognition/input-batcher.js";
import { SimpleEmaRouter } from "@prism-shadow/ema-world/router.js";
import { WebWorld } from "../src/index.js";
import { parseWebInteractArgs } from "../src/web-codec.js";

describe("Web World stability regressions", () => {
  it("does not persist brand new SQLite sessions on read-only GET /stream and ignores caller-supplied payload.id on HTTP ingest", async () => {
    const router = new SimpleEmaRouter();
    const batcher = new SimpleEmaInputBatcher({ dbPath: ":memory:" });
    const world = new WebWorld({ dbPath: ":memory:", initialSessions: ["default"] });
    const disp = world.start({ router, inputBatcher: batcher });
    try {
      const beforeCount = world.listParts().length;
      const streamRes = await router.app.request("/world/web/stream?session=spam-unregistered-123");
      expect(streamRes.status).toBe(200);
      await streamRes.body?.cancel();
      expect(world.listParts().length).toBe(beforeCount);

      // Caller-supplied `id` on POST /input must be ignored to prevent cross-session message overwrite
      const ingestRes = await router.app.request("/world/web/input", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          id: "victim-msg-id",
          sessionId: "attacker-sess",
          modality: "chat",
          text: "hello",
        }),
      });
      expect(ingestRes.status).toBe(200);
      const json = (await ingestRes.json()) as { eventId: string };
      expect(json.eventId).not.toBe("victim-msg-id");
    } finally {
      disp.dispose();
      world.dispose();
      batcher.dispose();
    }
  });

  it("allowlists WebOutboundModality in parseWebInteractArgs against SSE header/frame injection", () => {
    const parsed = parseWebInteractArgs("web:session:default", [
      { type: "reply\nevent: injected\ndata: evil", text: "hi" },
    ]);
    expect(parsed.eventType).toBe("reply");
  });
});
