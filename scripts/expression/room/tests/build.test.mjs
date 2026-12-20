import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { test } from "node:test";
import { compile, createPublisher } from "../server/build.mjs";
import { paginate } from "../server/pages.mjs";
import { loadBinding } from "../server/link.mjs";

test("room compiles with no Unity files or previous build", async () => {
  const { data, changed } = await compile();
  assert.equal(changed(), false);
  assert.deepEqual([...data.keys()].sort(), [
    "behavior.mjs",
    "boot.mjs",
    "camera.mjs",
    "index.html",
    "rig.mjs",
    "room.css",
    "tuning.json",
  ]);
  assert.match(data.get("rig.mjs").toString(), /createRoomRig/);
  assert.match(data.get("room.css").toString(), /#dock/);
  for (const [file, buf] of data) {
    assert.ok(buf.length, file);
    assert.doesNotMatch(
      buf.toString(),
      /MODIFIED_FILE|BASELINE\.mjs|\.local\.json|[A-Z]:[\\/]Users[\\/]|app-server/,
      file,
    );
  }
  assert.equal(loadBinding(), null);
});

test("local book and cue are opt-in; only whitelisted cue fields reach the client", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "ema-room-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const book = join(dir, "sample.txt"),
    cue = join(dir, "cue.json");
  const marker = "roomED99";
  writeFileSync(book, marker);
  writeFileSync(cue, JSON.stringify({ id: 1, gesture: "nod", extra: "not-for-client" }));
  const publisher = createPublisher({ book, cue });
  const a = await publisher.scan();
  const key = "behavior.mjs?v=" + a.revs["behavior.mjs"];
  assert.ok(publisher.get(key).includes(marker));
  assert.deepEqual(JSON.parse(publisher.get("cue.json")), { id: 1, gesture: "nod" });
  assert.equal(publisher.get("sample.txt"), undefined);
  writeFileSync(cue, '{"id":2,"gesture":"unrecognized"}');
  await assert.rejects(publisher.scan(), /Invalid local cue/);
  assert.ok(publisher.get(key).includes(marker));
  writeFileSync(cue, '{"id":3,"gesture":"wave"}');
  writeFileSync(book, "another-page");
  const b = await publisher.scan();
  assert.notEqual(b.seq, a.seq);
  assert.equal(b.revs["rig.mjs"], a.revs["rig.mjs"]);
  assert.ok(publisher.get(key).includes(marker));
  assert.ok(!publisher.get("behavior.mjs").includes(marker));
});

test("concurrent pollers share a build, failed rebuilds keep the last complete revision", async () => {
  let calls = 0;
  const pub = createPublisher({}, async () => {
    calls++;
    if (calls === 2) throw Error("fixture compile error");
    return { changed: () => true, data: new Map([["rig.mjs", Buffer.from("attempt" + calls)]]) };
  });
  const [a, b] = await Promise.all([pub.scan(), pub.scan()]);
  assert.equal(calls, 1);
  assert.equal(a.seq, b.seq);
  const earlier = "rig.mjs?v=" + a.revs["rig.mjs"];
  await assert.rejects(pub.scan(), /fixture compile error/);
  assert.equal(pub.get(earlier).toString(), "attempt1");
  const c = await pub.scan();
  assert.notEqual(c.seq, a.seq);
  assert.equal(pub.get(earlier).toString(), "attempt1");
  assert.equal(pub.get("rig.mjs").toString(), "attempt3");
  await pub.scan();
  assert.equal(pub.get(earlier), undefined);
});

test("pagination keeps Unicode code points, punctuation and all source words", () => {
  const text = "123456789012345，6789🌳\r\n".repeat(21);
  const pages = paginate(text);
  assert.ok(pages.length > 1);
  assert.ok(pages.every((p) => p.length <= 11));
  for (const line of pages.flat()) {
    assert.ok([...line].length <= 13);
    assert.ok(!line.startsWith("，"));
    assert.ok(line.isWellFormed());
  }
  assert.equal(pages.flat().join("").replace(/\s+/g, ""), text.replace(/\s+/g, ""));
  assert.deepEqual(paginate("\n  "), []);
});
