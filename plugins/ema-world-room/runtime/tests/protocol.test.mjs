import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import { EventEmitter } from "node:events";
import { createInterface } from "node:readline";
import { randomUUID } from "node:crypto";
import { Session } from "../server/link.mjs";
// Isolated. No CLI, no device account, no actual queue.
const thread = "fixture-only";
for (const strategy of [
  "wrong",
  "rpcError",
  "mismatch",
  "ok",
  "other",
  "cancelled",
  "missingClientId",
  "liveSnapshot",
  "failed",
  "terminalRace",
  "finalBeforeEnd",
  "commentaryOnly",
]) {
  const id = randomUUID(),
    events = [],
    message = "fixture text";
  let queued = false,
    polls = 0;
  const x = new Session({ thread, cli: "fixture" }, (_cli, args) => {
    assert(args.includes('approval_policy="on-request"'));
    const p = new EventEmitter();
    p.stdout = new PassThrough();
    p.stdin = new PassThrough();
    p.kill = () => {};
    p.exitCode = 0;
    createInterface({ input: p.stdin }).on("line", (s) => {
      const q = JSON.parse(s),
        a = q.params;
      let result = {},
        error;
      events.push(q.method);
      switch (q.method) {
        case "initialize":
          break;
        case "initialized":
          return;
        case "thread/read":
          assert.equal(a.includeTurns, false);
          result = {
            thread: { id: strategy === "wrong" ? "elsewhere" : thread, status: { type: "active" } },
          };
          break;
        case "thread/turns/list":
          assert.equal(a.itemsView, "notLoaded");
          if (queued) polls++;
          const stopped = ["cancelled", "failed", "terminalRace"].includes(strategy);
          const status =
            strategy === "failed"
              ? "failed"
              : stopped ||
                  strategy === "finalBeforeEnd" ||
                  (strategy === "liveSnapshot" && polls < 4)
                ? "interrupted"
                : "completed";
          result = {
            data: queued
              ? [
                  { id: "later", status: "completed" },
                  {
                    id: "ours",
                    status,
                    completedAt: stopped ? 7000 : status === "completed" ? 7001 : null,
                  },
                  { id: "before" },
                ]
              : [{ id: "before" }],
          };
          break;
        case "thread/queue/add":
          assert.equal(a.threadId, thread);
          assert.equal(a.clientUserMessageId, id);
          assert.equal(a.input[0].text, message);
          result = {
            queuedSubmission: {
              id: "ticket",
              clientUserMessageId: strategy === "mismatch" ? "other" : id,
            },
          };
          if (strategy === "rpcError") error = { code: -32600 };
          queued = true;
          break;
        case "thread/items/list": {
          const key = a.turnId;
          assert.notEqual(key, "before");
          let item;
          if (a.sortDirection === "asc") {
            const clientId =
              key !== "ours" || strategy === "other"
                ? "elsewhere"
                : strategy === "missingClientId"
                  ? null
                  : id;
            item = { type: "userMessage", clientId, content: [{ type: "text", text: message }] };
          } else {
            assert.equal(key, "ours");
            const loading =
              ["cancelled", "failed"].includes(strategy) ||
              (strategy === "liveSnapshot" && polls < 4) ||
              (["terminalRace", "commentaryOnly"].includes(strategy) && polls === 1);
            item = loading
              ? { type: "agentMessage", phase: "commentary", text: "未生成完" }
              : { type: "agentMessage", phase: "final_answer", text: "我点点头。" };
          }
          result = { data: [{ turnId: key, item }] };
          break;
        }
        default:
          throw Error("unexpected call " + q.method);
      }
      p.stdout.write(JSON.stringify({ id: q.id, result, error }) + "\n");
    });
    return p;
  });
  if (strategy === "wrong") {
    await assert.rejects(x.open());
    continue;
  }
  await x.open();
  assert(!events.includes("thread/queue/add"));
  if (strategy === "rpcError" || strategy === "mismatch") await assert.rejects(x.ask(message, id));
  else {
    assert.deepEqual(await x.ask(message, id), { id, queued: true });
    await assert.rejects(x.ask(message, id));
    const wait =
      strategy === "liveSnapshot"
        ? 3
        : ["cancelled", "failed", "terminalRace", "commentaryOnly"].includes(strategy)
          ? 1
          : 0;
    for (let i = 0; i < wait; i++) assert.deepEqual(await x.replies(), [{ id, phase: "working" }]);
    const out = await x.replies();
    if (strategy === "other") assert.equal(out.length, 0);
    else if (strategy === "cancelled" || strategy === "failed")
      assert.equal(out[0].phase, "incomplete");
    else assert.deepEqual(out, [{ id, phase: "done", say: "我点点头。", gesture: "nod" }]);
    assert.equal((await x.replies()).length, 0);
  }
  assert.equal(events.filter((n) => n === "thread/queue/add").length, 1);
  x.close();
}
console.log(
  "12 cases PASS: in-progress interrupted snapshots, terminal races, actual stops, active owner preserved, wrong thread/invalid receipt denied, no duplicate, isolated answers, nod, interrupted turn. No real submission.",
);
