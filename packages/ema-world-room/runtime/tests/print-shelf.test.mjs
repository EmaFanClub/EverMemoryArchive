import test from "node:test";
import assert from "node:assert/strict";
import { printShelf, validateShelf } from "../server/print-shelf.mjs";
import { compile } from "../server/build.mjs";
import { residentIdentity } from "../server/identity.mjs";
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

test("missing and misbound resident shelves cannot load the rehearsal book pack", async () => {
  assert.throws(()=>validateShelf({schema:1,actor:"A",entries:[]},"B"));
  await assert.rejects(compile({shelf:"missing-shelf.json"}));
  await assert.rejects(compile({shelf:"other",book:"personal"}));
});

test("a local actor has an empty shelf, not a copy of the rehearsal or remote shelf", async () => {
  const {data}=await compile({shelf:null});
  const code=data.get("behavior.mjs").toString();
  const {editions}=await import("../scene/editions.mjs");
  for (const book of editions) assert.ok(!code.includes(book.title));
  const client=code.replaceAll("./vendor/three.module.min.js",import.meta.resolve("three"));
  const {residentPose,shelfSnapshot}=await import("data:text/javascript;base64,"+Buffer.from(client).toString("base64"));
  const s=residentPose({status:"ready",activity:"resting"});
  assert.deepEqual(s.library.spines,[]);
  assert.equal(shelfSnapshot(s).id,null);
  s.places.after="read";
  assert.ok(!shelfSnapshot(s).actions.includes("read"));
});

test("the public copy is complete, verified, and not packaged with the fixtures",
  {skip: !process.env.EMA_HD0_SHELF}, async () => {
    const {id}=residentIdentity, doc=printShelf(process.env.EMA_HD0_SHELF,id);
    const b=doc.entries[0];
    assert.equal(b.paper.length,51);
    assert.equal(b.author,"庐隐");
    assert.throws(()=>validateShelf(doc,"other"));
    const folder=mkdtempSync(join(tmpdir(),"hd0-print-"));
    try {
      const shelf=join(folder,"shelf.json");
      writeFileSync(shelf,JSON.stringify(doc));
      const {editions:fixtures}=await import("../scene/editions.mjs");
      for (const resident of [false,true]) {
        const {data}=await compile({shelf,resident});
        const js=data.get("behavior.mjs").toString();
        assert(b.paper.flat().every(line=>js.includes(line)));
        for(const story of fixtures) {
          const long=story.paper.flat().filter(x=>x.trim().length>7);
          assert(long.length>0 && long.every(x=>!js.includes(x.trim())));
        }
      }
      b.paper[0][0]+="!";
      writeFileSync(shelf,JSON.stringify(doc));
      await assert.rejects(compile({shelf}));
    } finally { rmSync(folder,{recursive:true,force:true}); }
  });
