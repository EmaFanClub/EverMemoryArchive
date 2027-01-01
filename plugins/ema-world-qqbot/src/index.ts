/**
 * @penguinharness/ema-world-qqbot — Official Tencent QQ Bot horizontal World plugin.
 *
 * Contributes to `UseEmaPlugin.worlds` (`worldId: "qqbot"`) so `@penguinharness/use-ema`
 * mounts `/world/qqbot/*` in the World child's `SharedWorldHub` with zero core coupling.
 */

import { Bind, Interface, Module, Use } from "@prismshadow/penguin-core/plugin";
import type { Plugin } from "@prismshadow/penguin-core/plugin";
import type { EmaAttachment, EmaWorld, SqliteWorldStore } from "@prism-shadow/ema-world";
import type { EmaTtsSynthesizer } from "@prism-shadow/ema-cognition/senses/types.js";
import { createQQBotWorld } from "./world.js";
import { QQBindingError } from "./world-helpers.js";
import { qqBotConfig, type QQSettings } from "./config.js";
import { contact } from "./contact.js";

export const PACKAGE_NAME = "@penguinharness/ema-world-qqbot";
export const WORLD_ID = "qqbot";

@Interface()
export abstract class PenguinPluginConfig {
  abstract get(name: string): Record<string, unknown>;
}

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
    "PluginConfigProvider.groups": [{
      id: "ema-world-qqbot",
      title: "EMA · QQ Bot",
      titleZh: "EMA · 官方 QQ 机器人",
      properties: {
        appId: { type: "string", title: "AppID", description: "Reload the plugin after editing this connection.",
          descriptionZh: "修改连接后请重载插件。默认项目的伙伴与群聊绑定不会随账号迁移。" },
        appSecret: { type: "secret", title: "AppSecret" },
        transport: { type: "enum", title: "Connection", titleZh: "连接模式", default: "websocket", options: [
          { value: "websocket", title: "WebSocket" },
          { value: "webhook", title: "Webhook" },
          { value: "passive", title: "Passive", titleZh: "不接收主动推送" },
        ] },
        sandbox: { type: "boolean", title: "Sandbox", titleZh: "沙箱环境", default: false },
        observerWsUrl: { type: "string", title: "OneBot WebSocket URL", titleZh: "OneBot 观察端 WebSocket 地址" },
        observerToken: { type: "secret", title: "Observer token", titleZh: "观察端密钥" },
      },
    }],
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
      },
    ],
  },
})
export class EmaWorldQQBotPlugin {
  @Use() private readonly pluginConfig!: PenguinPluginConfig;

  @Bind("ema-world-qqbot.world") world = () => {
    const { appId, appSecret, transport, sandbox, observerWsUrl, observerToken } = this.pluginConfig.get("ema-world-qqbot");
    return {
      moduleUrl: import.meta.url,
      options: { appId, appSecret, transport, sandbox, observerWsUrl, observerToken },
      contact: contact(typeof appId === "string" ? appId.trim() : ""),
    };
  };
}

export const createWorld = <C extends QQSettings>(deps: {
  config: C;
  options?: Readonly<Record<string, unknown>>;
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
  }) => Promise<{ personaId: string } | null>;
  enrichPendingMessage?: (req: {
    worldId: string;
    channelId: string;
    messageId: string;
    attachment: EmaAttachment;
  }) => Promise<{ updatedInPlace: boolean } | null>;
}): EmaWorld => {
  return createQQBotWorld({
    config: qqBotConfig(deps.config, deps.dbPath, deps.options),
    store: deps.store,
    exposeRouterWebhook: true,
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
            throw new QQBindingError("尚未绑定回复伴侣：请在 Studio 外部世界卡片中选择一位绑定伴侣。");
          }
          // Dispatch identifies the recipient. Only an explicit World post can speak.
          if (preferredPersonaId?.trim() && res.personaId !== preferredPersonaId.trim()) {
            throw new QQBindingError("回复伴侣与 QQ 会话绑定不一致。");
          }
        }
      : undefined,
    onObserverFaceLateMatch: deps.enrichPendingMessage
      ? async (match) => {
          await deps.enrichPendingMessage!({
            worldId: WORLD_ID,
            channelId: match.channelId,
            messageId: match.messageId,
            attachment: match.attachment,
          });
        }
      : undefined,
  });
};

export * from "./auth.js";
export * from "./rest.js";
export * from "./gateway.js";
export * from "./observer.js";
export * from "./observer-ws.js";
export * from "./world.js";
export * from "./cli.js";

const plugin: Plugin = { modules: [EmaWorldQQBotPlugin] };
export default plugin;
