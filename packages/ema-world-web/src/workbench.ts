/**
 * @prism-shadow/ema - RFC-0002 Web Channel Protocol Helpers
 *
 * Provides helpers for resolving `@prism-shadow/EverMemoryArchive` paths and
 * injecting RFC-0002 Social Media Channel Protocol instructions into `AGENTS.md`.
 *
 * Legacy `companion_portal` workbench installation has been removed in favor of
 * `@penguinharness/use-ema` (`workbenches/ema`).
 */

import path from "node:path";
import { fileURLToPath } from "node:url";

export const WEB_CHANNEL_PROTOCOL_START_MARKER = "<!-- EMA_WEB_CHANNEL_PROTOCOL_START -->";
export const WEB_CHANNEL_PROTOCOL_END_MARKER = "<!-- EMA_WEB_CHANNEL_PROTOCOL_END -->";

/**
 * Resolves the root directory of `@prism-shadow/EverMemoryArchive` package.
 */
export function resolveEmaPackageRoot(): string {
  const currentFile = fileURLToPath(import.meta.url);
  // currentFile is either <pkg>/src/workbench.ts or <pkg>/dist/index.js; resolve sibling packages/ema
  return path.resolve(path.dirname(currentFile), "../../ema");
}

/**
 * Resolves the `bin/ema.js` CLI binary path inside `@prism-shadow/EverMemoryArchive`.
 */
export function resolveEmaCliPath(): string {
  return path.join(resolveEmaPackageRoot(), "bin", "ema.js");
}

/**
 * Builds the RFC-0002 Social Media Channel Protocol Markdown block for an agent's `AGENTS.md`.
 */
export function buildWebChannelProtocolSection(options: {
  channelId?: string;
  dbPath?: string;
  emaCliPath?: string;
}): string {
  const channelId = options.channelId || "web:chatroom:default";
  const emaCliPath = options.emaCliPath || resolveEmaCliPath();
  const dbFlag = options.dbPath ? ` --db ${options.dbPath}` : "";

  return [
    WEB_CHANNEL_PROTOCOL_START_MARKER,
    "## RFC-0002 Social Media Channel Protocol (聊天室频道读写协议)",
    "",
    `当你收到来自 \`web\` 世界聊天室频道（如 \`<Channel>${channelId}</Channel>\`）的事件通知时，你必须严格按照 **RFC-0002** 社交频道协议通过命令行工具进行读取和发言：`,
    "",
    "1. **第一步：读取聊天室频道 (`world get`)**",
    "   使用 shell 工具读取当前聊天室频道的消息列表与时间锚点上下文（`EmaTemporalEnvelope`）：",
    "   ```bash",
    `   node ${emaCliPath} world get /world/web/channels/${channelId}/items${dbFlag}`,
    "   ```",
    "2. **第二步：潜变量 `<OS>` 推演与角色语感对齐（在思考中完成）**",
    "   - 先以第一人称「我」在内心 `<OS>` 中体察对方这句话的真实意图与情绪，并严格遵循 `AGENTS.md` 中的人格设定、语言风格铁律与真句锚点（Golden Exemplars）。",
    "3. **第三步：发送回复消息到聊天室频道 (`world post`)**",
    "   将通过防复读自检后的纯净回复发送到聊天室频道：",
    "   ```bash",
    `   node ${emaCliPath} world post /world/web/actions/message.post${dbFlag} --channel ${channelId} --parent <回复的目标消息ID> --message "<你的回复内容>"`,
    "   ```",
    "4. **完成回合**：",
    `   成功通过 \`world post\` 将消息发布到 \`${channelId}\` 频道后，直接输出你刚才发送的那句回复内容结束当前回合（不要输出“我已发送到频道”等元解释）。`,
    WEB_CHANNEL_PROTOCOL_END_MARKER,
  ].join("\n");
}

/**
 * Injects or updates the RFC-0002 Web Channel Protocol section inside an existing `AGENTS.md` string.
 */
export function installWebChannelProtocolToAgentsMd(
  existingAgentsMd: string,
  options: {
    channelId?: string;
    dbPath?: string;
    emaCliPath?: string;
  },
): string {
  const block = buildWebChannelProtocolSection(options);

  const startIdx = existingAgentsMd.indexOf(WEB_CHANNEL_PROTOCOL_START_MARKER);
  const endIdx = existingAgentsMd.indexOf(WEB_CHANNEL_PROTOCOL_END_MARKER);
  if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
    const before = existingAgentsMd.slice(0, startIdx).trimEnd();
    const after = existingAgentsMd
      .slice(endIdx + WEB_CHANNEL_PROTOCOL_END_MARKER.length)
      .trimStart();
    return [before, block, after].filter(Boolean).join("\n\n") + "\n";
  }

  const legacyHeading = "## 4. RFC-0002 Social Media Channel Protocol";
  const legacyIdx = existingAgentsMd.indexOf(legacyHeading);
  if (legacyIdx !== -1) {
    const before = existingAgentsMd.slice(0, legacyIdx).trimEnd();
    return `${before}\n\n${block}\n`;
  }

  const trimmed = existingAgentsMd.trimEnd();
  if (!trimmed) {
    return `${block}\n`;
  }
  return `${trimmed}\n\n---\n\n${block}\n`;
}
