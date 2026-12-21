import {test} from "node:test";
import assert from "node:assert/strict";
import {acceptPhotograph,isLocalPhotograph} from "../../../../packages/ema/src/cognition/photo-memory.ts";

const jpeg="data:image/jpeg;base64,/9j/"+"A".repeat(1024);
const id="a".repeat(24),proof="b".repeat(64),grant="local-generation";
const exposure={id,digest:proof,jpeg,capturedAt:50,grant};
const receipt={id,phase:"used",proof,keepPhoto:true};
test("one chosen exposure becomes a past view, not a transcript or a current sight",()=>{
  const photo=acceptPhotograph({...exposure,metadata:"not saved"},receipt,grant,120049);
  assert.deepEqual(photo,{kind:"past-view",proof,jpeg,capturedAt:50});
  assert.ok(isLocalPhotograph(photo));
  assert.ok(Object.isFrozen(photo));
  assert.equal(isLocalPhotograph({...photo,kind:"imagined"}),false);
});
test("past or reinterpreted receipts cannot write a photograph",()=>{
  for(const change of [{id:"other"},{proof:"a".repeat(64)},{proof:undefined},
      {phase:"chosen"},{phase:"failed"},{phase:"spent"},{phase:"skipped"},
      {keepPhoto:"true"},{keepPhoto:undefined},{keepPhoto:false}]){
    assert.equal(acceptPhotograph(exposure,{...receipt,...change},grant,51),undefined);
  }
  for(const revoked of [undefined,"","another-generation"]){
    assert.equal(acceptPhotograph(exposure,receipt,revoked,51),undefined);
  }
  for(const invalid of [49,120050,NaN,Infinity]){
    assert.equal(acceptPhotograph(exposure,receipt,grant,invalid),undefined);
  }
});
test("album accepts only bounded local JPEG data",()=>{
  for(const bad of ["https://example.invalid/frame.jpg","data:text/html;base64,"+jpeg,
    jpeg.slice(0,60),jpeg+"A".repeat(180000),jpeg+"?",jpeg.replace("/9j/","AAAA")]){
    assert.equal(acceptPhotograph({...exposure,jpeg:bad},receipt,grant,51),undefined);
  }
});
