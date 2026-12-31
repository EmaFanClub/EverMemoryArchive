import { describe, expect, it, vi } from "vitest";
import { continuousMemory, prepareEpisodes, CONTINUOUS_WINDOW_MS, type EpisodeReceipt } from "#actor/cognition/continuous-memory.js";
import { memoryAblations } from "../src/testing/memory-replay.js";
import { PenguinServerLLMClient } from "../src/cognition/llm-client.js";

const t = Date.UTC(2026,0,10);
const scope = { actor:"a", source:"grant", space:"one" };
const event: EpisodeReceipt = { ...scope, at:t, startedAt:t-1, world:"music", id:"old", participant:"self", outcome:"completed", action:"listen" };
describe("unranked receipt baseline", () => {
  it("retains real pre-window starts, never future knowledge, plans or conflicting terminal packets", () => {
    const input = [
      {...event, at:t+1,id:"x"}, {...event, startedAt:t-76*3600000, id:"x", note:"MUST_NOT_APPEAR"},
      event, event, {...event,outcome:"cancelled"}, event,
      {...event, outcome:"requested", id:"p"}, {...event, action:"<injection>", id:"o"},
      {...event, at:t-CONTINUOUS_WINDOW_MS, startedAt:t-CONTINUOUS_WINDOW_MS, id:"expired"},
    ];
    const view = prepareEpisodes(input,scope,t).slice(4096);
    expect(view.events.map(e=>e.id)).toEqual(["x"]);
    expect(JSON.stringify(view)).not.toContain("MUST_NOT_APPEAR");
  });

  it("binds once, quarantines conflicts and fits only the same immutable evidence", () => {
    const grant = {...scope};
    const row = {...event, id:"keep", startedAt:t-3, at:t-2};
    const loaded = prepareEpisodes([
      {...row, at:t, outcome:"cancelled"}, {...row, actor:"foreign"}, {...row, source:"foreign"},
      row, row, {...row, id:"invalid", startedAt:t-1}, {...row, space:"foreign", outcome:"failed"},
      {...row,id:"bad"}, {...row,id:"bad",action:"other"},
    ],grant,t-1);
    grant.space = row.action = "changed";
    expect(loaded.scope.space).toBe(scope.space);
    expect(loaded.truncated).toBe(false);
    expect(loaded.events.map(e=>e.id)).toEqual(["keep"]);
    const view = loaded.slice(4096);
    expect(view.events[0]).toBe(loaded.events[0]);
    expect(view.text).toContain("+listen");
    expect(loaded.slice(view.bytes-1).events).toHaveLength(0);
    expect(loaded.slice(view.bytes)).toEqual(view);
  });

  it("stops a descending journal without losing same-second ties or late finishes on refit", () => {
    const rows = Array.from({length:2048},(_,i)=>{
      const at=t-Math.floor(i/17)*1000;
      return {...event,id:"hd0:"+i,at,startedAt:i%9 ? at-1000 : at-7200000};
    });
    let read = 0;
    function* journal() {
      for(const row of rows) {
        read++;
        yield row;
      }
    }
    const recorded = prepareEpisodes(journal(),scope,t);
    expect(recorded.truncated).toBe(true);
    expect(read).toBeLessThan(rows.length/2);
    for(const maxBytes of [500,2048,4096]) {
      const view = recorded.slice(maxBytes);
      const full = continuousMemory(rows,scope,t,{maxBytes});
      expect(view.text).toBe(full.text);
      expect(view.events).toEqual(full.events);
      expect(view.omitted).toBe(recorded.events.length-view.events.length);
    }
    expect(recorded.slice(8192)).toEqual(recorded.slice(4096));
  });

  it("keeps evidence identical when only restraint changes, including tight envelopes", () => {
    const rows: EpisodeReceipt[] = [event,{...event,id:"two",participant:"together",outcome:"failed"}];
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
