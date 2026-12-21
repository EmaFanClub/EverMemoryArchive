import { describe, expect, it, vi } from "vitest";
import { continuousMemory, readEpisodeFeed } from "../src/cognition/continuous-memory.js";
import { memoryAblations } from "../src/testing/memory-replay.js";
import { PenguinServerLLMClient } from "../src/cognition/llm-client.js";

const t = Date.UTC(2026,0,10);
const scope = { actor:"a", source:"grant", space:"one" };
const event = { ...scope, at:t, startedAt:t-1, world:"music", id:"old", participant:"self", outcome:"completed", action:"listen" };
const feed = { ...scope, v:1, asOf:t, events:[event], truncated:false };
describe("unranked receipt baseline", () => {
  it("retains real pre-window starts, never future knowledge, plans or conflicting terminal packets", () => {
    const input = [
      {...event, startedAt:t-76*3600000, id:"x", note:"MUST_NOT_APPEAR"},
      {...event, at:t+1,id:"x"}, event, event, {...event,outcome:"cancelled"}, event,
      {...event, outcome:"requested", id:"p"}, {...event, action:"<injection>", id:"o"},
    ];
    const view = continuousMemory(input,scope,t);
    expect(view.events.map(e=>e.id)).toEqual(["x"]);
    expect(JSON.stringify(view)).not.toContain("MUST_NOT_APPEAR");
    expect(readEpisodeFeed({...feed,asOf:t-1},scope,t)?.events).toEqual([]);
    expect(readEpisodeFeed({...feed,space:"foreign"},scope,t)).toBeUndefined();
    expect(readEpisodeFeed({...feed,asOf:t+1},scope,t)).toBeUndefined();
  });

  it("binds once, quarantines conflicts and fits only the same immutable evidence", () => {
    const grant = {...scope};
    const row = {...event, id:"keep", startedAt:t-3, at:t-2};
    const loaded = readEpisodeFeed({...feed, asOf:t-1, events:[
      row, row, {...row, id:"invalid", startedAt:t-1}, {...row, space:"foreign", outcome:"failed"},
      {...row, at:t, outcome:"cancelled"}, {...row,id:"bad"}, {...row,id:"bad",action:"other"},
    ]},grant,t)!;
    grant.space = row.action = "changed";
    expect(loaded.scope.space).toBe(scope.space);
    expect(loaded.events.map(e=>e.id)).toEqual(["keep"]);
    const view = loaded.slice(4096);
    expect(view.events[0]).toBe(loaded.events[0]);
    expect(view.text).toContain("+listen");
    expect(loaded.slice(view.bytes-1).events).toHaveLength(0);
    expect(loaded.slice(view.bytes)).toEqual(view);
  });

  it("keeps evidence identical when only restraint changes, including tight envelopes", () => {
    const rows = [event,{...event,id:"two",participant:"together",outcome:"failed"}];
    const maxBytes = continuousMemory(rows,scope,t).bytes-1;
    const stages = [{id:"a",select:()=>["two","new"]},{id:"b",select:()=>["old"]}];
    const views = Object.fromEntries(Object.entries(memoryAblations(stages)).map(([key,opts]) =>
      [key,continuousMemory(rows,scope,t,{...opts,maxBytes})]));
    expect(views.baseline.events).toHaveLength(1);
    expect(views.baseline.events).toEqual(views["baseline-without-restraint"].events);
    expect(views.baseline.bytes).toBeGreaterThan(views["baseline-without-restraint"].bytes);
    expect(views["without:a"].events[0].id).toBe("old");
    expect(views["without:b"].events[0].id).toBe("two");
    expect(views.full.events).toHaveLength(0);
    expect(()=>memoryAblations([...stages,stages[0]])).toThrow();
    expect(()=>continuousMemory(rows,scope,t,{remove:["scope"]})).toThrow();
  });

  it.each([true,false])("only omits repeated evidence if the session exists: %s", async exists => {
    const c = new PenguinServerLLMClient({baseUrl:"http://fixture.invalid"});
    const submit = vi.fn(async()=>({ text:"ok" }));
    Object.assign(c,{
      streamSessionTurn:submit,
      requestJson:async(method:string)=>{
        if(method==="GET"&&!exists)throw Error("HTTP 404 on GET /api/sessions/old");
        return {session:{sessionId:method==="GET"?"old":"new"}};
      },
    });
    await c.runInPersistentSession("full",{sessionId:"old",resumedPrompt:"recent"});
    expect(submit).toHaveBeenCalledExactlyOnceWith(exists?"old":"new",exists?"recent":"full",expect.anything());
  });
});
