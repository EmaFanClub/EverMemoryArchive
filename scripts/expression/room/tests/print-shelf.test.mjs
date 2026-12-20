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

test("the public copy is complete, verified, and not packaged with the fixtures",
  {skip: !process.env.LIFE_SHELF}, async () => {
    const {id}=residentIdentity, doc=printShelf(process.env.LIFE_SHELF,id);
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
