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

/**
 * Extracts spoken outbound messages from an `exec_command` tool call invoking `ema world post`.
 */
function extractEmaWorldPostMessageFromToolCall(payload: any): string | null {
  if (!payload || payload.type !== "tool_call") return null;
  const toolName = String(payload.name || payload.tool_name || "");
  if (toolName && toolName !== "exec_command") return null;
  let argsObj: Record<string, unknown> | null = null;
  if (typeof payload.arguments === "string") {
    try {
      argsObj = JSON.parse(payload.arguments) as Record<string, unknown>;
    } catch {
      argsObj = null;
    }
  } else if (payload.arguments && typeof payload.arguments === "object") {
    argsObj = payload.arguments as Record<string, unknown>;
  }
  const cmd = String(argsObj?.command || argsObj?.cmd || "");
  if (!cmd.includes("ema world post")) return null;

  // Match --message "..." / --message '...' / -m "..." / -m '...'
  const flagDouble = cmd.match(/(?:--message|--text|-m)\s+"((?:\\.|[^"\\])*)"/);
  if (flagDouble) {
    return flagDouble[1].replace(/\\"/g, '"').replace(/\\\\/g, "\\").trim() || null;
  }
  const flagSingle = cmd.match(/(?:--message|--text|-m)\s+'([^']*)'/);
  if (flagSingle) {
    return flagSingle[1].trim() || null;
  }
  // Match inline JSON body containing "message" or "content"
  const jsonMatch = cmd.match(/\{[\s\S]*"(?:message|content)"\s*:\s*"((?:\\.|[^"\\])*)"[\s\S]*\}/);
  if (jsonMatch) {
    return jsonMatch[1].replace(/\\"/g, '"').replace(/\\\\/g, "\\").trim() || null;
  }
  return null;
}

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

    if (parsed.type === "event_msg") {
      if (parsed.payload?.type === "compaction_begin") {
        inCompaction = true;
      } else if (parsed.payload?.type === "compaction_end") {
        inCompaction = false;
      }
      continue;
    }
    if (inCompaction) continue;
    if ((parsed.origin?.length ?? 0) > 0) continue;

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
      rec?.type === "event_msg" &&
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
    worldPostMessages: string[];
    thinkingChunks: string[];
    textChunks: string[];
  } | null = null;

  const flushPending = () => {
    if (
      !pendingUser ||
      (pendingUser.textChunks.length === 0 && pendingUser.worldPostMessages.length === 0)
    ) {
      return;
    }

    const rawUserText = pendingUser.rawText.trim();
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

    // Skip silent synthetic wakeup turns (`idle_wakeup` / `defer_elapsed` / `self_schedule` / `ambient_check`)
    // that sent no outbound message so quiet no-op ticks never pollute L0 episodic memory, SoftThreads, or cold archive.
    if (
      pendingUser.worldPostMessages.length === 0 &&
      /<Event\s+type=["'](?:idle_wakeup|defer_elapsed|self_schedule|ambient_check)["'](?:\s|>)/i.test(
        rawUserText,
      )
    ) {
      pendingUser = null;
      return;
    }

    let sender = defaultSender;
    let channel = defaultChannel;
    let inputText = rawUserText;

    // Detect QQ Runner wrapper format: [来自 QQ 群 "..." (2000000001) 中 @你的消息]:
    const qqMatch = rawUserText.match(
      /^\[来自\s*QQ\s*群\s*"([^"]*)"\s*\((\d+)\)[^\]]*\]:\s*\n发送人:\s*([^\n]+)\n消息内容:\s*([\s\S]*?)(?:\n\n请以伴侣身份[\s\S]*)?$/,
    );
    if (qqMatch) {
      channel = `qq:group:${qqMatch[2]}`;
      sender = qqMatch[3].trim();
      inputText = `[QQ群「${qqMatch[1]}」- ${sender}]: ${qqMatch[4].trim()}`;
    } else {
      // Detect Web / Channel XML wrapper if present
      const chMatch = rawUserText.match(/<Channel>([^<]+)<\/Channel>/i);
      if (chMatch) {
        channel = chMatch[1].trim();
      }
      const nameMatch = rawUserText.match(/<Name>([^<]+)<\/Name>/i);
      if (nameMatch) {
        sender = nameMatch[1].trim();
      }
      const msgMatches = [...rawUserText.matchAll(/<Message[^>]*>([\s\S]*?)<\/Message>/gi)];
      if (msgMatches.length > 0) {
        inputText = msgMatches
          .map((m) =>
            m[1]
              .replace(/<Attachment[^>]*kind=["'](image|sticker)["'][^>]*\/?>/gi, "[图片]")
              .replace(/<Attachment[^>]*\/?>/gi, "[附件]")
              .replace(/\s+/g, " ")
              .trim(),
          )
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
    const osTagMatch = rawAssistantText.match(/<OS>([\s\S]*?)<\/OS>/i);
    const actionTagMatch = rawAssistantText.match(/<Action>([\s\S]*?)<\/Action>/i);

    let latentOS = "";
    let actionText = rawAssistantText;

    if (pendingUser.worldPostMessages.length > 0) {
      actionText = pendingUser.worldPostMessages.join("\n");
      if (osTagMatch) {
        latentOS = osTagMatch[1].trim();
      } else if (pendingUser.thinkingChunks.length > 0) {
        latentOS = pendingUser.thinkingChunks
          .join(" ")
          .replace(/\*\*[^*]+\*\*/g, "")
          .replace(/\s+/g, " ")
          .trim()
          .slice(0, 260);
      } else {
        latentOS = "（在心里掂量好语气，直接通过外部世界发了消息过去）";
      }
    } else if (osTagMatch && actionTagMatch) {
      latentOS = osTagMatch[1].trim();
      actionText = actionTagMatch[1].trim();
    } else {
      actionText = rawAssistantText
        .replace(/<OS>[\s\S]*?<\/OS>/gi, "")
        .replace(/<\/?Action>/gi, "")
        .trim();
      if (osTagMatch) {
        latentOS = osTagMatch[1].trim();
      } else if (pendingUser.thinkingChunks.length > 0) {
        latentOS = pendingUser.thinkingChunks
          .join(" ")
          .replace(/\*\*[^*]+\*\*/g, "")
          .replace(/\s+/g, " ")
          .trim()
          .slice(0, 260);
      } else {
        latentOS = "（静静倾听着对方的话语，在心里温和地整理回应的思绪）";
      }
    }

    const turnIndex = turns.length + 1;
    turns.push({
      turnIndex,
      turnId: `${sessionTag}#turn-${String(turnIndex).padStart(3, "0")}`,
      timestamp: pendingUser.timestamp || new Date().toISOString(),
      sender,
      channel,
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

    if (p.type === "text" && p.role === "user" && typeof p.text === "string") {
      flushPending();
      pendingUser = {
        timestamp: parsed.timestamp || new Date().toISOString(),
        rawText: p.text,
        toolOutputs: [],
        worldPostMessages: [],
        thinkingChunks: [],
        textChunks: [],
      };
    } else if (pendingUser && p.type === "tool_call") {
      const posted = extractEmaWorldPostMessageFromToolCall(p);
      if (posted) {
        pendingUser.worldPostMessages.push(posted);
      }
    } else if (pendingUser && p.type === "tool_call_output" && typeof p.output === "string") {
      pendingUser.toolOutputs.push(p.output.replace(/\s+/g, " ").trim());
    } else if (pendingUser && p.role === "assistant") {
      if (p.type === "thinking" && typeof p.thinking === "string") {
        pendingUser.thinkingChunks.push(p.thinking);
      } else if (p.type === "text" && typeof p.text === "string") {
        pendingUser.textChunks.push(p.text);
      }
    }
  }

  flushPending();
  return turns;
}
