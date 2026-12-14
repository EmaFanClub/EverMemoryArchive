// Run after pnpm build. Only the two bundled, trusted policies run in workers.
// These workers isolate schedules, NOT untrusted code. No network, model or persona.
import assert from "node:assert/strict";
import { once } from "node:events";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import { conveneReading, interestAgent, continuityAgent } from "../packages/ema/dist/index.js";

if (!isMainThread) {
  const policy = workerData === "interest" ? interestAgent : continuityAgent;
  parentPort.on("message", (view) => parentPort.postMessage(policy(view)));
  parentPort.postMessage("ready");
} else {
  const workers = Object.fromEntries(
    ["interest", "continuity"].map((role) => [
      role,
      new Worker(new URL(import.meta.url), { workerData: role, env: {} }),
    ]),
  );
  try {
    await Promise.all(
      Object.values(workers).map(async (w) =>
        assert.deepEqual(await once(w, "message"), ["ready"]),
      ),
    );
    assert.notEqual(workers.interest.threadId, workers.continuity.threadId);
    const input = {
      fresh: [
        { slot: 0, draw: true },
        { slot: 1, draw: false },
      ],
      trail: [{ slot: 2, link: "byline" }],
      wander: true,
    };
    const baseline = await conveneReading(input);
    assert.deepEqual(baseline.slots, [0, 2]);
    for (const first of ["interest", "continuity"]) {
      const order = [];
      let release;
      const gate = new Promise((resolve) => {
        release = resolve;
      });
      const adapter = (role) => async (view, signal) => {
        const worker = workers[role];
        const pending = once(worker, "message", { signal });
        worker.postMessage(view);
        const [answer] = await pending;
        // Vary *return* order, without depending on scheduling jitter.
        if (role !== first) await gate;
        order.push(role);
        if (role === first) release();
        return answer;
      };
      const decision = await conveneReading(
        input,
        { interest: adapter("interest"), continuity: adapter("continuity") },
        250,
      );
      assert.deepEqual(decision, baseline);
      assert.equal(order[0], first);
      console.log(JSON.stringify({ workers: 2, order, actorOffer: decision.slots }));
    }
    const bad = await conveneReading(input, {
      continuity: (v) => ({ round: v.round, slots: [2], post: "not allowed" }),
    });
    assert.equal(bad.status.continuity, "invalid");
    assert.deepEqual(bad.slots, [0, 1]);
    const abstain = (v) => ({ round: v.round, slots: [] });
    const quiet = await conveneReading(input, { interest: abstain, continuity: abstain });
    assert.deepEqual(quiet.slots, []);
    console.log(
      JSON.stringify({
        extraAction: bad.status.continuity,
        bothAbstain: quiet.slots,
        actorExecuted: false,
      }),
    );
  } finally {
    await Promise.all(Object.values(workers).map((w) => w.terminate()));
  }
}
