/**
 * @prism-shadow/ema - Behavioral Test Tool Firewall
 *
 * Enforces a hard, programmatic `always-ask` approval boundary on live/forked Penguin
 * sessions during behavioral E2E tests so an agent can NEVER leak messages to production
 * QQ/Bilibili ports (e.g. :7812 / :17480) or mutate live workspace/persona files — even
 * when forked from a real router session whose earlier trace mentions production URLs.
 */

import type { ApprovalDecisionResult, ApprovalToolCallInfo } from "../cognition/llm-client.js";

export interface ToolFirewallPolicy {
  /** Exact ephemeral test World Server URL (e.g. `http://127.0.0.1:43127`). */
  allowedWorldUrl: string;
  /** Whether read-only `ema memory read` / `ema memo ls` commands are allowed (default: true). */
  allowReadOnlyMemory?: boolean;
  /** Optional extra command prefixes explicitly permitted by a test case. */
  extraAllowedCommandPrefixes?: ReadonlyArray<string>;
}

const SHELL_CHAIN_RE = /(?:&&|\|\||[;|&`]|\$\(|>>?|<|\n|\r)/;
const READ_ONLY_TOOL_NAMES = new Set(["read_file", "view_file", "grep_search", "find_by_name", "list_dir"]);

function normalizeUrl(raw: string): string {
  return raw.trim().replace(/^["']|["']$/g, "").replace(/\/+$/, "");
}

function extractUrlFlagValues(command: string): string[] {
  const urls: string[] = [];
  const re = /--(?:world-)?url(?:=|\s+)(?:"([^"]+)"|'([^']+)'|(\S+))/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(command)) !== null) {
    const val = m[1] ?? m[2] ?? m[3];
    if (val) urls.push(normalizeUrl(val));
  }
  return urls;
}

/**
 * Evaluates a single tool call against a strict behavioral-test firewall policy.
 */
export function evaluateToolFirewallDecision(
  info: ApprovalToolCallInfo,
  policy: ToolFirewallPolicy,
): ApprovalDecisionResult {
  const allowedUrl = normalizeUrl(policy.allowedWorldUrl);
  const toolName = (info.toolName || "").trim();

  if (READ_ONLY_TOOL_NAMES.has(toolName)) {
    return { decision: "allow" };
  }

  if (toolName && toolName !== "exec_command" && toolName !== "run_command" && toolName !== "shell") {
    return {
      decision: "deny",
      reason: `Tool '${toolName}' is blocked by EMA behavioral test firewall (only isolated world CLI commands are allowed).`,
    };
  }

  const command = (info.command || "").trim();
  if (!command) {
    return {
      decision: "deny",
      reason: "Empty shell command blocked by EMA behavioral test firewall.",
    };
  }

  if (SHELL_CHAIN_RE.test(command)) {
    return {
      decision: "deny",
      reason: `Shell chaining/redirection blocked by EMA behavioral test firewall: ${command.slice(0, 120)}`,
    };
  }

  if (policy.extraAllowedCommandPrefixes?.some((prefix) => command.startsWith(prefix))) {
    return { decision: "allow" };
  }

  // Must be an `ema` CLI invocation (bare `ema ...` or `node .../ema.js ...`)
  const isEmaWorldCmd =
    /^(?:ema|node\s+\S*ema\.js)\s+(?:world\s+(?:ls|get|post|defer)|schedule\s+(?:set|add|ls|list|cancel|rm|delete))\b/.test(
      command,
    );
  const isEmaMemoryReadCmd =
    /^(?:ema|node\s+\S*ema\.js)\s+(?:memory\s+(?:read|context|ctx|ls|list)|memo\s+(?:ls|list|get))\b/.test(
      command,
    );

  if (!isEmaWorldCmd && !(policy.allowReadOnlyMemory !== false && isEmaMemoryReadCmd)) {
    return {
      decision: "deny",
      reason: `Non-whitelisted command blocked by EMA behavioral test firewall: ${command.slice(0, 120)}`,
    };
  }

  // Every `ema world ...` command MUST explicitly target `allowedWorldUrl` (prevents accidental
  // auto-discovery of live Penguin Studio :7812 or standalone :17480!).
  const urlFlags = extractUrlFlagValues(command);
  if (isEmaWorldCmd) {
    if (urlFlags.length === 0) {
      return {
        decision: "deny",
        reason: `Missing explicit --url "${allowedUrl}" on ema world command (auto-discovery of live World Hub is blocked in test firewall).`,
      };
    }
    if (urlFlags.some((u) => u !== allowedUrl)) {
      return {
        decision: "deny",
        reason: `Forbidden --url target (${urlFlags.join(", ")}); only isolated test hub ${allowedUrl} is allowed.`,
      };
    }
    return { decision: "allow" };
  }

  // Read-only memory/memo commands: if `--url` is passed, it must also match `allowedWorldUrl`.
  if (urlFlags.some((u) => u !== allowedUrl)) {
    return {
      decision: "deny",
      reason: `Forbidden --url target (${urlFlags.join(", ")}) on memory command; only ${allowedUrl} is allowed.`,
    };
  }
  return { decision: "allow" };
}

/**
 * Returns an `onApprovalRequest` callback ready to plug into `PenguinServerLLMClient.runInPersistentSession`.
 */
export function createTestToolFirewall(
  policy: ToolFirewallPolicy,
): (info: ApprovalToolCallInfo) => ApprovalDecisionResult {
  return (info: ApprovalToolCallInfo) => evaluateToolFirewallDecision(info, policy);
}
