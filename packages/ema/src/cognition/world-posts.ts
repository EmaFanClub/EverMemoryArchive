import { parseToolArgs } from "./sse-stream.js";

export interface WorldPost {
  callId?: string;
  world: string;
  channel?: string;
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
  const channel = command.match(/--channel\s+["']?([^"'\s]+)/)?.[1] ??
    command.match(/"channelId"\s*:\s*"([^"]+)"/)?.[1];
  const messages: string[] = [];
  for (const m of command.matchAll(/(?:--message|--voice|--text|-m)\s+(?:"((?:\\.|[^"\\])*)"|'([^']*)')/g)) {
    const text = (m[1] !== undefined ? m[1].replace(/\\"/g, '"').replace(/\\\\/g, "\\") : m[2]).trim();
    if (text) messages.push(text);
  }
  if (!messages.length) {
    const json = command.match(/\{[\s\S]*"(?:message|content)"\s*:\s*"((?:\\.|[^"\\])*)"/);
    if (json) messages.push(json[1].replace(/\\"/g, '"').replace(/\\\\/g, "\\").trim());
  }
  return { world, channel, messages };
}

/** One turn, one projection for live chat and D0. Never store a pending draft as an ACK. */
export class WorldPostLog {
  readonly posts: WorldPost[] = [];
  private readonly calls = new Map<string, Draft>();
  private readonly processes = new Map<string, Draft>();
  attempted = false;
  constructor(private readonly legacyTranscript = false) {}

  private append(draft: Draft, count: number): void {
    for (const text of draft.messages.slice(0, count)) {
      this.posts.push({ callId: draft.callId, world: draft.world, channel: draft.channel, text });
    }
  }

  observe(p: Record<string, unknown>): void {
    const id = typeof p.tool_call_id === "string" ? p.tool_call_id : "";
    if (p.type === "tool_call") {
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
      // Historical id-less transcripts and other adapters lack the QQ receipt protocol.
      if (draft.world !== "qqbot" || (!id && this.legacyTranscript)) {
        this.append(draft, draft.messages.length);
      } else if (id) this.calls.set(id, draft);
      return;
    }
    if (p.type !== "tool_call_output") return;
    const draft = this.calls.get(id);
    if (!draft) return;
    this.calls.delete(id);
    if (p.status && p.status !== "completed") return;
    const output = typeof p.output === "string" ? p.output.trim() : "";
    const running = output.match(/^\[process running with process_id ([^;\s]+);/);
    if (running) {
      this.processes.set(running[1], draft);
      return;
    }
    const ack = parseToolArgs(output);
    if (ack.ok !== true) return;
    const ids = Array.isArray(ack.messageIds) ? ack.messageIds : [ack.messageId];
    const count = ack.sentCount ?? 1;
    if (
      typeof count !== "number" || !Number.isSafeInteger(count) || count < 1 ||
      count > ids.length || ids.slice(0, count).some(x => typeof x !== "string" || !x.trim())
    ) return;
    this.append(draft, count);
  }
}
