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
import type { LiveConversationTurn } from "./types.js";
import { WorldPostLog } from "./world-posts.js";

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

/**
 * Parses a Penguin session trace `.jsonl` file (or array of trace records) into committed
 * `LiveConversationTurn[]` tuples `<Input_t, latentOS_t, Action_t>`.
 *
 * Concurrency-safe for parallel Route Sessions: any trailing in-flight user turn that does not
 * yet have a committed assistant text reply or `ema world post` tool call is ignored until it lands.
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
    toolOutputs: string[];
    postLog: WorldPostLog;
    textChunks: string[];
  } | null = null;

  const flushPending = () => {
    if (
      !pendingUser ||
      (pendingUser.textChunks.length === 0 && !pendingUser.postLog.posts.length)
    ) {
      return;
    }

    // Strip only the host's leading author envelope (legacy and current).
    // Raw fallback turns must not turn a portrayal revision into an incoming message.
    // A literal tag mentioned inside <Input> is not a header.
    const original = pendingUser.rawText.trim();
    const rawUserText = original.replace(
      /^<OriginTaste (?:source="author" kind="disposition" )?revision="\d+">\r?\n[^<]*\r?\n<\/OriginTaste>(?:\r?\n|$)/u,
      "",
    ).trimStart();
    // Life is a choice, not an incoming message or a confirmed utterance.
    // The device ACK is committed separately, never inferred from a draft.
    if ((original && !rawUserText) || rawUserText.startsWith('<Event type="life" ')) {
      pendingUser = null;
      return;
    }
    const rawAssistantPreview = pendingUser.textChunks.join("\n").trim();
    // Skip Penguin internal compaction summary prompts & context_summary headers
    if (
      rawUserText.startsWith("[context_summary]") ||
      rawUserText.startsWith("Summarize the task transcript above") ||
      rawAssistantPreview.startsWith("[summary]")
    ) {
      pendingUser = null;
      return;
    }

    // The wake envelope is the actor's context, not something a person said.
    // Reduce it before indexing: recap, configuration and tool instructions are not new evidence.
    // Studio includes previous Inputs; only the last actual envelope belongs
    // to this turn. An example <Input>...</Input> has no message.
    const envelope = [...rawUserText.matchAll(/<Input\b[^>]*>([\s\S]*?)<\/Input>/gi)]
      .filter(match => /<Message\b/i.test(match[1])).at(-1)?.[1];
    const wake = rawUserText.match(/<Event\s+type=["'](idle_wakeup|defer_elapsed|self_schedule|ambient_check)["'](?:\s|>)/i);
    const current = envelope ?? (wake ? rawUserText : "");
    const target = wake ? rawUserText.match(/<Target\b[^>]*>/i)?.[0] : undefined;
    const channelHint = target?.match(/\bchannel=["']([^"']+)["']/i)?.[1]
      ?? current.match(/<Channel>([^<]+)<\/Channel>/i)?.[1]?.trim();
    const worldHint = target?.match(/\bworld=["']([^"']+)["']/i)?.[1]
      ?? current.match(/<World>([^<]+)<\/World>/i)?.[1]?.trim()
      ?? channelHint?.match(/^([a-z][\w-]*):/i)?.[1];
    const routed = !!wake || (!!worldHint && worldHint !== "studio");
    const messages = pendingUser.postLog.posts
      .filter(p => !!worldHint && !!channelHint && p.world === worldHint && p.channel === channelHint)
      .map(p => p.text).filter(Boolean);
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
      inputText = `<Event type="${wake[1]}" /> 无新来信`;
    } else if (qqMatch) {
      channel = `qq:group:${qqMatch[2]}`;
      sender = qqMatch[3].trim();
      inputText = `[QQ群「${qqMatch[1]}」- ${sender}]: ${qqMatch[4].trim()}`;
    } else {
      // Detect Web / Channel XML wrapper if present
      if (channelHint) channel = channelHint;
      const nameMatch = current.match(/<Name>([^<]+)<\/Name>/i);
      if (nameMatch) {
        sender = nameMatch[1].trim();
      }
      const msgMatches = [...current.matchAll(/<Message\b([^>]*)>([\s\S]*?)<\/Message>/gi)];
      // Speaker numbers are only local to a batch. A display name shared
      // by several people or a background exchange cannot witness a reply.
      ambiguousSource = msgMatches.length > 1 || sender === "多人" ||
        (!!envelope && (!nameMatch || !channelHint || !msgMatches.length)) ||
        msgMatches.some(m => /\s(?:speaker\s*=|replyTo\s*=\s*["'](?:unresolved|member)["'])/i.test(m[1]));
      if (msgMatches.length > 0) {
        inputText = msgMatches
          .map((m) => {
            const body = m[2]
              .replace(/<Attachment\b[^>]*kind=["']sticker["'][^>]*>/gi, "[表情] ")
              .replace(/<Attachment\b[^>]*kind=["']image["'][^>]*>/gi, "[图片] ")
              .replace(/<Attachment\b[^>]*>/gi, "[附件] ")
              .replace(/<\/Attachment>/gi, "")
              .replace(/\s+/g, " ")
              .trim();
            if (!body) return "";
            const speaker = m[1].match(/\sspeaker="([1-9][0-9]{0,3})"/)?.[1];
            if (!speaker) return body;
            const name = m[1].match(/\sby="([^"]{1,240})"/)?.[1];
            return "【成员" + speaker + (name ? "·" + name : "") + "】" + body;
          })
          .filter(Boolean)
          .join(" / ");
      } else if (
        rawUserText.includes("[RFC-0002 Channel Event]") &&
        pendingUser.toolOutputs.length > 0
      ) {
        inputText = `[频道消息事件 (${channel})]: ${pendingUser.toolOutputs.join(" ").slice(0, 360)}`;
      }
    }

    const rawAssistantText = pendingUser.textChunks.join("\n").trim();
    // Only a single leading actor tag is evidence. Provider thinking, tool
    // output, quoted examples and inferred feelings are not actor speech.
    const os = rawAssistantText.match(/^<OS>([\s\S]*?)<\/OS>/i);
    const latentOS = os && !/<\/?(?:OS|Action)>/i.test(os[1]) &&
      !/<\/?OS>/i.test(rawAssistantText.slice(os[0].length)) ? os[1].trim() : "";
    // Strip annotations before selecting explicit speech. Keep every
    // completed segment but never import trailing notes or partial drafts.
    const speech = rawAssistantText.replace(/<OS>[\s\S]*?(?:<\/OS>|$)/gi, "");
    const actionText = routed || pendingUser.postLog.attempted ? messages.join("\n")
      : /^\s*<Action>/i.test(speech)
        ? [...speech.matchAll(/<Action>([\s\S]*?)<\/Action>/gi)].map(m => m[1].trim()).join("\n")
        : speech.trim();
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
        toolOutputs: [],
        postLog: new WorldPostLog(),
        textChunks: [],
      };
    } else if (pendingUser && (p.type === "tool_call" || p.type === "tool_call_output")) {
      pendingUser.postLog.observe(p);
      if (p.type === "tool_call_output" && typeof p.output === "string") {
        pendingUser.toolOutputs.push(p.output.replace(/\s+/g, " ").trim());
      }
    } else if (pendingUser && p.role === "assistant") {
      if (p.type === "text" && typeof p.text === "string") {
        pendingUser.textChunks.push(p.text);
      }
    }
  }

  flushPending();
  return turns;
}
