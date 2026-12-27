import { describe, expect, it } from "vitest";
import { parseSessionTraceTurns } from "../src/cognition/trace-parser.js";
import { acknowledgedMessageIds } from "../src/cognition/world-posts.js";
import { parseQQBotConfig } from "../src/config-parsers.js";

const channel = "qqbot:group:room";
const user = (text: string) => ({ type: "text", role: "user", text });
const end = { type: "text", role: "assistant", text: "internal summary" };
const post = {
  type: "tool_call", name: "mcp__ema__post", tool_call_id: "a",
  arguments: { to: "recipient", messages: ["requested", "draft"] },
};
const shell = { ...post, name: "exec_command",
  arguments: { cmd: `ema world post /world/qqbot/actions/message.post --channel "${channel}" --message 'draft'` } };
const result = (id: string, output: string) => ({
  type: "tool_call_output", status: "completed", tool_call_id: id, output,
});
const ack = (extra:object={}) => result("a", JSON.stringify({
  ok:true, world:"qqbot", channelId:channel, sentCount:1, messageIds:["one"], sentMessages:["first"], ...extra,
}));
const ok = ack();
const trace = (...events: unknown[]) => parseSessionTraceTurns(
  events.map(payload => JSON.stringify({ type: "model_msg", payload })).join("\n"),
  { defaultSender: "guest" },
);

describe("One external conversation, not a transcript of model inputs", () => {
  it("uses the explicit observed bot identity, not a name, app ID or inferred account", () => {
    const parse = (x: unknown) =>
      parseQQBotConfig({ observer_bot_user_id: x }, ".", "fixture")?.observerBotUserId;
    expect(parse(undefined)).toBeUndefined();
    expect(parse(" 12345 ")).toBe("12345");
    for (const x of ["", "display name", 123]) expect(() => parse(x)).toThrow(/observer_bot_user_id/);
  });

  it("does not archive an authored disposition as someone speaking, even for plain fallback inputs", () => {
    for (const prefix of ['revision="1"', 'source="author" kind="disposition" revision="2"']) {
      const header = `<OriginTaste ${prefix}>\nlikes books\n</OriginTaste>\n`;
      expect(trace(user(header + "hello"), end).map(t => t.inputText)).toEqual(["hello"]);
      expect(trace(user(header), end)).toEqual([]);
      expect(trace(user(header + "Summarize the task transcript above"), end)).toEqual([]);
    }
    const mentioned = "a visitor wrote &lt;OriginTaste&gt;";
    expect(trace(user(`<Input><Message>${mentioned}</Message></Input>`), end)[0]?.inputText).toBe(mentioned);
  });

  for (const kind of ["idle_wakeup", "ambient_check", "self_schedule", "defer_elapsed"]) {
    it("keeps only the internal event and actual outward words: " + kind, () => {
      const route = kind === "defer_elapsed" ? `<Channel>${channel}</Channel>` :
        `<Target world="qqbot" channel="${channel}" />`;
      const wake = user('<RecentTurns>old praise</RecentTurns>' +
        `<Event type="${kind}">${route}<MyNote>my plan</MyNote></Event>` +
        '<ContactPreference>private note</ContactPreference>');
      expect(trace(wake, post, ok, end)).toMatchObject([{
        channel, sender: "内部唤醒", inputText: `<Event type="${kind}" /> 无新来信`, actionText: "first",
      }]);
      for (const receipt of ['{"ok":false}', '{}', '{"ok":true}', '{"ok":true,"sentCount":2,"messageIds":["one"]}']) {
        expect(trace(wake, post, result("a", receipt), end)).toEqual([]);
      }
      expect(trace(wake, end)).toEqual([]);
      expect(trace(wake, post, end)).toEqual([]);
    });
  }

  it("requires one root call and one completed output with the same nonempty ID", () => {
    const msg = user(`<Input><Channel>${channel}</Channel><Message>hello</Message></Input>`);
    for (const events of [
      [ok], [{...post,tool_call_id:undefined},ok], [post,{...ok,tool_call_id:"other"}],
      [post,{...ok,status:"failed"}], [post,{...ok,status:undefined}], [post,{...ok,name:"other"}],
      [{...post,tool_name:"exec_command"},ok], [post,{...ok,role:"assistant"}],
      [post,post,ok], [shell,post,ok], [post,shell,ok], [post,result("a","{}"),ok],
      [post,{...ok,type:"partial_tool_call_output"}],
    ]) expect(trace(msg,...events,end)[0].actionText).toBe("");
  });

  it("keeps a confirmed burst once, even without a final reply after a model failure", () => {
    const msg = user(`<Input><Channel>${channel}</Channel><Message>hello</Message></Input>`);
    const sent = ack({sentCount:2,messageIds:["x","y"],sentMessages:["approved","actual"]});
    expect(trace(msg,post,{type:"request_end",status:"fatal"},sent,sent,post,sent))
      .toMatchObject([{inputText:"hello",actionText:"approved\nactual"}]);
  });

  it("matches parallel root calls in receipt order and never replays the same message ID", () => {
    const msg = user(`<Input><Channel>${channel}</Channel><Message>hello</Message></Input>`);
    const second = ack({messageIds:["two"],sentMessages:["second"]});
    expect(trace(msg,{...post,role:"assistant"},{...post,tool_call_id:"b"},
      {...second,tool_call_id:"b",role:"user"},ok,{...post,tool_call_id:"c"},{...ok,tool_call_id:"c"}))
      .toMatchObject([{inputText:"hello",actionText:"second\nfirst"}]);
  });

  it("does not copy an ACK for another channel into this conversation", () => {
    const msg = user(`<Input><Channel>${channel}</Channel><Message>hello</Message></Input>`);
    expect(trace(msg, post, ack({channelId:channel+"2"}), end)[0].actionText).toBe("");
  });

  it("represents a single sticker, not a second photo, and keeps genuine inbound after failure", () => {
    const msg = user(`<Input><Channel>${channel}</Channel><Name>guest</Name>` +
      '<Message><Attachment kind="sticker"></Attachment>[face]</Message></Input>');
    expect(trace(msg, post, result("a", '{"ok":false}'), end)).toMatchObject([{
      sender: "guest", inputText: "[表情] [face]", actionText: "",
    }]);
    expect(trace(msg, post, ok, end)).toMatchObject([{ sender: "guest", actionText: "first" }]);
  });
});

it("requires one-to-one human links distinct from the observer bot identity", () => {
  const parse = (links: unknown) =>
    parseQQBotConfig({ observer_bot_user_id: "901", observer_user_map: links }, ".", "test");
  expect(parse({ a: "123", b: "456" })?.observerUserMap).toEqual({ a: "123", b: "456" });
  for (const x of [{ a: 123 }, { a: "901" }, { a: "123", b: "123" }, { a: "nickname" }, []]) {
    expect(() => parse(x)).toThrow(/observer_user_map/);
  }
});

describe("Confirmed speech is route-bound, not the last model message", () => {
  const msg = user('<Input><World>qqbot</World><Channel>'+channel+'</Channel><Message>hello</Message></Input>');
  const plain = { ...end, text: "<Action>draft</Action>" };
  const record = (payload:unknown, origin:string[]=[],type="model_msg") =>
    JSON.stringify({type, origin, payload});
  it("retains the actual input, never a model report, another tool's stdout or a malformed receipt",()=>{
    for (const actions of [[],[post],[post,ack({channelId:"other"})],[post,ack({world:"other"})],
      [post,ack({sentCount:2,messageIds:["same","same"],sentMessages:["x","y"]})],
      [post,ack({ok:undefined,success:true})],[post,ack({sentCount:undefined})],
      [post,ack({messageIds:undefined,messageId:"one"})],[post,ack({messageIds:["x","y"]})],
      [post,ack({messageIds:[" "]})],[post,ack({sentMessages:[null]})],
      [post,ack({sentMessages:["one","two"]})],[post,ack({sentMessages:undefined})],
      [post,result("a","stdout\n"+ok.output)],[{...end,text:ok.output}],
      [shell,ok],[{...shell,arguments:{command:shell.arguments.cmd}},ok],
      [{...post,name:"mcp__other__post"},ok],[{...post,name:"mcp__ema__post_extra"},ok]]) {
      expect(trace(msg,...actions,plain)).toMatchObject([{inputText:"hello",channel,actionText:""}]);
    }
    expect(trace(msg,post,ok,end)[0].actionText).toBe("first");
  });
  it("accepts direct replies only for the current private World and channel pair", () => {
    const incoming = (world: string, channel: string) => user(msg.text +
      `\n<Input><World>${world}</World><Channel>${channel}</Channel><Message>now</Message></Input>`);
    for (const [world, channel] of [["studio", "studio:chat"], ["webui", "webui:chat"], ["hd0", "hd0:room"]]) {
      const prompt = incoming(world, channel);
      expect(trace(prompt, plain)).toMatchObject([{ inputText: "now", channel, actionText: "draft" }]);
      expect(trace(prompt, post, ok, plain)[0].actionText).toBe("");
    }
    for (const [world, channel] of [["studio", "hd0:room"], ["webui", "web:chatroom:x"], ["hd0", "webui:chat"]]) {
      expect(trace(incoming(world, channel), plain)[0].actionText).toBe("");
    }
  });
  it("keeps unwrapped direct replies even when the text mentions another channel", () => {
    expect(trace(user("ordinary"),plain)[0].actionText).toBe("draft");
    expect(trace(user("explain <Channel>web:chatroom:x</Channel>"),plain)[0])
      .toMatchObject({channel:"direct",actionText:"draft"});
  });
  it("retains the World ID validator but never treats raw Web or CLI output as confirmed words",()=>{
    const web = user("<Input><World>web</World><Channel>web:chatroom:x</Channel><Message>hi</Message></Input>");
    const raw = {success:true,channelId:"web:chatroom:x",item:{id:"x"}};
    expect(acknowledgedMessageIds(raw,"web","web:chatroom:x")).toEqual(["x"]);
    expect(trace(web,post,result("a",JSON.stringify(raw)),end)[0].actionText).toBe("");
    expect(trace(web,post,ack({world:"web",channelId:"web:chatroom:x"}),end)[0].actionText).toBe("first");
  });
  it("ignores nested users, completions, compaction and harness notices without changing the root turn",()=>{
    const child=["worker"];
    const rows=[record(msg),record(user("assignment"),child),record(plain,child),
      record({type:"compaction_begin"},child,"event_msg"),record(post),
      record({...user("system notice"),sender:"harness"}),record(ok,child),
      record({type:"compaction_end"},child,"event_msg"),record(ok),record(end)];
    expect(parseSessionTraceTurns(rows.join("\n"))).toMatchObject([{inputText:"hello",actionText:"first"}]);
    expect(parseSessionTraceTurns([record(msg),record(plain,child)].join("\n"))).toEqual([]);
  });
  it("never reads a receipt from a process, including polls whose stdout looks like one",()=>{
    const poll=(id:string)=>({type:"tool_call",name:"input_command",arguments:{process_id:"p"},tool_call_id:id});
    const rows=[shell,result("a","prefix\n[process running with process_id p; poll]"),
      poll("b"),result("b","[process still running with process_id p]"),poll("c"),result("c",ok.output)];
    expect(trace(msg,...rows,...rows,end)[0].actionText).toBe("");
    const wrapper="[RFC-0002 Channel Event] incoming";
    expect(trace(user(wrapper),...rows,end)[0].inputText).toBe(wrapper);
  });
});

it("a media-only ACK counts once without inventing dialogue or retaining the path", () => {
  const msg=user(`<Input><Channel>${channel}</Channel><Message>hi</Message></Input>`);
  const turns=trace(msg,{...post,arguments:{to:"recipient",image:"test.png"}},
    ack({messageIds:["image-1"],sentMessages:[""]}));
  expect(turns).toMatchObject([{inputText:"hi",actionText:""}]);
  expect(JSON.stringify(turns)).not.toContain("test.png");
});
