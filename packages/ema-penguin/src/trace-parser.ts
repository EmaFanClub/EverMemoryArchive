/**
 * @prism-shadow/ema - Penguin Session Trace Parser & Context Token Estimator
 *
 * Parses PenguinHarness AMSP `.jsonl` session traces into EMA `<Input_t, latentOS_t, Action_t>`
 * turns, locates forkable root-assistant positions outside compaction spans, and estimates
 * uncompacted context tokens using `@prismshadow/penguin-core/context-limits` (handling
 * base64 images and CJK/ASCII weighting identically to Penguin Server).
 */

import {
  approximateMessagesTokens,
  approximateTokens,
} from "@prismshadow/penguin-core/context-limits";
import type { LiveConversationTurn } from "@prism-shadow/ema-cognition/evidence.js";
import { privateOrigin } from "@prism-shadow/ema-world/settings.js";
import { acknowledgedMessageIds, type WorldPost } from "@prism-shadow/ema-action";
import { XMLParser } from "fast-xml-parser";
import { collectReply } from "./sse-stream.js";
import { readArchiveXml, splitActorText } from "@prism-shadow/ema-action/public-speech.js";

export function scanTraceShardForForkPosition(
  traceJsonlContent: string,
  initialInCompaction = false,
): { lastAssistantOrdinal: number | null; inCompactionAtEnd: boolean } {
  const lines = traceJsonlContent
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  let inCompaction = initialInCompaction;
  let validOrdinal = 0;
  let lastValidAssistantOrdinal: number | null = null;

  for (const line of lines) {
    let parsed: any;
    try {
      parsed = JSON.parse(line);
    } catch {
      continue;
    }
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      continue;
    }
    const currentOrdinal = validOrdinal;
    validOrdinal += 1;
    if ((parsed.origin?.length ?? 0) > 0) continue;

    if (parsed.type === "event_msg") {
      if (parsed.payload?.type === "compaction_begin") {
        inCompaction = true;
      } else if (parsed.payload?.type === "compaction_end") {
        inCompaction = false;
      }
      continue;
    }
    if (inCompaction) continue;

    const p = parsed.payload;
    if (
      parsed.type === "model_msg" &&
      p?.type === "text" &&
      p?.role === "assistant" &&
      typeof p?.text === "string" &&
      p.text.trim() !== ""
    ) {
      lastValidAssistantOrdinal = currentOrdinal;
    }
  }

  return { lastAssistantOrdinal: lastValidAssistantOrdinal, inCompactionAtEnd: inCompaction };
}

/**
 * Finds the 0-based JSONL record ordinal of the latest completed root-assistant text reply
 * outside any compaction span, matching Penguin Server's `forkSessionTrace` validation.
 */
export function findLatestAssistantForkPositionInTrace(traceJsonlContent: string): number | null {
  return scanTraceShardForForkPosition(traceJsonlContent, false).lastAssistantOrdinal;
}

/**
 * Estimates the uncompacted active context token count in a Penguin session trace `.jsonl`
 * since the most recent `compaction_end` event using Penguin's canonical
 * `approximateMessagesTokens` / `approximateTokens` (bypassing base64 image bloat).
 */
export function estimateActiveContextTokensFromTrace(traceJsonlContent: string): number {
  const lines = traceJsonlContent
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const parsedLines = lines.map((line) => {
    try {
      const parsed = JSON.parse(line);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return { line, parsed: parsed as Record<string, unknown> };
      }
    } catch {
      // Malformed/partial line — fall back to Penguin character heuristic
    }
    return { line, parsed: null };
  });

  let lastCompactionEndIdx = -1;
  for (let i = 0; i < parsedLines.length; i++) {
    const rec = parsedLines[i].parsed;
    const payload = rec?.payload;
    if (
      !(Array.isArray(rec?.origin) && rec.origin.length) && rec?.type === "event_msg" &&
      payload &&
      typeof payload === "object" &&
      !Array.isArray(payload) &&
      (payload as Record<string, unknown>).type === "compaction_end"
    ) {
      lastCompactionEndIdx = i;
    }
  }

  const records: any[] = [];
  let fallbackTokens = 0;
  for (let i = lastCompactionEndIdx + 1; i < parsedLines.length; i++) {
    const { line, parsed } = parsedLines[i];
    if (
      parsed &&
      parsed.payload &&
      typeof parsed.payload === "object" &&
      !Array.isArray(parsed.payload)
    ) {
      records.push(parsed);
    } else {
      fallbackTokens += approximateTokens(line);
    }
  }
  return approximateMessagesTokens(records) + fallbackTokens;
}

// Only replay uses archived wire packets. Prompts can include prose and old
// examples around them. Boundaries are literal; XML owns attributes and data.
// Keep entity escapes in the archived input, exactly as in the original log.
const wire = new XMLParser({
  ignoreAttributes:false, attributeNamePrefix:"@", parseTagValue:false, processEntities:false,
  isArray:name=>name==="Message" || name==="Attachment",
});
type Message = {
  "#text"?:string; "@speaker"?:string; "@by"?:string; "@replyTo"?:string;
  Attachment?:{"@kind"?:string}[];
};
type Packet = {
  "@type"?:string; "@kind"?:string; World?:string; Channel?:string;
  Name?:string; Target?:{"@world"?:string;"@channel"?:string}; Message?:(Message|string)[];
};

function packet(raw:string, name:"Input"|"Event") {
  const end="</"+name+">";
  let from=0, result:Packet|undefined;
  while (from<raw.length) {
    const start=raw.indexOf("<"+name,from);
    if (start<0) break;
    const close=raw.indexOf(end,start);
    const single=raw.indexOf("/>",start);
    const stop=close>=0 ? close+end.length : single>=0 ? single+2 : -1;
    if (stop<0) break;
    from=stop;
    const value=readArchiveXml(wire,raw.slice(start,stop))?.[name] as Packet|undefined;
    if (value && (name!=="Input" || value.Message?.length)) result=value;
    if (name!=="Input") break;
  }
  return result;
}

function messageText(m:Message) {
  const parts=(m.Attachment??[]).map(a=>a["@kind"]==="sticker"?"[表情]":a["@kind"]==="image"?"[图片]":"[附件]");
  const body=[...parts,m["#text"]].join(" ").replace(/\s+/g," ").trim();
  const speaker=m["@speaker"], name=m["@by"];
  if (!body || !speaker || !/^[1-9]\d{0,3}$/.test(speaker)) return body;
  return "【成员"+speaker+(name && name.length<=240?"·"+name:"")+"】"+body;
}

// Archive replay only. Live delivery is recorded by the World, not by SSE.
// The target is opaque and the requested words may differ from what was sent.
class TracePosts {
  private readonly calls = new Map<string, boolean>();
  readonly posts: WorldPost[] = [];
  attempted = false;

  observe(p: Record<string, unknown>) {
    const id = p.tool_call_id;
    if (typeof id !== "string" || !id.trim()) return;
    const named = p.name !== undefined || p.tool_name !== undefined;
    const other = [p.name, p.tool_name].some(name => name !== undefined && name !== "mcp__ema__post");
    if (p.type === "tool_call") {
      const post = named && !other && (p.role === undefined || p.role === "assistant");
      this.attempted ||= post;
      // Reusing an ID makes its output ambiguous even if one call was a post.
      this.calls.set(id, post && !this.calls.has(id));
      return;
    }
    if (p.type !== "tool_call_output" || !this.calls.get(id)) return;
    this.calls.set(id, false);
    if (p.status !== "completed" || typeof p.output !== "string" || other ||
        (p.role !== undefined && p.role !== "user")) return;
    let ack: Record<string, unknown>;
    try { ack = JSON.parse(p.output); } catch { return; }
    if (ack?.ok !== true) return;
    const {world, channelId, sentCount, messageIds, sentMessages} = ack;
    if (typeof world !== "string" || !world.trim() || typeof channelId !== "string" || !channelId.trim() ||
        !Array.isArray(messageIds) || messageIds.length !== sentCount ||
        !Array.isArray(sentMessages) || sentMessages.length !== sentCount ||
        !sentMessages.every(text => typeof text === "string")) return;
    acknowledgedMessageIds(ack, world, channelId).forEach((messageId, i) => {
      this.posts.push({callId:id, world, channel:channelId, messageId, text:sentMessages[i]});
    });
  }
}

/**
 * Parses a Penguin session trace `.jsonl` file (or array of trace records) into committed
 * `LiveConversationTurn[]` tuples `<Input_t, latentOS_t, Action_t>`.
 *
 * Concurrency-safe for parallel Route Sessions: any trailing in-flight user turn that does not
 * yet have a committed assistant reply or a paired post receipt is ignored until it lands.
 */
export function parseSessionTraceTurns(
  traceJsonlContent: string,
  options?: {
    sessionId?: string;
    defaultSender?: string;
    defaultChannel?: string;
  },
): LiveConversationTurn[] {
  const sessionTag = (options?.sessionId || "session").slice(-8);
  const defaultSender = options?.defaultSender || "Owner";
  const defaultChannel = options?.defaultChannel || "direct";

  const lines = traceJsonlContent
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const turns: LiveConversationTurn[] = [];
  let pendingUser: {
    timestamp: string;
    rawText: string;
    postLog: TracePosts;
    reply: string;
  } | null = null;

  const flushPending = () => {
    if (
      !pendingUser ||
      (!pendingUser.reply && !pendingUser.postLog.posts.length)
    ) {
      return;
    }

    const original=pendingUser.rawText.trim();
    // Older traces prefixed plain input with a revisioned author note, not a message.
    let rawUserText = original;
    if (original.startsWith("<OriginTaste ")) {
      const end = "</OriginTaste>", close = original.indexOf(end);
      const stop = close + end.length;
      if (close >= 0 && readArchiveXml(wire, original.slice(0, stop))?.OriginTaste?.["@revision"])
        rawUserText = original.slice(stop).trimStart();
    }
    const event=packet(rawUserText,"Event");
    const type=event?.["@type"];
    if ((original && !rawUserText) || type==="life" ||
        ["presence","clock","call","arrival"].includes(event?.["@kind"]??"")) {
      pendingUser=null;
      return;
    }
    const rawAssistantPreview = pendingUser.reply.trim();
    // Skip Penguin internal compaction summary prompts & context_summary headers
    if (
      rawUserText.startsWith("[context_summary]") ||
      rawUserText.startsWith("Summarize the task transcript above") ||
      rawAssistantPreview.startsWith("[summary]")
    ) {
      pendingUser = null;
      return;
    }

    const wake=type && ["idle_wakeup","defer_elapsed","self_schedule","ambient_check"].includes(type) ? type : undefined;
    const current=wake ? event : packet(rawUserText,"Input");
    const target=wake ? current?.Target : undefined;
    const channelHint=target?.["@channel"] ?? (typeof current?.Channel==="string" ? current.Channel : undefined);
    const worldHint=target?.["@world"] ?? (typeof current?.World==="string" ? current.World : undefined) ?? channelHint?.match(/^([a-z][\w-]*):/i)?.[1];
    const routed = !!wake || (!!worldHint && !privateOrigin(worldHint, channelHint));
    const confirmed = new Map<string, string>();
    for (const post of pendingUser.postLog.posts) {
      if (post.world === worldHint && post.channel === channelHint && !confirmed.has(post.messageId))
        confirmed.set(post.messageId, post.text);
    }
    const messages = [...confirmed.values()].filter(Boolean);
    if (wake && !messages.length) {
      pendingUser = null;
      return;
    }

    let ambiguousSource = !!wake;
    let sender = defaultSender;
    let channel = defaultChannel;
    let inputText = rawUserText;

    // Detect QQ Runner wrapper format: [来自 QQ 群 "..." (2000000001) 中 @你的消息]:
    const qqMatch = rawUserText.match(
      /^\[来自\s*QQ\s*群\s*"([^"]*)"\s*\((\d+)\)[^\]]*\]:\s*\n发送人:\s*([^\n]+)\n消息内容:\s*([\s\S]*?)(?:\n\n请以伴侣身份[\s\S]*)?$/,
    );
    if (wake) {
      channel = channelHint || defaultChannel;
      sender = "内部唤醒";
      inputText = `<Event type="${wake}" /> 无新来信`;
    } else if (qqMatch) {
      channel = `qq:group:${qqMatch[2]}`;
      sender = qqMatch[3].trim();
      inputText = `[QQ群「${qqMatch[1]}」- ${sender}]: ${qqMatch[4].trim()}`;
    } else {
      if (channelHint) channel = channelHint;
      if (typeof current?.Name==="string" && current.Name) sender = current.Name;
      const batch=(current?.Message??[]).map(m=>typeof m==="string"?{"#text":m}:m);
      ambiguousSource = batch.length>1 || sender==="多人" ||
        (!!current && (!current.Name || !channelHint)) ||
        batch.some(m=>!!m["@speaker"] || ["unresolved","member"].includes(m["@replyTo"]??""));
      if (batch.length) {
        inputText=batch.map(messageText).filter(Boolean).join(" / ");
      }
    }

    const { latentOS, speech } = splitActorText(rawAssistantPreview);
    const actionText = routed || pendingUser.postLog.attempted ? messages.join("\n") : speech;
    // Keep the incoming turn (and stable cursor) even if no post was confirmed.

    const turnIndex = turns.length + 1;
    turns.push({
      turnIndex,
      turnId: `${sessionTag}#turn-${String(turnIndex).padStart(3, "0")}`,
      timestamp: pendingUser.timestamp || new Date().toISOString(),
      sender,
      channel,
      ...(ambiguousSource ? { ambiguousSource: true } : {}),
      inputText,
      latentOS,
      actionText,
    });

    pendingUser = null;
  };

  let inCompactionSpan = false;

  for (const line of lines) {
    let parsed: any;
    try {
      parsed = JSON.parse(line);
    } catch {
      continue;
    }
    if (parsed?.origin?.length) continue;
    if (parsed?.type === "event_msg") {
      if (parsed.payload?.type === "compaction_begin") {
        flushPending();
        inCompactionSpan = true;
      } else if (parsed.payload?.type === "compaction_end") {
        pendingUser = null;
        inCompactionSpan = false;
      }
      continue;
    }
    if (inCompactionSpan) continue;
    if (parsed?.type !== "model_msg" || !parsed?.payload) continue;
    const p = parsed.payload;

    if (p.type === "text" && p.role === "user" && p.sender === "harness") continue;
    if (p.type === "text" && p.role === "user" && typeof p.text === "string") {
      flushPending();
      pendingUser = {
        timestamp: parsed.timestamp || new Date().toISOString(),
        rawText: p.text,
        postLog: new TracePosts(),
        reply: "",
      };
    } else if (pendingUser) {
      pendingUser.reply = collectReply(pendingUser.reply, p);
      if (p.type === "tool_call" || p.type === "tool_call_output") pendingUser.postLog.observe(p);
    }
  }

  flushPending();
  return turns;
}
