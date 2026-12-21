/**
 * @penguinharness/ema-world-qqbot — Official Tencent QQ Bot horizontal World plugin.
 *
 * Contributes to `UseEmaPlugin.worlds` (`worldId: "qqbot"`) so `@penguinharness/use-ema`
 * mounts `/world/qqbot/*` onto the in-process `SharedWorldHub` with zero core coupling.
 */

import { Bind, Module } from "@prismshadow/penguin-core/plugin";
import type { Plugin } from "@prismshadow/penguin-core/plugin";
import type {
  EmaAttachment,
  EmaGlobalConfig,
  EmaTtsSynthesizer,
  EmaWorld,
  SqliteWorldStore,
} from "@prism-shadow/EverMemoryArchive/world-sdk";
import { createQQBotWorld } from "./world.js";

export const PACKAGE_NAME = "@penguinharness/ema-world-qqbot";
export const WORLD_ID = "qqbot";

@Module({
  contributes: {
    "PluginLibraryModule.cards": [
      {
        id: "ema-world-qqbot.card",
        title: "EMA World · Official QQ Bot",
        titleZh: "EMA 世界 · 官方 QQ 机器人",
        descriptionZh:
          "基于腾讯 QQ 开放平台官方 Bot API（WebSocket 零域名直连 + HTTPS Ed25519 Webhook）的水平世界插件，支持单聊、群聊 @ 与富媒体收发。",
        shortDescription:
          "Official Tencent QQ Bot World plugin for EMA (WebSocket + Ed25519 Webhook).",
        shortDescriptionZh: "官方 QQ 机器人世界插件（WebSocket / Webhook）。",
        category: "learning-life",
        preinstall: false,
      },
    ],
    "UseEmaPlugin.worlds": [
      {
        id: "ema-world-qqbot.world",
        worldId: "qqbot",
        displayName: "官方 QQ 机器人",
        description:
          "腾讯 QQ 开放平台官方机器人通道（C2C 单聊 + 群聊 @ + 富媒体，支持无 UI 远程服务器 WebSocket 直连与 Webhook 回调）。",
        packageName: "@penguinharness/ema-world-qqbot",
        capabilities: {
          c2c: true,
          groupMention: true,
          media: true,
          voice: true,
          recall: true,
          websocket: true,
          webhook: true,
        },
        configFields: [
          { key: "appId", label: "AppID", type: "text", placeholder: "102000000", required: true },
          { key: "appSecret", label: "AppSecret", type: "secret", required: true },
          {
            key: "transport",
            label: "连接模式",
            type: "select",
            options: ["websocket", "webhook", "passive"],
          },
          { key: "sandbox", label: "沙箱环境", type: "boolean" },
        ],
      },
    ],
  },
})
export class EmaWorldQQBotPlugin {
  @Bind("ema-world-qqbot.world") world = (deps: {
    config: EmaGlobalConfig;
    store: SqliteWorldStore;
    dbPath: string;
    getTtsSynthesizer?: () => EmaTtsSynthesizer | null;
    dispatchToCompanion?: (req: {
      worldId: string;
      channelId: string;
      senderName: string;
      content: string;
      senderId?: string;
      messageId?: string;
      timestamp?: number;
      metadata?: Record<string, unknown>;
      attachments?: ReadonlyArray<EmaAttachment>;
      preferredPersonaId?: string;
    }) => Promise<{
      personaId: string;
      replyText: string;
      handledByAgent?: boolean;
      sessionId?: string;
      toolCallsCount?: number;
    } | null>;
    enrichPendingMessage?: (req: {
      worldId: string;
      channelId: string;
      messageId: string;
      summary: string;
      attachment: EmaAttachment;
      senderId?: string;
      senderName?: string;
      timestamp?: number;
      preferredPersonaId?: string;
    }) => Promise<{ updatedInPlace: boolean } | null>;
  }): EmaWorld => {
    const qqbotCfg = deps.config.world.qqbot ?? {
      dbPath: deps.dbPath,
      appId: "",
      transport: "websocket" as const,
      sandbox: false,
    };
    const world = createQQBotWorld({
      config: qqbotCfg,
      store: deps.store,
      getTtsSynthesizer: deps.getTtsSynthesizer,
      onInbound: deps.dispatchToCompanion
        ? async (input) => {
            if (!input.content.trim() && (!input.attachments || input.attachments.length === 0)) {
              return;
            }
            const preferredPersonaId =
              typeof input.metadata?.targetPersona === "string"
                ? input.metadata.targetPersona
                : undefined;
            const res = await deps.dispatchToCompanion!({
              worldId: WORLD_ID,
              channelId: input.partId,
              senderId: input.sender.id,
              senderName: input.sender.name,
              messageId: input.id,
              timestamp: input.timestamp,
              content: input.content,
              attachments: input.attachments,
              metadata: input.metadata,
              preferredPersonaId,
            });
            if (!res) {
              throw new Error("尚未绑定回复伴侣：请在 Studio 外部世界卡片中选择一位绑定伴侣。");
            }
            if (!res.handledByAgent && res.replyText?.trim()) {
              // A fallback actor cannot speak for an explicitly routed group or contact.
              if (preferredPersonaId?.trim() && res.personaId !== preferredPersonaId.trim()) {
                throw new Error("回复伴侣与 QQ 会话绑定不一致，已取消发送。");
              }
              await world.replyToChannel(input.partId, res.replyText.trim(), {
                replyToMsgId: input.id,
              });
            }
          }
        : undefined,
      onObserverFaceLateMatch: deps.enrichPendingMessage
        ? async (match) => {
            await deps.enrichPendingMessage!({
              worldId: WORLD_ID,
              channelId: match.channelId,
              messageId: match.messageId,
              summary: match.summary,
              attachment: match.attachment,
              senderId: match.senderId,
              senderName: match.senderName,
              timestamp: match.timestamp,
              preferredPersonaId: match.targetPersona,
            });
          }
        : undefined,
    });
    return world;
  };
}

export * from "./auth.js";
export * from "./rest.js";
export * from "./gateway.js";
export * from "./observer.js";
export * from "./observer-ws.js";
export * from "./world.js";
export * from "./cli.js";

const plugin: Plugin = { modules: [EmaWorldQQBotPlugin] };
export default plugin;
