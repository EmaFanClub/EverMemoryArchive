import { describe, expect, it } from "vitest";
import { parseSessionTraceTurns } from "../src/cognition/trace-parser.js";
import { WorldPostLog } from "../src/cognition/world-posts.js";
import { parseQQBotConfig } from "../src/config-parsers.js";

const channel = "qqbot:group:room";
const user = (text: string) => ({ type: "text", role: "user", text });
const end = { type: "text", role: "assistant", text: "internal summary" };
const post = {
  type: "tool_call", name: "exec_command", tool_call_id: "a",
  arguments: { cmd: `ema world post /world/qqbot/actions/message.post --channel "${channel}" --message 'first' --message "draft"` },
};
const result = (id: string, output: string) => ({
  type: "tool_call_output", status: "completed", tool_call_id: id, output,
});
const ok = result("a", '{"ok":true,"sentCount":1,"totalCount":2,"messageIds":["one"],"interruptedByInbound":true}');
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

  it("only supports missing call IDs in legacy transcripts, never in the live stream", () => {
    const log = new WorldPostLog();
    log.observe({ ...post, tool_call_id: undefined });
    expect(log.posts).toEqual([]);
  });

  it("matches an async ACK by process and call ID, once and in full", () => {
    const log = new WorldPostLog();
    log.observe(post);
    log.observe(result("a", "[process running with process_id p1; poll]"));
    const poll = (id: string, process_id: string) => ({
      type: "tool_call", name: "input_command", tool_call_id: id, arguments: { process_id },
    });
    log.observe(poll("b", "p2"));
    log.observe(result("b", ok.output));
    expect(log.posts).toEqual([]);
    log.observe(poll("c", "p1"));
    const ack = result("c", '{"ok":true,"sentCount":2,"messageIds":["x","y"]}');
    log.observe(ack);
    log.observe(ack);
    expect(log.posts.map(p => p.text)).toEqual(["first", "draft"]);
  });

  it("does not copy an ACK for another channel into this conversation", () => {
    const other = { ...post, arguments: { cmd: post.arguments.cmd.replace(channel, channel + "2") } };
    const msg = user(`<Input><Channel>${channel}</Channel><Message>hello</Message></Input>`);
    expect(trace(msg, other, ok, end)[0].actionText).toBe("");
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
