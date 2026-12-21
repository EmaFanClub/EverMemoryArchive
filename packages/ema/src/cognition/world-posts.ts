import { parseToolArgs } from "./sse-stream.js";

export interface WorldPost {
  callId?: string;
  world: string;
  channel?: string;
  messageId: string;
  text: string;
}

interface Draft {
  callId?: string;
  world: string;
  channel?: string;
  messages: string[];
}

function readDraft(command: string): Draft | undefined {
  if (!command.includes("ema world post")) return;
  const world = command.match(/\/world\/([^/\s]+)\/actions\/message\.post\b/)?.[1];
  if (!world) return;
  // Parse flags outside quoted values. Unsupported shell expressions are not
  // evidence. In particular a quoted message is not another --channel flag.
  const tokens = command.match(/"(?:\\.|[^"\\])*"|'[^']*'|[^\s"']+/g) ?? [];
  const value = (s: string) => s.startsWith('"') ? s.slice(1,-1).replace(/\\(["\\])/g, "$1")
    : s.startsWith("'") ? s.slice(1,-1) : s;
  let channel: string | undefined;
  let body: Record<string, unknown> = {};
  let attachment = false;
  const messages: string[] = [];
  for (let i=0; i<tokens.length; i++) {
    const flag = tokens[i];
    if (/^--channel(?:-id)?$/.test(flag)) channel = value(tokens[++i] ?? "");
    else if (/^--(image|audio|video|file)$/.test(flag)) attachment = !!tokens[++i];
    else if (/^(--message|--text|-m|--voice)$/.test(flag)) {
      const text = value(tokens[++i] ?? "").trim();
      if (text) messages.push(text);
    } else if (value(flag).startsWith("{")) body = parseToolArgs(value(flag));
  }
  if (channel === undefined && typeof body.channelId === "string") channel = body.channelId;
  if (!messages.length) {
    // The CLI expands arrays only for a burst. For single posts the World
    // receives the scalar, even when the body also contains a messages array.
    const burst = Array.isArray(body.messages) ? body.messages.map(x => String(x ?? "").trim()).filter(Boolean) : [];
    const values = burst.length > 1 ? burst : [body.voiceText ?? body.message ?? body.content ?? burst[0]];
    for (const entry of values) if (typeof entry === "string" && entry.trim()) messages.push(entry.trim());
  }
  // Media-only posts count as delivery, not as spoken words. Never retain the file path.
  if (!messages.length && (attachment || body.attachment)) messages.push("");
  return { world, channel, messages };
}

/** One turn, one projection for live chat and D0. Never store a pending draft as an ACK. */
export class WorldPostLog {
  readonly posts: WorldPost[] = [];
  private readonly calls = new Map<string, Draft>();
  private readonly processes = new Map<string, Draft>();
  attempted = false;
  private readonly observedCalls = new Set<string>();

  observe(p: Record<string, unknown>): void {
    const id = typeof p.tool_call_id === "string" ? p.tool_call_id : "";
    if (p.type === "tool_call") {
      if (id && this.observedCalls.has(id)) return;
      if (id) this.observedCalls.add(id);
      const name = p.name || p.tool_name;
      const args = parseToolArgs(p.arguments);
      if (name === "input_command" && id) {
        const process = String(args.process_id ?? "");
        const draft = this.processes.get(process);
        if (draft) this.calls.set(id, draft);
        this.processes.delete(process);
        return;
      }
      if (name && name !== "exec_command") return;
      const draft = readDraft(String(args.command || args.cmd || ""));
      if (!draft) return;
      draft.callId = id;
      this.attempted = true;
      // Transcripts and live streams share this rule: a command is not a receipt.
      if (id && draft.channel && draft.messages.length) this.calls.set(id, draft);
      return;
    }
    if (p.type !== "tool_call_output") return;
    const draft = this.calls.get(id);
    if (!draft) return;
    this.calls.delete(id);
    if (p.status && p.status !== "completed") return;
    const output = typeof p.output === "string" ? p.output.trim() : "";
    const running = output.match(/(?:^|\n)\[process (?:still )?running with process_id ([^;\s\]]+)(?:;[^\]]*)?\]$/);
    if (running) {
      this.processes.set(running[1], draft);
      return;
    }
    const ids = acknowledgedMessageIds(parseToolArgs(output), draft.world, draft.channel);
    if (ids.length > draft.messages.length) return;
    ids.forEach((messageId, i) => this.posts.push({
      callId: draft.callId, world: draft.world, channel: draft.channel, messageId, text: draft.messages[i],
    }));
  }
}

/** The same receipt rule applies to the HTTP response and the compact CLI output. */
export function acknowledgedMessageIds(value: unknown, world: string, channel?: string): string[] {
  if (!value || typeof value !== "object") return [];
  const ack = value as Record<string, unknown>;
  if ((ack.ok ?? ack.success) !== true || ack.success === false ||
      (ack.world !== undefined && ack.world !== world) ||
      (ack.channelId !== undefined && ack.channelId !== channel)) return [];
  const idFrom = (v: unknown) => v && typeof v === "object" ? (v as { id?: unknown }).id : undefined;
  const ids = Array.isArray(ack.messageIds) ? ack.messageIds : [idFrom(ack.result) ?? ack.messageId ?? idFrom(ack.item)];
  const count = ack.sentCount ?? 1;
  if (typeof count !== "number" || !Number.isSafeInteger(count) || count < 1 || count > ids.length) return [];
  const sent = ids.slice(0, count);
  return sent.every(id => typeof id === "string" && id.trim()) && new Set(sent).size === count ? sent : [];
}
