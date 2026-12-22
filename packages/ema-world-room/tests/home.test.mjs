import test from "node:test";
import assert from "node:assert/strict";
import { ownerApi } from "../workbenches/room/ui/bridge.mjs";
import { HomeNotice, requestHome } from "../workbenches/room/ui/home.mjs";

test("home is scoped to the project, not to an avatar or an arbitrary URL",async t=>{
  const api=ownerApi("/api/projects/test/agents/default_agent/workbenches/room/ui/index.html");
  const old=Object.getOwnPropertyDescriptor(globalThis,"location");
  Object.defineProperty(globalThis,"location",{value:{hostname:"127.0.0.1"},configurable:true});
  t.after(()=>{ if(old) Object.defineProperty(globalThis,"location",old); else delete globalThis.location; });
  let reply={paired:true,url:"https://example.org/"};
  const request=t.mock.method(globalThis,"fetch",async()=>Response.json(reply));
  await assert.rejects(requestHome(api,"open"));
  const [url,init]=request.mock.calls[0].arguments;
  assert.equal(url,"/api/plugins/@penguinharness/ema-world-room/open");
  assert.equal(init.method,"POST");
  assert.equal(init.redirect,"error");
  assert.equal(init.headers["x-ema-project"],"test");
  assert.equal(init.body,undefined);
  reply={paired:true,url:"http://127.0.0.1:49762/"+"f".repeat(48)+"/"};
  assert.deepEqual(await requestHome(api,"open"),reply);
  reply={paired:false};
  assert.equal(await requestHome(api,"status"),null);
  location.hostname="example.org";
  assert.equal(await requestHome(api,"open"),null);
  assert.equal(request.mock.calls.length,3);
});

test("failed launches explain known stages without printing server diagnostics",async t=>{
  const old=Object.getOwnPropertyDescriptor(globalThis,"location");
  Object.defineProperty(globalThis,"location",{value:{hostname:"localhost"},configurable:true});
  t.after(()=>{ if(old) Object.defineProperty(globalThis,"location",old); else delete globalThis.location; });
  let stage;
  t.mock.method(globalThis,"fetch",async()=>Response.json({stage,error:"private-data"},{status:503}));
  for(const value of ["upgrade","installation","startup","private-data"]){
    stage=value;
    await assert.rejects(requestHome({room:"/room/",project:"test"},"open"),e=>{
      assert.equal(e instanceof HomeNotice,value!=="private-data");
      assert.doesNotMatch(e.message,/private-data/);
      return true;
    });
  }
});
